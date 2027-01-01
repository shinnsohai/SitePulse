import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { PayLine, PaySettings } from "@/lib/database.types";
import { lowPay } from "@/lib/pay";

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
const json = (v: unknown) => `'${JSON.stringify(v).replaceAll("'", "''")}'::jsonb`;
const pay = (rate: number, more = {}) => ({ from_date: "2027-01-01", set_id: ids["Hourly workers"], rate, own: {}, items: {}, min_hours: null, rest_day: null, cpf: false, ...more });
const savePay = (uid: string, list: unknown[], reason = "") => as<{ n: number }>(uid, `select save_worker_pay(${json(list)}, '${reason}') n`).then((r) => r[0].n);
type Set = { id?: string; name: string; note: string | null; basis: string; settings: PaySettings; lines: PayLine[] };
const current = async (name: string): Promise<Set> =>
  (await rows<Set>(`select s.id, s.name, s.note, s.basis, v.settings, v.lines from pay_rule_sets s join pay_rule_versions v on v.set_id = s.id where s.name = '${name}' order by v.from_date desc limit 1`))[0];
const saveRules = (uid: string, sets: unknown[], from = "2027-02-01", items: unknown[] = [], reason = "") => as(uid, `select save_pay_rules(${json(items)}, ${json(sets)}, '${from}', '${reason}')`);
const lastLog = async () => (await rows<{ action: string; items: { about?: string; who?: string; reason?: string; changes: unknown[] }[] }>("select action, items from admin_logs order by id desc limit 1"))[0];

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
  for (const { k, id } of await rows<{ k: string; id: string }>("select worker_code k, id from workers union all select name, id from pay_rule_sets")) ids[k] = id;
}, 60_000);

describe("the rules that the app starts with", () => {
  it("meet MOM's minimum", async () => {
    const sets = await rows<{ name: string; basis: "hour" | "month"; settings: PaySettings; lines: PayLine[] }>("select name, basis, settings, lines from pay_rule_sets s join pay_rule_versions v on v.set_id = s.id order by name");
    expect(sets.map((s) => [s.name, lowPay(s)])).toEqual([["Hourly with minimum hours", []], ["Hourly workers", []], ["Monthly staff", []]]);
  });
});

describe("who sees and changes pay", () => {
  it("is Super Admins and Payroll admins, and the latter only for their own workers", async () => {
    expect(await savePay(SUPER, [{ worker_id: ids.W001, pay: pay(12) }, { worker_id: ids.W002, pay: pay(13) }])).toBe(2);
    const seen = (uid: string) => as<{ n: number }>(uid, "select (select count(*) from worker_pay)::int + 10 * (select count(*) from pay_rule_sets)::int n").then((r) => r[0].n);
    expect([await seen(SUPER), await seen(PAT), await seen(ANA)]).toEqual([32, 31, 0]);
    expect(await savePay(PAT, [{ worker_id: ids.W001, pay: pay(12.5) }])).toBe(1);
    await expect(savePay(PAT, [{ worker_id: ids.W002, pay: pay(1) }])).rejects.toThrow(/another company/);
    await expect(savePay(ANA, [{ worker_id: ids.W001, pay: pay(1) }])).rejects.toThrow(/Only Super Admins and Payroll/);
    await expect(saveRules(PAT, [])).rejects.toThrow(/Only a Super Admin/);
    await expect(as(SUPER, "update worker_pay set rate = 1")).rejects.toThrow(/permission denied/);
    await expect(as(SUPER, "delete from pay_rule_versions")).rejects.toThrow(/permission denied/);
  });
  it("saves every worker of a file, or none", async () => {
    await expect(savePay(SUPER, [{ worker_id: ids.W001, pay: pay(99) }, { worker_id: ids.W002, pay: pay(99, { set_id: ids.W001 }) }])).rejects.toThrow(/rule set for .* switched off or was deleted/);
    expect(await rows("select rate::float r from worker_pay order by 1")).toEqual([{ r: 12.5 }, { r: 13 }]);
  });
});

describe("changing rules", () => {
  it("keeps the old rules for the months before, and writes down what changed and why", async () => {
    const set = await current("Hourly workers");
    const lines = set.lines.map((l) => (l.name === "Overtime" ? { ...l, value: 1.25 } : l));
    await saveRules(SUPER, [{ ...set, settings: { ...set.settings, min_hours: 100 }, lines }], "2027-02-01", [], "Agreed with the workers");
    expect(await rows(`select from_date::text d, lines -> 1 ->> 'value' v from pay_rule_versions where set_id = '${set.id}' order by 1`)).toEqual([{ d: "2026-12-01", v: "1.5" }, { d: "2027-02-01", v: "1.25" }]);
    const log = await lastLog();
    expect(log.action).toBe("pay_rules.saved");
    expect(log.items).toEqual([{
      about: "Hourly workers", days: ["2027-02-01"], reason: "Agreed with the workers", changes: [
        { field: "min_hours", from: null, to: 100 },
        { field: "Rule Overtime", from: "Normal day, 8 to 10 hours, 1.5x rate, own OT", to: "Normal day, 8 to 10 hours, 1.25x rate, own OT" },
      ],
    }]);
  });
  it("makes no version when nothing changed", async () => {
    const before = await rows("select count(*) from pay_rule_versions");
    await saveRules(SUPER, [await current("Hourly workers")], "2027-03-01");
    expect(await rows("select count(*) from pay_rule_versions")).toEqual(before);
  });
  it("finds a set by its name, as a file does, and adds a new one", async () => {
    const copy = { ...(await current("Monthly staff")), id: undefined };
    await saveRules(SUPER, [{ ...copy, name: "MONTHLY STAFF", note: "New note" }, { ...copy, name: "Supervisors" }]);
    expect((await rows<{ name: string }>("select name from pay_rule_sets order by name")).map((s) => s.name)).toEqual(["Hourly with minimum hours", "Hourly workers", "MONTHLY STAFF", "Supervisors"]);
  });
  it("does not delete or turn round what workers are on", async () => {
    const set = await current("Hourly workers");
    await expect(saveRules(SUPER, [{ ...set, basis: "month" }])).rejects.toThrow(/stays paid by the hour/);
    await expect(as(SUPER, `select delete_pay_rules('${set.id}')`)).rejects.toThrow(/Switch it off/);
    await expect(as(SUPER, `select delete_pay_rules('${set.id}', '2026-12-01')`)).rejects.toThrow(/already started/);
    await as(SUPER, `select set_pay_rules_active('${set.id}', false)`);
    await expect(savePay(SUPER, [{ worker_id: ids.W003, pay: pay(10) }])).rejects.toThrow(/switched off/);
    expect(await savePay(SUPER, [{ worker_id: ids.W001, pay: pay(12.75) }])).toBe(1);
    await as(SUPER, `select set_pay_rules_active('${set.id}', true)`);
    await as(SUPER, `select delete_pay_rules(id) from pay_rule_sets where name = 'Supervisors'`);
    expect(await rows("select 1 from pay_rule_sets where name = 'Supervisors'")).toEqual([]);
  });
});

