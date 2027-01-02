import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

const SUPER = "00000000-0000-4000-8000-000000000001";
/** Look after Alpha only. Pat has Payroll. */
const ANA = "00000000-0000-4000-8000-000000000002";
const PAT = "00000000-0000-4000-8000-000000000003";
let db: PGlite;
const ids: Record<string, string> = {};
const as = <T>(uid: string, sql: string): Promise<T[]> =>
  db.transaction(async (tx) => {
    await tx.exec(`set local role authenticated; set local request.jwt.claim.sub = '${uid}'`);
    return (await tx.query<T>(sql)).rows;
  });
const rows = async <T>(sql: string) => (await db.query<T>(sql)).rows;
const read = (file: string) => readFile(path.join(import.meta.dirname, file), "utf8");
const lastLog = async () => (await rows<{ action: string; items: { about?: string; who?: string; reason?: string; days?: string[]; changes?: unknown[] }[] }>("select action, items from admin_logs order by id desc limit 1"))[0];

beforeAll(async () => {
  db = new PGlite();
  await db.exec(await read("supabase-stub.sql"));
  for (const file of (await readdir(path.join(import.meta.dirname, "../supabase/migrations"))).sort()) await db.exec(await read(`../supabase/migrations/${file}`));
  await db.exec(await read("../supabase/seed.sql"));
  await db.exec(`
    insert into auth.users (id, email) values ('${SUPER}', 's@example.test'), ('${ANA}', 'a@example.test'), ('${PAT}', 'p@example.test');
    insert into profiles (id, full_name, role, all_companies, payroll) values ('${SUPER}', 'Sam Super', 'super_admin', true, false), ('${ANA}', 'Ana Admin', 'admin', false, false), ('${PAT}', 'Pat Payroll', 'admin', false, true);
    insert into companies (name) values ('Alpha'), ('Beta') on conflict do nothing;
    insert into admin_companies select p, c.id from companies c, unnest(array['${ANA}', '${PAT}']::uuid[]) p where c.name = 'Alpha';
    update workers set named_employer = 'Alpha', payout_company = 'Alpha' where worker_code = 'W001';
    update workers set named_employer = 'Beta', payout_company = 'Beta' where worker_code <> 'W001';`);
  for (const { k, id } of await rows<{ k: string; id: string }>("select worker_code k, id from workers union all select name, id from pay_rule_sets union all select name, id from pay_items")) ids[k] = id;
}, 60_000);

it("gives Saturdays 4 normal hours in the rules", async () => {
  expect(await rows("select distinct settings ->> 'saturday_hours' h from pay_rule_versions")).toEqual([{ h: "4" }]);
});

describe("cost groups", () => {
  const save = (uid: string, id: string | null, name: string, from: string, levy: number) =>
    as(uid, `select save_cost_group(${id ? `'${id}'` : "null"}, '${name}', '${from}', '${JSON.stringify({ [ids.Levy]: levy })}')`);
  it("keep the old amounts for the months before", async () => {
    await save(SUPER, null, "R1, dormitory", "2026-12-01", 500);
    ids.group = (await rows<{ id: string }>("select id from cost_groups"))[0].id;
    await save(SUPER, ids.group, "R1, dormitory", "2027-02-01", 650);
    expect(await rows(`select from_date::text d, items ->> '${ids.Levy}' v from cost_group_amounts order by 1`)).toEqual([{ d: "2026-12-01", v: "500" }, { d: "2027-02-01", v: "650" }]);
    expect((await lastLog()).items[0]).toMatchObject({ about: "Cost group R1, dormitory", changes: [{ field: "Levy", from: 500, to: 650 }] });
    await expect(save(PAT, null, "Mine", "2026-12-01", 1)).rejects.toThrow(/Only a Super Admin/);
  });
  it("stay with a worker when a file or an older page says nothing about them", async () => {
    const pay = (more: object) => as(SUPER, `select save_worker_pay('${JSON.stringify([{ worker_id: ids.W001, pay: { set_id: ids["Hourly workers"], rate: 12, own: {}, items: {}, min_hours: null, rest_day: null, cpf: false, ...more } }])}')`);
    await pay({ from_date: "2026-12-01", group_id: ids.group });
    await pay({ from_date: "2027-01-01", rate: 13 });
    expect(await rows("select group_id from worker_pay order by from_date")).toEqual([{ group_id: ids.group }, { group_id: ids.group }]);
    await pay({ from_date: "2027-02-01", rate: 13, group_id: null });
    expect((await lastLog()).items[0].changes).toContainEqual({ field: "cost_group", from: "R1, dormitory", to: null });
  });
  it("cannot be deleted while workers are in them, and neither can their costs", async () => {
    await expect(as(SUPER, `select delete_cost_group('${ids.group}')`)).rejects.toThrow(/cannot be deleted/);
    await expect(as(SUPER, `select delete_pay_item('${ids.Levy}')`)).rejects.toThrow(/used in a cost group/);
  });
});

