import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, expect, it } from "vitest";

const SUPER = "00000000-0000-4000-8000-000000000001";
/** Payroll admins: Pat of Alpha only, Ola of all companies. */
const PAT = "00000000-0000-4000-8000-000000000003";
const OLA = "00000000-0000-4000-8000-000000000004";
let db: PGlite;
const ids: Record<string, string> = {};
const as = <T>(uid: string | "server", sql: string): Promise<T[]> =>
  db.transaction(async (tx) => {
    await tx.exec(uid === "server" ? "set local role service_role" : `set local role authenticated; set local request.jwt.claim.sub = '${uid}'`);
    return (await tx.query<T>(sql)).rows;
  });
const rows = async <T>(sql: string) => (await db.query<T>(sql)).rows;
const read = (file: string) => readFile(path.join(import.meta.dirname, file), "utf8");
const lastLog = async () => (await rows<{ action: string; admin_name: string; items: unknown[] }>("select action, admin_name, items from admin_logs order by id desc limit 1"))[0];
const keep = (admin: string, kind: string, ref: string | null, amount: number, pay: object[] | null = null, month = "2026-12-01") =>
  as("server", `select keep_month('${admin}', '${kind}', '${month}', ${ref ? `'${ref}'` : "null"}, ${amount}, 'Invoice 12', '{"id": "x"}', '[{"key": "a"}]', ${pay ? `'${JSON.stringify(pay)}'` : "null"})`);
const idOf = async (kind: string) => (await rows<{ id: string }>(`select id from month_states where kind = '${kind}'`))[0].id;
const move = (uid: string, id: string, status: string, amount: number | null, day: string | null) => as(uid, `select move_month('${id}', '${status}', ${amount}, ${day ? `'${day}'` : "null"}, null)`);
const undo = (uid: string, id: string, status: string, reason = "Wrong price") => as(uid, `select undo_month('${id}', '${status}', '${reason}')`);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(await read("supabase-stub.sql"));
  for (const file of (await readdir(path.join(import.meta.dirname, "../supabase/migrations"))).sort()) await db.exec(await read(`../supabase/migrations/${file}`));
  await db.exec(await read("../supabase/seed.sql"));
  await db.exec(`
    -- December 2026 is over.
    create or replace function public.sg_today() returns date language sql stable as $$ select '2027-01-15'::date $$;
    insert into auth.users (id, email) values ('${SUPER}', 's@example.test'), ('${PAT}', 'p@example.test'), ('${OLA}', 'o@example.test');
    insert into profiles (id, full_name, role, all_companies, payroll) values ('${SUPER}', 'Sam Super', 'super_admin', true, false), ('${PAT}', 'Pat Payroll', 'admin', false, true), ('${OLA}', 'Ola Office', 'admin', true, true);
    insert into companies (name) values ('Alpha'), ('Beta') on conflict do nothing;
    insert into admin_companies select '${PAT}', id from companies where name = 'Alpha';
    update workers set named_employer = 'Alpha', payout_company = 'Alpha' where worker_code = 'W001';
    update workers set named_employer = 'Beta', payout_company = 'Beta' where worker_code <> 'W001';
    with c as (insert into clients (name) values ('Big Build') returning id) insert into claim_sheets (client_id, name) select id, 'BB-01' from c;`);
  for (const { k, id } of await rows<{ k: string; id: string }>("select worker_code k, id from workers union all select name, id from claim_sheets union all select name, id from companies")) ids[k] = id;
}, 60_000);

it("lets Payroll admins of all companies submit a claim, once, and after the month", async () => {
  await expect(keep(PAT, "claim", ids["BB-01"], 2000)).rejects.toThrow(/Payroll admin of all companies/);
  await expect(keep(OLA, "claim", ids["BB-01"], 2000, null, "2027-01-01")).rejects.toThrow(/not over yet/);
  await keep(OLA, "claim", ids["BB-01"], 2000);
  await expect(keep(OLA, "claim", ids["BB-01"], 2000)).rejects.toThrow(/did this already/);
  expect(await lastLog()).toMatchObject({ action: "month.submitted", admin_name: "Ola Office", items: [{ about: "Claim BB-01", reason: "Invoice 12", changes: [{ field: "amount", to: 2000 }] }] });
  // The figures come from the server only.
  await expect(as(OLA, `select keep_month('${OLA}', 'claim', '2026-12-01', null, 1, null, null, '[]', null)`)).rejects.toThrow(/permission denied/);
  await expect(as(OLA, "update month_states set amount = 1")).rejects.toThrow(/permission denied/);
});

