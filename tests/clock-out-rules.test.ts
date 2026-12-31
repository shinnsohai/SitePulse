import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { logLine } from "@/lib/admin-logs";
import type { AdminLogItem } from "@/lib/database.types";

const SUPER = "00000000-0000-4000-8000-000000000001";
/** Looks after Alpha: W001. */
const ANA = "00000000-0000-4000-8000-000000000002";
const OUTSIDER = "00000000-0000-4000-8000-000000000003";
let db: PGlite;
const ids: Record<string, string> = {};

async function run<T>(role: string, uid: string, sql: string): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role ${role}; set local request.jwt.claim.sub = '${uid}'`);
    return (await tx.query<T>(sql)).rows;
  });
}
const as = <T>(uid: string, sql: string) => run<T>("authenticated", uid, sql);
const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}`;
async function clock(code: string, n: number, from: string, to: string | null, { shift = "Day", outDay = n, pkg = 0 } = {}) {
  await run("service_role", "", `insert into attendance_logs (worker_id, attendance_date, shift, package_id, sub_package_id, clock_in_at, clock_out_at, status)
    select '${ids[code]}', '${day(n)}', '${shift}', p.id, (select id from sub_packages s where s.package_id = p.id order by code limit 1),
      '${day(n)} ${from}+08', ${to ? `'${day(outDay)} ${to}+08'` : "null"}, 'Completed'
    from (select id from packages order by code limit 1 offset ${pkg}) p`);
}
type Day = { day: string; nt: string; ot: string; bonus: string; content: string; records: { out: string; counts_until: string }[] };
const days = (code: string) => as<Day>(SUPER, `select *, to_char(day, 'YYYY-MM-DD') as day from timecard_days('2026-12-01', '2026-12-31', '${ids[code]}') order by 2`);
const total = async (code: string, n: number) => {
  const d = (await days(code)).find((x) => x.day === day(n))!;
  return Number(d.nt) + Number(d.ot) + Number(d.bonus);
};
const rule = (uid: string, codes: string[] | null, from: string, minutes: number | null) =>
  as(uid, `select set_clock_out_rule(${codes ? `array[${codes.map((c) => `'${ids[c]}'`).join(",")}]::uuid[]` : "null"}, '${from}', ${minutes ?? "null"})`);

beforeAll(async () => {
  const read = (file: string) => readFile(path.join(import.meta.dirname, file), "utf8");
  db = new PGlite();
  await db.exec(await read("supabase-stub.sql"));
  for (const file of (await readdir(path.join(import.meta.dirname, "../supabase/migrations"))).sort()) await db.exec(await read(`../supabase/migrations/${file}`));
  await db.exec(await read("../supabase/seed.sql"));
  await db.exec(`insert into auth.users (id) values ('${SUPER}'), ('${ANA}'), ('${OUTSIDER}');
    insert into profiles (id, role, full_name) values ('${SUPER}', 'super_admin', 'Sue Super'), ('${ANA}', 'admin', 'Ana Alpha');
    insert into companies (name) values ('Alpha');
    update workers set named_employer = null, payout_company = null;
    update workers set named_employer = 'Alpha', payout_company = 'Alpha' where worker_code = 'W001'`);
  await run("service_role", "", `select set_admin_companies('${ANA}', false, array(select id from companies where name = 'Alpha'))`);
  for (const r of (await db.query<{ id: string; worker_code: string }>("select id, worker_code from workers")).rows) ids[r.worker_code] = r.id;
}, 60_000);
beforeEach(async () => {
  await db.exec("delete from attendance_logs; delete from clock_out_rules where from_date > '2000-01-01'; delete from admin_logs");
});

describe("clocking out a little early", () => {
  it("changes nothing until a rule is set", async () => {
    await clock("W001", 2, "08:00", "21:50");
    expect(await total("W001", 2)).toBe(12.5);
  });
  it("counts up to the full or half hour when it is close enough", async () => {
    await rule(SUPER, null, day(1), 10);
    const outs: [string, number][] = [["21:50", 13], ["21:49", 12.5], ["21:59:40", 13], ["22:00", 13], ["22:10", 13], ["21:20", 12.5], ["19:50", 11]];
    for (const [i, [out]] of outs.entries()) await clock("W001", i + 2, "08:00", out);
    const got = await Promise.all(outs.map((_, i) => total("W001", i + 2)));
    expect(got).toEqual(outs.map(([, hours]) => hours));
  });
  it("keeps the real clock-out, and says what it counts as", async () => {
    await rule(SUPER, null, day(1), 10);
    await clock("W001", 2, "08:00", "21:50");
    const [{ records }] = await days("W001");
    expect([records[0].out, records[0].counts_until].map((t) => new Date(t).toISOString())).toEqual(["2026-12-02T13:50:00.000Z", "2026-12-02T14:00:00.000Z"]);
  });
  it("works for a night that ends the next morning", async () => {
    await rule(SUPER, null, day(1), 10);
    await clock("W001", 2, "20:00", "07:50", { shift: "Night", outDay: 3 });
    expect(await total("W001", 2)).toBe(11);
  });
  it("leaves a change of package in the middle of the shift alone", async () => {
    await rule(SUPER, null, day(1), 10);
    await clock("W001", 2, "08:00", "12:50");
    await clock("W001", 2, "12:52", "19:50", { pkg: 1 });
    // 4 h 50 min and 7 h 8 min, less the meal: not one minute counts twice.
    expect(await total("W001", 2)).toBe(10.5);
  });
});