describe("course and downtime", () => {
  const mark = (uid: string, workers: string[], from: string, to: string, kind: string | null = "Course") =>
    as<{ n: number }>(uid, `select mark_days(array[${workers.map((w) => `'${ids[w]}'`)}]::uuid[], '${from}', '${to}', ${kind ? `'${kind}'` : "null"}, 'Safety course') n`).then((r) => r[0].n);
  it("leave out Sundays, and days that were worked", async () => {
    await db.exec(`insert into attendance_logs (worker_id, attendance_date, shift, package_id, sub_package_id, status, clock_in_at, clock_out_at) select '${ids.W001}', '2026-12-08', 'Day', package_id, id, 'Completed', '2026-12-08 08:00+08', '2026-12-08 17:00+08' from sub_packages limit 1`);
    // Friday 4 to Wednesday 9 December, with a Sunday and a day of work in it.
    expect(await mark(ANA, ["W001"], "2026-12-04", "2026-12-09")).toBe(4);
    expect(await rows("select day::text d from day_marks order by 1")).toEqual(["04", "05", "07", "09"].map((d) => ({ d: `2026-12-${d}` })));
    expect(await lastLog()).toMatchObject({ action: "timecard.marked", items: [{ about: "Course", reason: "Safety course" }] });
    expect(await mark(ANA, ["W001"], "2026-12-04", "2026-12-04", null)).toBe(1);
  });
  it("are only for own workers, and for months that are not approved", async () => {
    await expect(mark(ANA, ["W002"], "2026-12-10", "2026-12-10")).rejects.toThrow(/another company/);
    await db.exec(`with s as (insert into signatures (admin_id, file) values ('${SUPER}', 'sam.png') returning id)
      insert into timecard_approvals (worker_id, month, card, admin_name, signature_id) select '${ids.W003}', '2026-12-01', '{}', 'Sam', id from s`);
    await expect(mark(SUPER, ["W003"], "2026-12-10", "2026-12-10")).rejects.toThrow(/is approved/);
  });
});

describe("one month of one worker", () => {
  const add = (uid: string, worker: string, kind: string, amount: number, reason = "Agreed") => as(uid, `select save_pay_adjustment(null, '${ids[worker]}', '2026-12-01', '${kind}', ${amount}, '${reason}')`);
  it("takes amounts with a reason, from admins who see the pay of the worker", async () => {
    await add(PAT, "W001", "Advance", 100);
    await add(SUPER, "W002", "Penalty", 20);
    await expect(add(PAT, "W002", "Penalty", 20)).rejects.toThrow(/another company/);
    await expect(add(ANA, "W001", "Penalty", 20)).rejects.toThrow(/Only Super Admins and Payroll/);
    await expect(add(PAT, "W001", "Penalty", 20, " ")).rejects.toThrow(/check constraint/);
    expect(await as(PAT, "select kind from pay_adjustments")).toEqual([{ kind: "Advance" }]);
    expect(await as(ANA, "select kind from pay_adjustments")).toEqual([]);
  });
  it("has one amount of CPF", async () => {
    await add(PAT, "W001", "CPF", 200, "");
    await expect(add(PAT, "W001", "CPF", 300, "")).rejects.toThrow(/duplicate key/);
  });
  it("writes down what was deleted", async () => {
    const [{ id }] = await rows<{ id: string }>("select id from pay_adjustments where kind = 'Advance'");
    await as(PAT, `select delete_pay_adjustment('${id}')`);
    expect((await lastLog()).items[0].changes).toContainEqual({ field: "amount", from: 100, to: null });
  });
  it("keeps loans until they are ended", async () => {
    await as(PAT, `select save_pay_loan('${ids.W001}', 1000, 200, '2026-12-01', 'Family')`);
    const [{ id }] = await as<{ id: string }>(PAT, "select id from pay_loans");
    await as(PAT, `select end_pay_loan('${id}', '2027-02-01')`);
    expect(await rows("select ended_month::text m from pay_loans")).toEqual([{ m: "2027-02-01" }]);
    await expect(as(ANA, `select delete_pay_loan('${id}')`)).rejects.toThrow(/Only Super Admins and Payroll/);
  });
  it("has a last day of work that is not before the first", async () => {
    await db.exec(`insert into worker_leave (worker_id, joined_on, opening_year) values ('${ids.W001}', '2026-12-05', 2026)`);
    await expect(as(PAT, `select set_last_day('${ids.W001}', '2026-12-01')`)).rejects.toThrow(/cannot be before/);
    await as(PAT, `select set_last_day('${ids.W001}', '2026-12-20')`);
    expect(await as(PAT, "select last_day::text d from workers where worker_code = 'W001'")).toEqual([{ d: "2026-12-20" }]);
  });
});
