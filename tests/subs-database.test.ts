import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, expect, it } from "vitest";

const SUPER = "00000000-0000-4000-8000-000000000001";
/** Payroll, for Alpha only. */
const PAT = "00000000-0000-4000-8000-000000000003";
/** Payroll, for all companies. */
const POL = "00000000-0000-4000-8000-000000000004";
let db: PGlite;
const ids: Record<string, string> = {};
const as = <T>(uid: string, sql: string): Promise<T[]> =>
  db.transaction(async (tx) => {
    await tx.exec(`set local role authenticated; set local request.jwt.claim.sub = '${uid}'`);
    return (await tx.query<T>(sql)).rows;
  });
const rows = async <T>(sql: string) => (await db.query<T>(sql)).rows;
const read = (file: string) => readFile(path.join(import.meta.dirname, file), "utf8");
const save = (uid: string, ...lines: unknown[]) => as<{ n: number }>(uid, `select save_sub_lines('${JSON.stringify(lines)}'::jsonb) n`).then((r) => r[0].n);
const line = (more = {}) => ({
  sheet: "Delta Works", role_id: null, worker_id: null, name: null, basis: "hour", price: 12, day_hours: 8, month_days: null, ot_price: 15, sunday_times: null, holiday_times: null, night_times: null, night_from: null, night_to: null,
  code: null, ordered: null, used_before: 0, from_date: "2026-12-01", to_date: null, ...more,
});
const logs = () => rows<{ action: string; items: Record<string, unknown>[] }>("select action, items from admin_logs order by id");
const lastLog = async () => (await logs()).at(-1)!;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(await read("supabase-stub.sql"));
  for (const file of (await readdir(path.join(import.meta.dirname, "../supabase/migrations"))).sort()) await db.exec(await read(`../supabase/migrations/${file}`));
  await db.exec(await read("../supabase/seed.sql"));
  await db.exec(`
    insert into auth.users (id, email) values ('${SUPER}', 's@example.test'), ('${PAT}', 'p@example.test'), ('${POL}', 'o@example.test');
    insert into profiles (id, full_name, role, all_companies, payroll) values ('${SUPER}', 'Sam Super', 'super_admin', true, false), ('${PAT}', 'Pat Payroll', 'admin', false, true), ('${POL}', 'Pol Payroll', 'admin', true, true);
    insert into companies (name) values ('Alpha'), ('Delta Works');
    insert into admin_companies select '${PAT}', id from companies where name = 'Alpha';
    insert into trades (name) values ('Hoister'), ('Hoist man');`);
  for (const { k, id } of await rows<{ k: string; id: string }>("select worker_code k, id from workers union all select name, id from trades union all select name, id from companies")) ids[k] = id;
}, 60_000);

it("marks a company as a subcontractor, with one entry in the logs", async () => {
  await expect(save(POL, line())).rejects.toThrow(/Delta Works is not a subcontractor/);
  await expect(as(PAT, `select set_subcontractor('${ids["Delta Works"]}', true)`)).rejects.toThrow(/Only a Super Admin/);
  const before = (await logs()).length;
  await as(POL, `select set_subcontractor('${ids["Delta Works"]}', true)`);
  await as(POL, `select set_subcontractor('${ids["Delta Works"]}', true)`);
  expect((await logs()).slice(before)).toMatchObject([{ action: "subs.saved", items: [{ about: "Delta Works", changes: [{ field: "is_subcontractor", from: false, to: true }] }] }]);
});

it("keeps prices for roles, one worker and charges, and hides them from admins of some companies", async () => {
  expect(await save(POL, line(), line({ role_id: ids.Hoister, price: 14 }), line({ worker_id: ids.W001, price: 20 }), line({ basis: "fixed", name: "Tools", price: 300 }))).toBe(4);
  expect((await lastLog()).items.map((i) => i.about)).toEqual(["Delta Works, other roles", "Delta Works, Hoister", expect.stringMatching(/^Delta Works, .+ \(W001\)$/), "Delta Works, Tools"]);
  const seen = (uid: string) => as(uid, "select id from sub_lines").then((r) => r.length);
  expect([await seen(SUPER), await seen(POL), await seen(PAT)]).toEqual([4, 4, 0]);
  await expect(save(PAT, line())).rejects.toThrow(/Only a Super Admin/);
  await expect(save(POL, line())).rejects.toThrow(/sub_lines_role_idx/);
  await expect(save(POL, line({ role_id: ids.Hoister, worker_id: ids.W001, from_date: "2027-01-01" }))).rejects.toThrow(/check constraint/);
  await expect(as(SUPER, "delete from sub_lines")).rejects.toThrow(/permission denied/);

  const [{ id }] = await rows<{ id: string }>(`select id from sub_lines where role_id = '${ids.Hoister}'`);
  expect(await save(POL, line({ id, role_id: ids.Hoister, price: 14 }))).toBe(0);
  expect(await save(POL, line({ id, role_id: ids.Hoister, price: 14.5 }))).toBe(1);
  expect((await lastLog()).items).toEqual([{ about: "Delta Works, Hoister", days: ["2026-12-01"], changes: [{ field: "price", from: 14, to: 14.5 }] }]);
});

it("follows a trade that is merged, and deletes a price", async () => {
  await save(POL, line({ role_id: ids["Hoist man"], price: 9 }), line({ role_id: ids["Hoist man"], price: 16, from_date: "2027-02-01" }));
  await as(SUPER, `select merge_trades('${ids["Hoist man"]}', '${ids.Hoister}')`);
  expect(await rows(`select from_date::text d, price::float n from sub_lines where role_id = '${ids.Hoister}' order by 1`)).toEqual([{ d: "2026-12-01", n: 14.5 }, { d: "2027-02-01", n: 16 }]);
  await as(POL, "select delete_sub_line((select id from sub_lines where from_date = '2027-02-01'))");
  expect(await lastLog()).toMatchObject({ action: "subs.deleted", items: [{ about: "Delta Works, Hoister", days: ["2027-02-01"] }] });
});

it("keeps one bill a month", async () => {
  const bill = (uid: string, amount: string, note = "null", company = "Delta Works") => as(uid, `select save_sub_bill('${ids[company]}', '2026-12-01', ' INV-7 ', ${amount}, ${note})`);
  await bill(POL, "1200.5");
  await bill(POL, "1200.5");
  await bill(SUPER, "1250", "'Two days more'");
  expect(await as(POL, "select number, amount::float amount, note, saved_by_name from sub_bills")).toEqual([{ number: "INV-7", amount: 1250, note: "Two days more", saved_by_name: "Sam Super" }]);
  expect(await lastLog()).toMatchObject({ action: "subs.bill", items: [{ about: "Delta Works", month: "2026-12-01", changes: [{ field: "amount", from: 1200.5, to: 1250 }, { field: "note", to: "Two days more" }] }] });
  expect(await as(PAT, "select 1 from sub_bills")).toEqual([]);
  await expect(bill(PAT, "1")).rejects.toThrow(/Only a Super Admin/);
  await expect(bill(POL, "1", "null", "Alpha")).rejects.toThrow(/not a subcontractor/);
  await bill(POL, "null");
  expect(await rows("select 1 from sub_bills")).toEqual([]);
  await expect(as(SUPER, "delete from companies where name = 'Delta Works'")).rejects.toThrow(/foreign key|violates/);
});
