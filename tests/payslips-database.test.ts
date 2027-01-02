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
const idOf = async (kind: string) => (await rows<{ id: string }>(`select id from month_states where kind = '${kind}'`))[0].id;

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

const show = (admin: string, slips: object[], uid: string = "server") => as<{ n: number }>(uid, `select show_payslips('${admin}', '${ids.state}', '${JSON.stringify(slips)}') n`);
const slip = (code: string, net: number) => ({ id: ids[code], net, name: code });
const all = () => rows<{ n: string }>("select slip ->> 'name' n from payslips order by 1");

it("shows payslips only by a Super Admin through the server, and only with the approved amounts", async () => {
  await as("server", `select keep_month('${SUPER}', 'pay', '2026-12-01', null, 3, null, null, '[]', '${JSON.stringify([slip("W001", 1), slip("W002", 2)])}')`);
  ids.state = await idOf("pay");
  await expect(show(OLA, [slip("W001", 1)])).rejects.toThrow(/Only a Super Admin/);
  await expect(show(SUPER, [slip("W001", 1)], SUPER)).rejects.toThrow(/permission denied/);
  await expect(show(SUPER, [slip("W001", 99), slip("W003", 5)])).rejects.toThrow(/no new payslip/);
  expect(await show(SUPER, [slip("W001", 1)])).toEqual([{ n: 1 }]);
  // The next one follows later. The first stays as it was shown.
  expect(await show(SUPER, [{ ...slip("W001", 1), name: "changed" }, slip("W002", 2)])).toEqual([{ n: 1 }]);
  expect(await all()).toEqual([{ n: "W001" }, { n: "W002" }]);
  expect(await lastLog()).toMatchObject({ action: "payslips.shown", admin_name: "Sam Super", items: [{ about: "1 payslip", month: "2026-12-01" }] });
});

it("shows Payroll admins the payslips of their own workers, and nobody changes them", async () => {
  expect(await as(PAT, "select slip ->> 'name' n from payslips")).toEqual([{ n: "W001" }]);
  expect(await as(OLA, "select 1 from payslips")).toHaveLength(2);
  for (const sql of ["delete from payslips", "update payslips set slip = '{}'"]) await expect(as(SUPER, sql)).rejects.toThrow(/permission denied/);
  await expect(db.transaction(async (tx) => { await tx.exec("set local role anon"); await tx.query("select 1 from payslips"); })).rejects.toThrow(/permission denied/);
});

it("hides them by a Super Admin with a reason, and opening the pay again takes them away", async () => {
  const hide = (uid: string, reason: string) => as(uid, `select hide_payslips('${ids.state}', '${reason}')`);
  await expect(hide(OLA, "Test")).rejects.toThrow(/Only a Super Admin/);
  await expect(hide(SUPER, " ")).rejects.toThrow(/Write a reason/);
  await hide(SUPER, "Only a test");
  expect(await all()).toEqual([]);
  expect(await lastLog()).toMatchObject({ action: "payslips.hidden", items: [{ about: "2 payslips", reason: "Only a test" }] });
  await expect(hide(SUPER, "Again")).rejects.toThrow(/not shown any more/);
  await show(SUPER, [slip("W001", 1)]);
  await as(SUPER, `select undo_month('${ids.state}', 'Approved', 'Wrong price')`);
  expect(await all()).toEqual([]);
  await expect(show(SUPER, [slip("W001", 1)])).rejects.toThrow(/not approved any more/);
});

it("writes down the name for payslips of a company", async () => {
  const name = (uid: string, to: string) => as(uid, `select set_legal_name('${ids.Alpha}', '${to}')`);
  await expect(name(OLA, "X")).rejects.toThrow(/Only a Super Admin/);
  await name(SUPER, " Alpha Builders Pte. Ltd. ");
  expect(await rows("select legal_name n from companies where name = 'Alpha'")).toEqual([{ n: "Alpha Builders Pte. Ltd." }]);
  const count = async () => (await rows<{ n: number }>("select count(*)::int n from admin_logs"))[0].n;
  expect(await lastLog()).toMatchObject({ action: "company.edited", items: [{ about: "Alpha", changes: [{ field: "legal_name", to: "Alpha Builders Pte. Ltd." }] }] });
  const before = await count();
  await name(SUPER, "Alpha Builders Pte. Ltd.");
  expect(await count()).toBe(before);
});
