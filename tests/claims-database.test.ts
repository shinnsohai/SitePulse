import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

const SUPER = "00000000-0000-4000-8000-000000000001";
/** Both look after Alpha only. Pat has Payroll. */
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
const save = (uid: string, v: { clients?: unknown[]; packages?: unknown[]; rates?: unknown[] }) =>
  as<{ n: number }>(uid, `select save_claims(${json(v.clients ?? [])}, ${json(v.packages ?? [])}, ${json(v.rates ?? [])}) n`).then((r) => r[0].n);
const rate = (more = {}) => ({ client: "Big Build", package_id: null, role_id: null, from_date: "2026-12-01", nt: 20, ot: 30, bonus: null, sunday: 40, holiday: null, ...more });
const lastLog = async () => (await rows<{ action: string; items: Record<string, unknown>[] }>("select action, items from admin_logs order by id desc limit 1"))[0];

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
    insert into trades (name) values ('Hoister'), ('Hoist man');
    update workers set named_employer = 'Alpha', payout_company = 'Alpha' where worker_code = 'W001';
    update workers set named_employer = 'Beta', payout_company = 'Beta' where worker_code <> 'W001';`);
  for (const { k, id } of await rows<{ k: string; id: string }>("select worker_code k, id from workers union all select name, id from trades union all select code, id from packages")) ids[k] = id;
}, 60_000);

describe("clients and claim rates", () => {
  it("are changed by Super Admins and Payroll admins of all companies, and read by Payroll admins only", async () => {
    const pkg = (await rows<{ id: string }>("select id from packages order by code limit 1"))[0].id;
    expect(await save(SUPER, { clients: [{ name: "Big Build" }], packages: [{ package_id: pkg, client: "big build" }], rates: [rate(), rate({ role_id: ids.Hoister, nt: 25 })] })).toBe(4);
    const log = await lastLog();
    expect(log.action).toBe("claims.saved");
    expect(log.items[3]).toMatchObject({ about: "Big Build, all packages, Hoister", days: ["2026-12-01"], changes: [{ field: "nt", to: 25 }, { field: "ot", to: 30 }, { field: "sunday", to: 40 }] });
    const seen = (uid: string) => as<{ n: number }>(uid, "select (select count(*) from clients)::int + 10 * (select count(*) from claim_rates)::int + 100 * (select count(*) from package_clients)::int n").then((r) => r[0].n);
    expect([await seen(SUPER), await seen(PAT), await seen(ANA)]).toEqual([121, 121, 0]);
    await expect(save(PAT, { clients: [{ name: "Other" }] })).rejects.toThrow(/Only a Super Admin/);
    await expect(as(SUPER, "delete from claim_rates")).rejects.toThrow(/permission denied/);
  });
  it("skips a rate that says the same again, and keeps the old one when a new one starts later", async () => {
    expect(await save(SUPER, { rates: [rate({ from_date: "2027-01-01" })] })).toBe(0);
    expect(await save(SUPER, { rates: [rate({ from_date: "2027-02-01", nt: 22 })] })).toBe(1);
    expect(await rows("select from_date::text d, nt::float n from claim_rates where role_id is null order by 1")).toEqual([{ d: "2026-12-01", n: 20 }, { d: "2027-02-01", n: 22 }]);
  });
  it("saves all of a file or nothing", async () => {
    await expect(save(SUPER, { clients: [{ name: "New Co" }], rates: [rate({ client: "Nobody" })] })).rejects.toThrow(/no client Nobody/);
    expect(await rows("select 1 from clients where name = 'New Co'")).toEqual([]);
  });
  it("follow a trade that is merged into another", async () => {
    await save(SUPER, { rates: [rate({ role_id: ids["Hoist man"], nt: 99 }), rate({ role_id: ids["Hoist man"], nt: 27, from_date: "2027-03-01" })] });
    await as(SUPER, `select merge_trades('${ids["Hoist man"]}', '${ids.Hoister}')`);
    expect(await rows(`select from_date::text d, nt::float n from claim_rates where role_id = '${ids.Hoister}' order by 1`)).toEqual([{ d: "2026-12-01", n: 25 }, { d: "2027-03-01", n: 27 }]);
  });
  it("keep a client that is still used", async () => {
    const [{ id }] = await rows<{ id: string }>("select id from clients");
    await expect(as(SUPER, `select delete_client('${id}')`)).rejects.toThrow(/still has packages or claim rates/);
    await save(SUPER, { clients: [{ name: "Spare" }] });
    await as(SUPER, "select delete_client((select id from clients where name = 'Spare'))");
    expect((await lastLog()).items).toEqual([{ about: "Client Spare" }]);
    await as(SUPER, "select delete_claim_rate((select id from claim_rates where from_date = '2027-02-01'))");
    expect(await lastLog()).toMatchObject({ action: "claims.deleted", items: [{ about: "Big Build, all packages, all roles", days: ["2027-02-01"] }] });
  });
});

describe("the month behind the report", () => {
  type Row = { worker_code: string; company: string; days: { day: string; nt: number; ot: number; records: { id: string; role: string; package_id: string; hours: number; night: boolean }[] }[] };
  const month = (uid: string) => as<Row>(uid, "select worker_code, company, days from claim_month('2026-12-01') where days <> '[]' order by 1");
  it("gives the hours, package and role of each record, to those who may see them", async () => {
    await db.exec(`insert into attendance_logs (worker_id, attendance_date, shift, package_id, sub_package_id, clock_in_at, clock_out_at, status, trade)
      select w.id, '2026-12-02', 'Day', s.package_id, s.id, '2026-12-02 08:00+08', '2026-12-02 19:00+08', 'Completed', 'Hoister'
      from workers w, (select * from sub_packages order by code limit 1) s where w.worker_code in ('W001', 'W002')`);
    const all = await month(SUPER);
    expect(all.map((r) => [r.worker_code, r.company])).toEqual([["W001", "Alpha"], ["W002", "Beta"]]);
    expect(all[0].days[0]).toMatchObject({ day: "2026-12-02", nt: 8, ot: 2, records: [{ role: "Hoister", hours: 11, night: false }] });
    expect((await month(PAT)).map((r) => r.worker_code)).toEqual(["W001"]);
    expect(await month(ANA)).toEqual([]);
  });
  it("lets a Payroll admin change the role claimed, for their own workers", async () => {
    const all = await month(SUPER);
    const [mine, other] = all.map((r) => r.days[0].records[0].id);
    const [role] = await rows<{ id: string; name: string }>("select id, name from trades where name <> 'Hoister' order by name limit 1");
    await as(PAT, `select set_claim_role(array['${mine}']::uuid[], '${role.id}')`);
    expect(await lastLog()).toMatchObject({ action: "claims.role", items: [{ code: "W001", days: ["2026-12-02"], changes: [{ field: "role", from: "Hoister", to: role.name }] }] });
    expect((await month(SUPER))[0].days[0].records[0].role).toBe(role.name);
    await expect(as(PAT, `select set_claim_role(array['${other}']::uuid[], '${role.id}')`)).rejects.toThrow(/another company/);
    await expect(as(ANA, `select set_claim_role(array['${mine}']::uuid[], '${ids.Hoister}')`)).rejects.toThrow(/Only Super Admins and Payroll/);
  });
});