it("takes what the client certified, and then the day it was paid", async () => {
  const id = await idOf("claim");
  await expect(move(OLA, id, "Paid", null, "2027-01-10")).rejects.toThrow(/status has changed/);
  await expect(move(PAT, id, "Certified", 1800, null)).rejects.toThrow(/all companies/);
  await move(OLA, id, "Certified", 1700, null);
  await move(OLA, id, "Certified", 1800, null);
  await expect(move(OLA, id, "Paid", null, "2027-02-10")).rejects.toThrow(/not in the future/);
  await move(OLA, id, "Paid", null, "2027-01-10");
  expect(await rows("select status, amount::int a, certified::int c, paid_on::text d, jsonb_array_length(steps) n from month_states where kind = 'claim'")).toEqual([{ status: "Paid", a: 2000, c: 1800, d: "2027-01-10", n: 4 }]);
  await expect(as(SUPER, `select delete_claim_sheet('${ids["BB-01"]}')`)).rejects.toThrow(/this claim sheet stays/);
});

it("goes back one step at a time, by a Super Admin with a reason", async () => {
  const id = await idOf("claim");
  await expect(undo(OLA, id, "Paid")).rejects.toThrow(/Only a Super Admin/);
  await expect(undo(SUPER, id, "Paid", " ")).rejects.toThrow(/Write a reason/);
  await undo(SUPER, id, "Paid");
  // A second click does not take back another step.
  await expect(undo(SUPER, id, "Paid")).rejects.toThrow(/status has changed/);
  await undo(SUPER, id, "Certified");
  expect(await rows("select status, certified, paid_on, jsonb_array_length(steps) n from month_states where kind = 'claim'")).toEqual([{ status: "Submitted", certified: null, paid_on: null, n: 1 }]);
  await undo(SUPER, id, "Submitted");
  expect(await rows("select 1 from month_states union all select 1 from month_figures")).toEqual([]);
  expect(await lastLog()).toMatchObject({ action: "month.undone", items: [{ reason: "Wrong price", changes: [{ field: "status", from: "Submitted", to: "Draft" }, { field: "amount", from: 2000 }] }] });
});

it("approves the pay by a Super Admin, and shows each Payroll admin their own workers", async () => {
  const pay = [{ id: ids.W001, net: 1 }, { id: ids.W002, net: 2 }];
  await expect(keep(OLA, "pay", null, 3, pay)).rejects.toThrow(/Only a Super Admin/);
  await keep(SUPER, "pay", null, 3, pay);
  expect(await as(PAT, "select figures ->> 'net' n from month_pay")).toEqual([{ n: "1" }]);
  expect(await as(OLA, "select figures ->> 'net' n from month_pay order by place")).toHaveLength(2);
  // The status, without what everyone together gets.
  expect(await as(PAT, "select status, amount from month_states")).toEqual([{ status: "Approved", amount: null }]);
  expect(await as(PAT, "select 1 from month_figures")).toEqual([]);
});

it("hides claims and subcontractors from Payroll admins of some companies", async () => {
  await keep(SUPER, "sub", ids.Beta, 500);
  expect(await as(PAT, "select kind from month_states")).toEqual([{ kind: "pay" }]);
  expect(await as(OLA, "select kind from month_states order by 1")).toEqual([{ kind: "pay" }, { kind: "sub" }]);
});

it("keeps what was entered for an approved month, and the loans that it took a part of", async () => {
  const add = (month: string) => as(OLA, `select save_pay_adjustment(null, '${ids.W001}', '${month}', 'Advance', 50, 'Agreed')`);
  const loan = (from: string) => as(OLA, `select save_pay_loan('${ids.W001}', 600, 200, '${from}', 'Family')`);
  await expect(add("2026-12-01")).rejects.toThrow(/The pay of December 2026 is approved/);
  await add("2027-01-01");
  await expect(loan("2026-12-01")).rejects.toThrow(/is approved/);
  await loan("2027-01-01");
  // A loan from before the approval: it can end later, but not in the approved month.
  await undo(SUPER, await idOf("pay"), "Approved");
  await loan("2026-12-01");
  await keep(SUPER, "pay", null, 3, [{ id: ids.W001 }]);
  const [{ id }] = await rows<{ id: string }>("select id from pay_loans where from_month = '2026-12-01'");
  await expect(as(OLA, `select delete_pay_loan('${id}')`)).rejects.toThrow(/is approved/);
  await expect(as(OLA, `select end_pay_loan('${id}', '2026-12-01')`)).rejects.toThrow(/is approved/);
  await as(OLA, `select end_pay_loan('${id}', '2027-01-01')`);
});

it("keeps the approved figures of a worker who is deleted", async () => {
  await as(SUPER, `select delete_worker('${ids.W001}', 'W001')`);
  expect(await rows("select worker_id, figures ->> 'id' f from month_pay")).toEqual([{ worker_id: null, f: ids.W001 }]);
  expect(await rows("select 1 from pay_loans")).toEqual([]);
});
