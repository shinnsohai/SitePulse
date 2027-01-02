import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

const SUPER = "00000000-0000-4000-8000-000000000001";
/** Both look after Alpha only. Pat has Payroll. */
const ANA = "00000000-0000-4000-8000-000000000002";
const PAT = "00000000-0000-4000-8000-000000000003";
let db: PGlite;
let converted: unknown[];
const ids: Record<string, string> = {};
const as = <T>(uid: string, sql: string): Promise<T[]> =>
  db.transaction(async (tx) => {
    await tx.exec(`set local role authenticated; set local request.jwt.claim.sub = '${uid}'`);
    return (await tx.query<T>(sql)).rows;
  });
const rows = async <T>(sql: string) => (await db.query<T>(sql)).rows;
const read = (file: string) => readFile(path.join(import.meta.dirname, file), "utf8");
const json = (v: unknown) => `'${JSON.stringify(v).replaceAll("'", "''")}'::jsonb`;
const save = (uid: string, v: { clients?: unknown[]; sheets?: unknown[]; packages?: unknown[]; lines?: unknown[] }) =>
  as<{ n: number }>(uid, `select save_claim_sheets(${json(v.clients ?? [])}, ${json(v.sheets ?? [])}, ${json(v.packages ?? [])}, ${json(v.lines ?? [])}) n`).then((r) => r[0].n);
const line = (more = {}) => ({
  sheet: "BB-01", role_id: null, name: null, basis: "day", price: 160, day_hours: 8, month_days: null, ot_price: 20, sunday_times: null, holiday_times: null, night_times: null, night_from: null, night_to: null,
  code: null, ot_code: null, ordered: 300, ot_ordered: null, used_before: 0, ot_used_before: 0, from_date: "2026-12-01", to_date: null, ...more,
});
const lastLog = async () => (await rows<{ action: string; items: Record<string, unknown>[] }>("select action, items from admin_logs order by id desc limit 1"))[0];