describe("rules of chosen workers", () => {
  it("come before the rule for everyone, until they follow it again", async () => {
    await rule(SUPER, null, day(1), 10);
    await rule(SUPER, ["W001", "W002"], day(3), 0);
    await rule(SUPER, ["W001"], day(5), null);
    for (const n of [2, 3, 5]) for (const w of ["W001", "W002", "W003"]) await clock(w, n, "08:00", "21:50");
    const of = (w: string) => Promise.all([2, 3, 5].map((n) => total(w, n)));
    expect([await of("W001"), await of("W002"), await of("W003")]).toEqual([[13, 12.5, 13], [13, 12.5, 12.5], [13, 13, 13]]);
  });
  it("replace what was set from the same day on", async () => {
    await rule(SUPER, ["W001"], day(9), 5);
    await rule(SUPER, ["W001"], day(3), 15);
    expect(await as(SUPER, "select minutes, from_date::text from clock_out_rules where worker_id is not null")).toEqual([{ minutes: 15, from_date: day(3) }]);
  });
  it("go when the worker is deleted", async () => {
    await rule(SUPER, ["W005"], day(1), 5);
    await as(SUPER, `select delete_worker('${ids.W005}', 'W005')`);
    expect(await as(SUPER, "select id from clock_out_rules where worker_id is not null")).toEqual([]);
  });
});

describe("who may set them", () => {
  it("lets a company admin set and see only their own workers", async () => {
    await rule(ANA, ["W001"], day(1), 10);
    await rule(SUPER, ["W002"], day(1), 10);
    expect(await as(ANA, "select worker_id from clock_out_rules order by worker_id nulls first")).toEqual([{ worker_id: null }, { worker_id: ids.W001 }]);
    await expect(rule(ANA, ["W001", "W002"], day(1), 0)).rejects.toThrow(/another company/);
    await expect(rule(ANA, null, day(1), 0)).rejects.toThrow(/all companies/);
    await clock("W001", 2, "08:00", "21:50");
    expect((await as<Day>(ANA, `select * from timecard_days('2026-12-01', '2026-12-31', '${ids.W001}')`)).map((d) => Number(d.bonus))).toEqual([3]);
  });
  it("refuses everyone else, and values that make no sense", async () => {
    await expect(rule(OUTSIDER, ["W001"], day(1), 10)).rejects.toThrow("Only an admin");
    await expect(as(SUPER, "delete from clock_out_rules")).rejects.toThrow(/permission denied/);
    await expect(rule(SUPER, [], day(1), 10)).rejects.toThrow("Tick at least one worker");
    await expect(rule(SUPER, null, "2026-11-30", 10)).rejects.toThrow("after timecards started");
    await expect(rule(SUPER, null, day(1), 30)).rejects.toThrow(/minutes/);
  });
  it("writes one entry in the logs, with the rule before and after", async () => {
    await rule(SUPER, null, day(1), 10);
    await rule(SUPER, ["W002", "W001"], day(3), 5);
    await rule(SUPER, ["W001"], day(3), 5); // nothing new
    const logs = await as<{ action: string; items: AdminLogItem[] }>(SUPER, "select action, items from admin_logs order by at");
    expect(logs.map((l) => l.items.map((i) => logLine(l.action, i)).map((l) => [l.who.split(" ")[0], ...l.facts]))).toEqual([
      [["Everyone", "1 Dec 2026", "Early clock-out allowed: 0 minutes → 10 minutes"]],
      [["W001", "3 Dec 2026", "Early clock-out allowed: As everyone → 5 minutes"], ["W002", "3 Dec 2026", "Early clock-out allowed: As everyone → 5 minutes"]],
    ]);
  });
});