describe("pay items", () => {
  const dorm = { name: "Dormitory", kind: "deduction", unit: "month", reduces: false, is_active: true };
  it("are added once, kept while in use, and named in the logs", async () => {
    await saveRules(SUPER, [], "2027-02-01", [dorm]);
    await saveRules(SUPER, [], "2027-02-01", [{ ...dorm, name: "dormitory" }]);
    const items = await rows<{ id: string }>("select id from pay_items where kind <> 'cost'");
    expect(items).toHaveLength(1);
    await savePay(SUPER, [{ worker_id: ids.W001, pay: pay(12.75, { items: { [items[0].id]: 150 } }) }], "Moved in");
    expect((await lastLog()).items[0]).toMatchObject({ who: expect.any(String), reason: "Moved in", changes: [{ field: "dormitory", to: 150 }, { field: "pay_from", to: "2027-01-01" }] });
    await expect(as(SUPER, `select delete_pay_item('${items[0].id}')`)).rejects.toThrow(/Switch it off/);
    await expect(saveRules(SUPER, [], "2027-02-01", [{ ...dorm, kind: "allowance" }])).rejects.toThrow(/its type stays/);
  });
});

describe("leave", () => {
  const leave = { joined_on: "2026-07-01", annual_days: null, opening_year: 2027, carried: 1, annual_used: 2, sick_used: 0, hospital_used: 0 };
  it("gives every admin of the worker what a balance needs, without the pay", async () => {
    await savePay(SUPER, [{ worker_id: ids.W001, leave }, { worker_id: ids.W002, leave }]);
    await as(SUPER, `select swap_rest_day(array['${ids.W001}']::uuid[], '2027-01-10', '2027-01-09')`);
    const seen = await as<Record<string, unknown>>(ANA, "select * from leave_facts()");
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ worker_id: ids.W001, rest_day: "Sunday", swaps: [{ from: "2027-01-10", to: "2027-01-09" }], settings: { annual_first: 7, sick_days: 14 } });
    expect(JSON.stringify(seen)).not.toMatch(/12\.75|min_hours|"rate"/);
    await expect(as(ANA, `select swap_rest_day(array['${ids.W001}']::uuid[], '2027-01-10')`)).rejects.toThrow(/Only Super Admins and Payroll/);
  });
  it("keeps the unpaid days of an approved request, and refuses too many", async () => {
    await db.exec(`insert into leave_requests (worker_id, kind, from_date, to_date) values ('${ids.W001}', 'Hospital leave', current_date, current_date + 2)`);
    const [{ id }] = await rows<{ id: string }>("select id from leave_requests");
    await expect(as(ANA, `select decide_leave('${id}', true, null, 4)`)).rejects.toThrow(/cannot be more/);
    await as(ANA, `select decide_leave(p_id => '${id}', p_approve => true, p_note => '', p_unpaid_days => 2)`);
    expect(await as(ANA, "select status, unpaid_days from leave_report")).toEqual([{ status: "Approved", unpaid_days: 2 }]);
    expect(await lastLog()).toMatchObject({ action: "leave.approved", items: [{ changes: [{ field: "unpaid_days", to: 2 }] }] });
    // The earlier version of the app does not send the unpaid days.
    await as(ANA, `select decide_leave(p_id => '${id}', p_approve => false, p_note => 'Not needed')`);
    expect(await rows("select status, unpaid_days from leave_requests")).toEqual([{ status: "Cancelled", unpaid_days: 0 }]);
  });
});

it("deletes only pay that has not started", async () => {
  await savePay(SUPER, [{ worker_id: ids.W001, pay: pay(20, { from_date: "2099-01-01" }) }]);
  const [old, later] = await rows<{ id: string }>(`select id from worker_pay where worker_id = '${ids.W001}' order by from_date`);
  await expect(as(SUPER, `select delete_worker_pay('${old.id}')`)).rejects.toThrow(/already started/);
  await expect(as(ANA, `select delete_worker_pay('${later.id}')`)).rejects.toThrow(/Only Super Admins and Payroll/);
  await as(PAT, `select delete_worker_pay('${later.id}')`);
  expect(await rows(`select 1 from worker_pay where worker_id = '${ids.W001}'`)).toHaveLength(1);
});
