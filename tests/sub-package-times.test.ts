import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, expect, it } from "vitest";
import { logLine } from "@/lib/admin-logs";
import type { AdminLogItem } from "@/lib/database.types";

const SUPER = "00000000-0000-4000-8000-000000000001";
/** Looks after one company, so she only reads the shared lists. */
const ANA = "00000000-0000-4000-8000-000000000002";
const OUTSIDER = "00000000-0000-4000-8000-000000000003";
let db: PGlite;
let worker: string;
let pkg: string;
/** Two sub-packages of one package. */
let first: string;
let second: string;

async function run<T>(role: string, uid: string, sql: string): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role ${role}; set local request.jwt.claim.sub = '${uid}'`);
    return (await tx.query<T>(sql)).rows;
  });
}
const as = <T>(uid: string, sql: string) => run<T>("authenticated", uid, sql);
const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}`;
const clock = (sub: string, n: number, from: string, to: string, { shift = "Day", outDay = n } = {}) =>
  run("service_role", "", `insert into attendance_logs (worker_id, attendance_date, shift, package_id, sub_package_id, clock_in_at, clock_out_at, status)
    values ('${worker}', '${day(n)}', '${shift}', '${pkg}', '${sub}', '${day(n)} ${from}+08', '${day(outDay)} ${to}+08', 'Completed')`);
const set = (uid: string, sub: string, from: string, times: string[] = []) =>
  as(uid, `select set_sub_package_times('${sub}', '${from}'${times.map((t) => `, '${t}'`).join("")})`);
const EARLY = ["07:00", "19:00", "19:00", "07:00"];
/** Worked hours of a day, after the meal. */
const total = async (n: number) => {
  const [d] = await as<{ nt: string; ot: string; bonus: string }>(SUPER, `select * from timecard_days('${day(n)}', '${day(n)}', '${worker}')`);
  return Number(d.nt) + Number(d.ot) + Number(d.bonus);
};
const late = async () => (await as<{ late_minutes: number }>(SUPER, "select late_minutes from late_clock_ins order by attendance_date")).map((l) => l.late_minutes);

beforeAll(async () => {
  const read = (file: string) => readFile(path.join(import.meta.dirname, file), "utf8");
  db = new PGlite();
  await db.exec(await read("supabase-stub.sql"));
  for (const file of (await readdir(path.join(import.meta.dirname, "../supabase/migrations"))).sort()) await db.exec(await read(`../supabase/migrations/${file}`));
  await db.exec(await read("../supabase/seed.sql"));
  await db.exec(`insert into auth.users (id) values ('${SUPER}'), ('${ANA}'), ('${OUTSIDER}');
    insert into profiles (id, role, full_name) values ('${SUPER}', 'super_admin', 'Sue Super'), ('${ANA}', 'admin', 'Ana Alpha');
    insert into packages (code, name) values ('T1', 'Test package')`);
  [{ id: worker }] = (await db.query<{ id: string }>("select id from workers order by worker_code limit 1")).rows;
  [{ id: pkg }] = (await db.query<{ id: string }>("select id from packages where code = 'T1'")).rows;
  [first, second] = (await db.query<{ id: string }>(`insert into sub_packages (package_id, code, name) values ('${pkg}', 'A', 'Area A'), ('${pkg}', 'B', 'Area B') returning id`)).rows.map((r) => r.id);
}, 60_000);
beforeEach(async () => {
  await db.exec("delete from attendance_logs; delete from sub_package_times; delete from package_times where from_date > '2000-01-01'; delete from admin_logs");
});

it("follows the package until it has its own hours", async () => {
  await clock(first, 2, "07:00", "19:00");
  expect(await total(2)).toBe(10);
  await set(SUPER, first, day(1), EARLY);
  expect(await total(2)).toBe(11);
});

it("changes only its own days, from the day that was chosen", async () => {
  await set(SUPER, first, day(5), EARLY);
  await clock(first, 4, "07:00", "19:00");
  await clock(first, 5, "07:00", "19:00");
  await clock(second, 6, "07:00", "19:00");
  expect([await total(4), await total(5), await total(6)]).toEqual([10, 11, 10]);
});

it("decides who is late, also at night", async () => {
  await set(SUPER, first, day(1), EARLY);
  await clock(first, 2, "07:20", "19:00");
  await clock(second, 3, "07:20", "20:00");
  await clock(first, 4, "19:45", "07:00", { shift: "Night", outDay: 5 });
  expect(await late()).toEqual([20, 45]);
});

it("follows the package again from a later day, with the package's hours of that day", async () => {
  await set(SUPER, first, day(1), EARLY);
  await set(SUPER, first, day(10));
  await as(SUPER, `select set_package_times('${pkg}', '${day(12)}', '09:00', '21:00', '21:00', '09:00')`);
  await clock(first, 9, "07:00", "19:00");
  await clock(first, 10, "07:00", "19:00");
  await clock(first, 12, "07:00", "19:00");
  expect([await total(9), await total(10), await total(12)]).toEqual([11, 10, 9]);
});

it("takes nothing off someone who moves to a sub-package that starts later", async () => {
  await set(SUPER, second, day(1), ["13:00", "23:00", "23:00", "13:00"]);
  await clock(first, 2, "08:00", "10:00");
  await clock(second, 2, "10:00", "20:00");
  expect(await total(2)).toBe(11);
  expect(await late()).toEqual([]);
});

it("is only for admins of all companies", async () => {
  await expect(set(OUTSIDER, first, day(1), EARLY)).rejects.toThrow("Only an admin");
  await expect(set(ANA, first, day(1), EARLY)).rejects.toThrow(/all companies/);
  await expect(as(SUPER, `insert into sub_package_times (sub_package_id, from_date) values ('${first}', '${day(1)}')`)).rejects.toThrow(/permission denied/);
  await set(SUPER, first, day(1), EARLY);
  expect(await as(ANA, "select * from sub_package_times")).toHaveLength(1);
  expect(await as(OUTSIDER, "select * from sub_package_times")).toHaveLength(0);
});

it("refuses half a set of times, and a start that is also the end", async () => {
  await expect(set(SUPER, first, day(1), ["07:00", "19:00"])).rejects.toMatchObject({ code: "23514" });
  await expect(set(SUPER, first, day(1), ["07:00", "07:00", "19:00", "07:00"])).rejects.toMatchObject({ code: "23514" });
});

it("goes into the logs once, with the hours before and after", async () => {
  await set(SUPER, first, day(1), EARLY);
  await set(SUPER, first, day(1), EARLY);
  await set(SUPER, first, day(1));
  const logs = (await db.query<{ action: string; items: AdminLogItem[] }>("select action, items from admin_logs order by at, id")).rows;
  expect(logs.map((l) => l.action)).toEqual(["sub_package.hours", "sub_package.hours"]);
  expect(logLine(logs[0].action, logs[0].items[0])).toMatchObject({
    who: "Test package, Area A", href: "/admin/packages",
    facts: ["1 Dec 2026", "Day start: As the package → 07:00", "Day end: As the package → 19:00", "Night start: As the package → 19:00", "Night end: As the package → 07:00"],
  });
});
