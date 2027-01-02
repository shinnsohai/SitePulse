import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, sgDate } from "@/lib/dates";
import { mondayOf } from "@/lib/roster";

const SUPER = "00000000-0000-4000-8000-000000000001";
/** Looks after Alpha only. */
const ANA = "00000000-0000-4000-8000-000000000002";
const TODAY = sgDate(new Date());
/** The Monday of next week. */
const MON = addDays(mondayOf(TODAY), 7);
const on = (n: number) => addDays(MON, n);
let db: PGlite;
const ids: Record<string, string> = {};

async function as<T>(uid: string, sql: string, params: unknown[] = []): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role authenticated; set local request.jwt.claim.sub = '${uid}'`);
    return (await tx.query<T>(sql, params)).rows;
  });
}
const read = (file: string) => readFile(path.join(import.meta.dirname, file), "utf8");
const apply = (codes: string[], more: { pattern?: string; begin?: number; to?: string; from?: string; replace?: boolean; admin?: string; pkg?: string } = {}) =>
  as<{ n: number }>(more.admin ?? SUPER, "select apply_roster_pattern($1, $2, $3, $4, $5, null, null, null, $6, $7, $8) n", [
    codes.map((c) => ids[c]), ids[more.pattern ?? "4334"], more.begin ?? 1, ids.D1, ids[more.pkg ?? "LIFT"], more.from ?? MON, more.to ?? on(13), more.replace ?? false,
  ]).then((r) => r[0].n);
const save = (days: object[], admin = SUPER) => as<{ n: number }>(admin, "select save_roster_days($1) n", [JSON.stringify(days)]).then((r) => r[0].n);
/** One letter a day: D or N for work, o for off, R for the rest day, a dot for nothing. Capitals of hand-made days get a star. */
async function line(code: string, from = MON, days = 14) {
  const [row] = await as<{ days: Record<string, { places?: { shift: string }[]; off?: string; by_pattern?: boolean }> }>(
    SUPER, "select days from roster_grid($1, $2) where worker_id = $3", [from, addDays(from, days - 1), ids[code]]);
  return Array.from({ length: days }, (_, i) => {
    const d = row?.days[addDays(from, i)];
    if (!d) return ".";
    return (d.places ? d.places.map((p) => p.shift[0]).join("+") : d.off === "Rest" ? "R" : "o") + (d.by_pattern ? "" : "*");
  }).join("");
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(await read("supabase-stub.sql"));
  for (const file of (await readdir(path.join(import.meta.dirname, "../supabase/migrations"))).sort()) await db.exec(await read(`../supabase/migrations/${file}`));
  await db.exec(await read("../supabase/seed.sql"));
  await db.exec(`insert into auth.users (id) values ('${SUPER}'), ('${ANA}');
    insert into profiles (id, role, full_name, all_companies) values ('${SUPER}', 'super_admin', 'Sue Super', true), ('${ANA}', 'admin', 'Ana Alpha', false);
    insert into companies (name) values ('Alpha'), ('Beta');
    insert into admin_companies select '${ANA}', id from companies where name = 'Alpha';
    update workers set named_employer = 'Alpha', payout_company = 'Alpha' where worker_code = 'W001';
    update workers set named_employer = 'Beta', payout_company = 'Beta' where worker_code <> 'W001';`);
  await as(SUPER, "select save_shift(null, 'd1', 'Day shift', 'Day', '08:00', '20:00', 60, true)");
  await as(SUPER, "select save_shift(null, 'N1', 'Night shift', 'Night', '20:00', '08:00', 60, true)");
  await as(SUPER, `select save_roster_pattern(null, 'DDNN', (select jsonb_build_array(
    jsonb_build_object('days', 2, 'on', true), jsonb_build_object('days', 2, 'on', true, 'shift_id', (select id from shifts where code = 'N1')), jsonb_build_object('days', 3, 'on', false))), true)`);
  for (const { k, id } of (await db.query<{ k: string; id: string }>(
    "select worker_code k, id from workers union all select code, id from packages union all select code, id from shifts union all select split_part(name, ' ', 1), id from roster_patterns union all select name, id from trades",
  )).rows) ids[k] = id;
}, 60_000);
beforeEach(() => db.exec("delete from worker_patterns; delete from roster; delete from roster_cells; delete from roster_days; delete from leave_requests"));

describe("patterns", () => {
  it("fills 4 on 3 off 3 on 4 off, with one rest day a week", async () => {
    expect(await apply(["W001", "W002"])).toBe(28);
    expect(await line("W001")).toBe("DDDDooRDDDoooR");
    expect(await apply(["W003"], { begin: 8 })).toBe(14);
    expect(await line("W003")).toBe("DDDoooRDDDDooR");
  });
  it("uses the shift of a step, and the chosen one elsewhere", async () => {
    await apply(["W001"], { pattern: "DDNN" });
    expect(await line("W001")).toBe("DDNNooRDDNNooR");
  });
  it("keeps what was changed by hand when it is filled again and further, and can go back", async () => {
    await apply(["W001"]);
    await save([{ worker: ids.W001, day: on(0), off: "Off" }, { worker: ids.W001, day: on(5), places: [{ shift_id: ids.N1, package_id: ids.LIFT }] }]);
    const [place] = await as<{ id: string }>(SUPER, "select id from roster where worker_id = $1 and day = $2", [ids.W001, on(1)]);
    await as(SUPER, "select remove_roster($1)", [[place.id]]);
    expect(await line("W001")).toBe("o*.DDoN*RDDDoooR");
    await as(SUPER, "select fill_roster_patterns($1, $2)", [[ids.W001], on(20)]);
    expect(await line("W001", MON, 21)).toBe("o*.DDoN*RDDDoooRDDDDooR");
    await save([{ worker: ids.W001, day: on(0), follow: true }, { worker: ids.W001, day: on(1), follow: true }]);
    expect(await line("W001")).toBe("DDDDoN*RDDDoooR");
  });
  it("leaves out approved leave and days with a place, unless they are replaced", async () => {
    await db.exec(`insert into leave_requests (worker_id, kind, from_date, to_date, status, decided_at) values ('${ids.W001}', 'Annual leave', '${on(1)}', '${on(2)}', 'Approved', now())`);
    await as(SUPER, "select assign_roster(p_day => $1, p_workers => $2, p_shift => 'Night', p_package => $3)", [on(0), [ids.W001], ids.CSA]);
    await apply(["W001"]);
    expect(await line("W001", MON, 7)).toBe("N*..DooR");
    await apply(["W001"], { replace: true });
    expect(await line("W001", MON, 7)).toBe("D..DooR");
  });
  it("ends the pattern before when another begins, and stops", async () => {
    await apply(["W001"]);
    await apply(["W001"], { pattern: "6", from: on(7) });
    expect(await line("W001")).toBe("DDDDooRDDDDDDR");
    await as(SUPER, "select stop_roster_pattern($1, $2)", [[ids.W001], on(10)]);
    expect(await line("W001")).toBe("DDDDooRDDD....");
    await as(SUPER, "select fill_roster_patterns($1, $2)", [[ids.W001], on(13)]);
    expect(await line("W001")).toBe("DDDDooRDDD....");
  });
  it("keeps to the admin's own workers and to 3 months ahead", async () => {
    await expect(apply(["W002"], { admin: ANA })).rejects.toThrow(/not in your list/);
    expect(await apply(["W001"], { admin: ANA })).toBe(14);
    await expect(apply(["W001"], { to: addDays(TODAY, 93) })).rejects.toThrow(/3 months/);
    await expect(save([{ worker: ids.W002, day: MON, off: "Off" }], ANA)).rejects.toThrow(/not in your list/);
    await apply(["W002"]);
    expect(await as(ANA, "select worker_id from roster_grid($1, $2)", [MON, on(13)])).toEqual([{ worker_id: ids.W001 }]);
    await expect(as(SUPER, "insert into roster_cells values ($1, $2, true, null)", [ids.W001, MON])).rejects.toThrow(/permission denied/);
    await expect(as(SUPER, "select fill_worker_patterns($1, $2, $2)", [[ids.W001], MON])).rejects.toThrow(/permission denied/);
  });
});

describe("saving days", () => {
  it("replaces each day in one go, or nothing at all", async () => {
    expect(await save([
      { worker: ids.W001, day: on(0), places: [{ shift_id: ids.D1, package_id: ids.LIFT }, { shift: "Night", package_id: ids.CSA }] },
      { worker: ids.W002, day: on(0), off: "Rest" },
    ])).toBe(2);
    expect([await line("W001", MON, 2), await line("W002", MON, 2)]).toEqual(["D+N*.", "R*."]);
    await expect(save([{ worker: ids.W001, day: on(0), places: [] }, { worker: ids.W001, day: addDays(TODAY, -1), places: [] }])).rejects.toThrow(/day is over/);
    await expect(save([{ worker: ids.W001, day: on(0), places: [{ shift: "Day", package_id: ids.LIFT }, { shift: "Day", package_id: ids.LIFT }] }])).rejects.toThrow(/same place twice/);
    await expect(save([{ worker: ids.W001, day: on(0), off: "Off", places: [{ shift: "Day", package_id: ids.LIFT }] }])).rejects.toThrow(/either off/);
    expect(await line("W001", MON, 1)).toBe("D+N*");
    await save([{ worker: ids.W001, day: on(0), places: [] }]);
    expect(await line("W001", MON, 1)).toBe(".");
  });
  it("tells workers the times of the shift, and again when those change", async () => {
    await apply(["W001"]);
    const publish = () => as<{ worker_id: string }>(SUPER, "select worker_id from publish_roster($1::date[])", [[MON]]).then((r) => r.length);
    expect(await publish()).toBe(1);
    const [sent] = (await db.query<{ plan: object[] }>("select plan from roster_days")).rows;
    expect(sent.plan).toMatchObject([{ shift: "Day", starts: "08:00", ends: "20:00", package_id: ids.LIFT }]);
    await as(SUPER, "select fill_roster_patterns($1, $2)", [[ids.W001], on(13)]);
    expect(await publish()).toBe(0);
    await as(SUPER, "select save_shift($1, 'D1', 'Day shift', 'Day', '07:00', '19:00', 60, true)", [ids.D1]);
    expect(await publish()).toBe(1);
    await as(SUPER, "select save_shift($1, 'D1', 'Day shift', 'Day', '08:00', '20:00', 60, true)", [ids.D1]);
  });
  it("copies the shift with a day, and survives deleting the worker", async () => {
    await save([{ worker: ids.W003, day: on(0), places: [{ shift_id: ids.N1, package_id: ids.LIFT }] }]);
    await as(SUPER, "select * from copy_roster($1, $2)", [on(0), on(1)]);
    expect((await db.query("select shift_id from roster where day = $1", [on(1)])).rows).toEqual([{ shift_id: ids.N1 }]);
    await db.transaction(async (tx) => {
      await tx.exec(`set local role authenticated; set local request.jwt.claim.sub = '${SUPER}'; select delete_worker('${ids.W003}', 'W003'); reset role`);
      expect((await tx.query("select * from roster_cells")).rows).toEqual([]);
      await tx.rollback();
    });
  });
});

describe("the lists of shifts and patterns", () => {
  it("is for admins of all companies, with codes that Excel can tell apart", async () => {
    await expect(as(ANA, "select save_shift(null, 'D2', 'x', 'Day', '08:00', '17:00', 60, true)")).rejects.toThrow(/all companies/);
    await expect(as(SUPER, "select save_shift(null, 'D1', 'x', 'Day', '08:00', '17:00', 60, true)")).rejects.toThrow(/has this code/);
    await expect(as(SUPER, "select save_shift(null, 'off', 'x', 'Day', '08:00', '17:00', 60, true)")).rejects.toThrow(/mean something else/);
    await expect(as(SUPER, "select save_shift(null, 'D2', 'x', 'Day', '08:00', '09:00', 60, true)")).rejects.toThrow(/longer than the shift/);
    await expect(as(SUPER, "select save_roster_pattern(null, 'x', '[{\"days\": 3, \"on\": false}]', true)")).rejects.toThrow(/needs days on/);
  });
  it("keeps what is used", async () => {
    await apply(["W001"]);
    await expect(as(SUPER, "select delete_shift($1)", [ids.D1])).rejects.toThrow(/is used/);
    await expect(as(SUPER, "select delete_shift($1)", [ids.N1])).rejects.toThrow(/is used/);
    await expect(as(SUPER, "select delete_roster_pattern($1)", [ids["4334"]])).rejects.toThrow(/is used/);
    await expect(as(SUPER, "select save_shift($1, 'D1', 'Day shift', 'Night', '08:00', '20:00', 60, true)", [ids.D1])).rejects.toThrow(/stays Day/);
    await expect(as(SUPER, "select save_roster_pattern($1, '4334', '[{\"days\": 6, \"on\": true}]', true)", [ids["4334"]])).rejects.toThrow(/stay as they are/);
  });
});