beforeAll(async () => {
  db = new PGlite();
  await db.exec(await read("supabase-stub.sql"));
  const files = (await readdir(path.join(import.meta.dirname, "../supabase/migrations"))).sort();
  const sheets = files.findIndex((f) => f.startsWith("033"));
  for (const file of files.slice(0, sheets)) await db.exec(await read(`../supabase/migrations/${file}`));
  await db.exec(await read("../supabase/seed.sql"));
  // Hourly rates from before there were claim sheets: some for a package, some for all packages of the client.
  await db.exec(`
    insert into clients (name) values ('Old Co'), ('Plain Co');
    insert into trades (name) values ('Old role A'), ('Old role B');
    insert into packages (code, name) values ('OLD-1', 'Old 1'), ('OLD-2', 'Old 2'), ('OLD-3', 'Old 3');
    insert into package_clients select p.id, c.id from packages p join clients c on c.name = case p.code when 'OLD-3' then 'Plain Co' else 'Old Co' end where p.code like 'OLD%';
    insert into claim_rates (client_id, package_id, role_id, from_date, nt, ot, sunday, holiday)
      select c.id, p.id, t.id, v.d::date, v.nt, v.ot, v.sun, null from (values ('OLD-1', 'Old role A', '2026-12-01', 20, 30, 40), (null, 'Old role A', '2026-12-01', 18, null, null), (null, 'Old role B', '2027-01-01', 15, null, null)) v(code, role, d, nt, ot, sun)
      join clients c on c.name = 'Old Co' left join packages p on p.code = v.code join trades t on t.name = v.role;`);
  for (const file of files.slice(sheets)) await db.exec(await read(`../supabase/migrations/${file}`));
  converted = await rows(`select s.name sheet, t.name role, l.basis, l.price::float price, l.ot_price::float ot, l.sunday_times::float sunday, l.from_date::text d,
    (select string_agg(p.code, ', ' order by p.code) from claim_sheet_packages x join packages p on p.id = x.package_id where x.sheet_id = s.id) packages
    from claim_sheets s left join claim_lines l on l.sheet_id = s.id left join trades t on t.id = l.role_id order by 1, 2`);
  await db.exec("delete from claim_sheets; delete from clients;");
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

it("turns the hourly rates from before into claim sheets", () => {
  const old = (sheet: string, packages: string, more: object) => ({ sheet, packages, role: null, basis: null, price: null, ot: null, sunday: null, d: null, ...more });
  expect(converted).toEqual([
    old("Old Co", "OLD-2", { role: "Old role A", basis: "hour", price: 18, d: "2026-12-01" }),
    old("Old Co", "OLD-2", { role: "Old role B", basis: "hour", price: 15, d: "2027-01-01" }),
    old("Old Co, OLD-1", "OLD-1", { role: "Old role A", basis: "hour", price: 20, ot: 30, sunday: 2, d: "2026-12-01" }),
    old("Old Co, OLD-1", "OLD-1", { role: "Old role B", basis: "hour", price: 15, d: "2027-01-01" }),
    old("Plain Co", "OLD-3", {}),
  ]);
});

describe("claim sheets", () => {
  it("are changed by Super Admins and Payroll admins of all companies, and read by Payroll admins only", async () => {
    const pkg = (await rows<{ id: string }>("select id from packages order by code limit 1"))[0].id;
    expect(await save(SUPER, { clients: [{ name: "Big Build" }], sheets: [{ name: "BB-01", client: "big build" }], packages: [{ package_id: pkg, sheet: "bb-01" }], lines: [line(), line({ role_id: ids.Hoister, price: 144 })] })).toBe(4);
    const log = await lastLog();
    expect(log.action).toBe("claims.saved");
    expect(log.items[3]).toMatchObject({ about: "BB-01, Hoister", days: ["2026-12-01"], changes: expect.arrayContaining([{ field: "basis", from: null, to: "day" }, { field: "price", from: null, to: 144 }, { field: "ordered", from: null, to: 300 }]) });
    const seen = (uid: string) => as<{ n: number }>(uid, "select (select count(*) from claim_sheets)::int + 10 * (select count(*) from claim_lines)::int + 100 * (select count(*) from claim_sheet_packages)::int n").then((r) => r[0].n);
    expect([await seen(SUPER), await seen(PAT), await seen(ANA)]).toEqual([121, 121, 0]);
    await expect(save(PAT, { clients: [{ name: "Other" }] })).rejects.toThrow(/Only a Super Admin/);
    await expect(as(SUPER, "delete from claim_lines")).rejects.toThrow(/permission denied/);
  });
  it("change a line that has an ID, and only log what is different", async () => {
    const [{ id }] = await rows<{ id: string }>("select id from claim_lines where role_id is null");
    expect(await save(SUPER, { lines: [line({ id })] })).toBe(0);
    expect(await save(SUPER, { lines: [line({ id, price: 165.5 })] })).toBe(1);
    expect((await lastLog()).items).toEqual([{ about: "BB-01, other roles", days: ["2026-12-01"], changes: [{ field: "price", from: 160, to: 165.5 }] }]);
    await expect(save(SUPER, { lines: [line()] })).rejects.toThrow(/claim_lines_role_idx/);
    // A charge without a worker needs a name, and a night price its times.
    await expect(save(SUPER, { lines: [line({ basis: "fixed" })] })).rejects.toThrow(/check constraint/);
    await expect(save(SUPER, { lines: [line({ role_id: ids["Hoist man"], night_times: 1.5 })] })).rejects.toThrow(/check constraint/);
  });
  it("save all of a file or nothing", async () => {
    await expect(save(SUPER, { clients: [{ name: "New Co" }], lines: [line({ sheet: "Nothing" })] })).rejects.toThrow(/no claim sheet Nothing/);
    expect(await rows("select 1 from clients where name = 'New Co'")).toEqual([]);
  });
  it("follow a trade that is merged into another", async () => {
    await save(SUPER, { lines: [line({ role_id: ids["Hoist man"], price: 99 }), line({ role_id: ids["Hoist man"], price: 150, from_date: "2027-03-01" })] });
    await as(SUPER, `select merge_trades('${ids["Hoist man"]}', '${ids.Hoister}')`);
    expect(await rows(`select from_date::text d, price::float n from claim_lines where role_id = '${ids.Hoister}' order by 1`)).toEqual([{ d: "2026-12-01", n: 144 }, { d: "2027-03-01", n: 150 }]);
  });
  it("keep a client that is still used, and go with their prices", async () => {
    await expect(as(SUPER, "select delete_client((select id from clients where name = 'Big Build'))")).rejects.toThrow(/still has claim sheets/);
    await as(SUPER, "select delete_claim_line((select id from claim_lines where from_date = '2027-03-01'))");
    expect(await lastLog()).toMatchObject({ action: "claims.deleted", items: [{ about: "BB-01, Hoister", days: ["2027-03-01"] }] });
    await expect(as(PAT, "select delete_claim_sheet((select id from claim_sheets))")).rejects.toThrow(/Only a Super Admin/);
    await as(SUPER, "select delete_claim_sheet((select id from claim_sheets))");
    await as(SUPER, "select delete_client((select id from clients where name = 'Big Build'))");
    expect((await lastLog()).items).toEqual([{ about: "Client Big Build" }]);
    expect(await rows("select 1 from claim_lines union all select 1 from claim_sheet_packages")).toEqual([]);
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
    expect(all[0].days[0]).toMatchObject({ day: "2026-12-02", nt: 8, ot: 2, records: [{ role: "Hoister", hours: 11, night: false, from: expect.stringMatching(/^2026-12-02T(00|08):00/), until: expect.any(String) }] });
    // The same day of two workers is one row, without who they are.
    const use = (uid: string) => as<{ workers: number; day: Row["days"][number] }>(uid, "select workers, day from claim_use('2026-12-01')");
    expect(await use(SUPER)).toEqual([{ workers: 2, day: expect.objectContaining({ day: "2026-12-02", nt: 8, ot: 2 }) }]);
    expect(JSON.stringify(await use(SUPER))).not.toContain(all[0].days[0].records[0].id);
    expect([(await use(PAT))[0].workers, await use(ANA)]).toEqual([1, []]);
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
