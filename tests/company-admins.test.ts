import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

const SUPER = "00000000-0000-4000-8000-000000000001";
/** Looks after Alpha. */
const ANA = "00000000-0000-4000-8000-000000000002";
/** Looks after Beta. */
const BEN = "00000000-0000-4000-8000-000000000003";
/** Looks after no company yet. */
const NEW = "00000000-0000-4000-8000-000000000004";
/** An admin from before there were company admins. */
const OLD = "00000000-0000-4000-8000-000000000005";
let db: PGlite;

async function as<T>(uid: string, sql: string): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role authenticated; set local request.jwt.claim.sub = '${uid}'`);
    return (await tx.query<T>(sql)).rows;
  });
}
async function server<T>(sql: string): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.exec("set local role service_role");
    return (await tx.query<T>(sql)).rows;
  });
}
const read = (file: string) => readFile(path.join(import.meta.dirname, file), "utf8");
const rows = async <T>(sql: string) => (await db.query<T>(sql)).rows;
const codes = async (uid: string, sql = "select worker_code from workers") => (await as<{ worker_code: string }>(uid, sql)).map((r) => r.worker_code).sort();
const idOf = async (code: string) => (await rows<{ id: string }>(`select id from workers where worker_code = '${code}'`))[0].id;
const HIDDEN = /another company/;

// W001 is Alpha's alone, W002 Beta's alone, W003 has a permit from Alpha and is paid by Beta, W004 has no company.
beforeAll(async () => {
  db = new PGlite();
  await db.exec(await read("supabase-stub.sql"));
  const files = (await readdir(path.join(import.meta.dirname, "../supabase/migrations"))).sort();
  for (const file of files.filter((f) => f < "023")) await db.exec(await read(`../supabase/migrations/${file}`));
  await db.exec(await read("../supabase/seed.sql"));
  await db.exec(`insert into auth.users (id) values ('${SUPER}'), ('${ANA}'), ('${BEN}'), ('${NEW}'), ('${OLD}');
    insert into profiles (id, role, full_name) values ('${SUPER}', 'super_admin', 'Sue Super'), ('${OLD}', 'admin', 'Olga Old')`);
  for (const file of files.filter((f) => f >= "023")) await db.exec(await read(`../supabase/migrations/${file}`));
  await db.exec(`insert into profiles (id, role, full_name) values
      ('${ANA}', 'admin', 'Ana Alpha'), ('${BEN}', 'admin', 'Ben Beta'), ('${NEW}', 'admin', 'Nia New');
    insert into companies (name) values ('Alpha'), ('Beta'), ('Gamma');
    delete from workers where worker_code not in ('W001', 'W002', 'W003', 'W004');
    update workers set packages = '{}', sites = '{}', permits = '{}', named_employer = null, payout_company = null;
    update workers set named_employer = 'Alpha', payout_company = 'Alpha' where worker_code = 'W001';
    update workers set named_employer = 'Beta', payout_company = 'Beta' where worker_code = 'W002';
    update workers set named_employer = 'Alpha', payout_company = 'Beta' where worker_code = 'W003'`);
  await server(`select set_admin_companies('${ANA}', false, array(select id from companies where name = 'Alpha'))`);
  await server(`select set_admin_companies('${BEN}', false, array(select id from companies where name = 'Beta'))`);
  await db.exec(`insert into attendance_logs (worker_id, attendance_date, shift, package_id, sub_package_id, clock_in_at, clock_out_at, status)
    select w.id, '2026-12-07', 'Day', s.package_id, s.id, '2026-12-07 08:20+08', '2026-12-07 17:00+08', 'Completed'
    from workers w cross join (select id, package_id from sub_packages order by id limit 1) s`);
}, 60_000);

describe("which workers an admin sees", () => {
  it("shows the workers of either company, and everyone to those who look after all companies", async () => {
    expect(await codes(ANA)).toEqual(["W001", "W003"]);
    expect(await codes(BEN)).toEqual(["W002", "W003"]);
    expect(await codes(NEW)).toEqual([]);
    expect(await codes(SUPER)).toEqual(["W001", "W002", "W003", "W004"]);
    expect(await codes(OLD)).toEqual(["W001", "W002", "W003", "W004"]);
  });
  it("hides the records of everyone else on every page", async () => {
    expect(await codes(ANA, "select worker_code from attendance_report")).toEqual(["W001", "W003"]);
    expect(await codes(BEN, "select worker_code from timecards('2026-12-01')")).toEqual(["W002", "W003"]);
    expect(await codes(NEW, "select worker_code from attendance_report")).toEqual([]);
  });
  it("has the rule on every table that belongs to a worker", async () => {
    const open = await rows<{ name: string }>(`
      select c.relname as name from pg_class c
      where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and has_any_column_privilege('authenticated', c.oid, 'select')
        and exists (select 1 from pg_constraint k where k.conrelid = c.oid and k.contype = 'f'
          and k.confrelid in ('workers'::regclass, 'attendance_logs'::regclass, 'leave_requests'::regclass))
        and not exists (select 1 from pg_policy p where p.polrelid = c.oid and not p.polpermissive)`);
    expect(open).toEqual([]);
  });
  it("opens only their own workers' photos and certificates", async () => {
    await db.exec(`insert into storage.objects (bucket_id, name)
      select b, w.id || '/' || w.worker_code from workers w cross join unnest('{face-captures,ppe-photos,certificates}'::text[]) b;
      insert into storage.objects (bucket_id, name) values ('notice-photos', 'n.jpg'), ('company-logos', 'l.png')`);
    const seen = async (uid: string) =>
      (await as<{ l: string }>(uid, "select bucket_id || ' ' || split_part(name, '/', 2) as l from storage.objects")).map((r) => r.l).sort();
    expect(await seen(ANA)).toEqual([
      "certificates W001", "certificates W003", "company-logos ", "face-captures W001", "face-captures W003", "notice-photos ", "ppe-photos W001", "ppe-photos W003",
    ]);
    expect(await seen(SUPER)).toHaveLength(14);
  });
  it("only lets the server change who looks after which company", async () => {
    await expect(as(ANA, `select set_admin_companies('${ANA}', true, '{}')`)).rejects.toThrow(/permission denied/);
    await expect(as(ANA, "update profiles set all_companies = true")).rejects.toThrow(/permission denied/);
    await expect(as(ANA, "select * from admin_companies")).rejects.toThrow(/permission denied/);
    await expect(server(`select set_admin_companies('${ANA}', false, '{}')`)).rejects.toThrow(/at least one company/);
    expect(await as(ANA, "select my_companies() as mine")).toEqual([{ mine: ["Alpha"] }]);
  });
  it("applies a change at once", async () => {
    await server(`select set_admin_companies('${NEW}', false, array(select id from companies where name in ('Alpha', 'Beta')))`);
    expect(await codes(NEW)).toEqual(["W001", "W002", "W003"]);
    await server(`select set_admin_companies('${NEW}', false, array(select id from companies where name = 'Gamma'))`);
    expect(await codes(NEW)).toEqual([]);
  });
});

describe("what a company admin can change", () => {
  it("changes their own workers, and nobody else's", async () => {
    await as(ANA, "update workers set nationality = 'Test' ");
    expect((await rows<{ worker_code: string }>("select worker_code from workers where nationality = 'Test' order by 1")).map((r) => r.worker_code)).toEqual(["W001", "W003"]);
  });
  it("keeps every timecard and attendance action to their own workers", async () => {
    const [w1, w2] = [await idOf("W001"), await idOf("W002")];
    const log = async (id: string) => (await rows<{ id: string }>(`select id from attendance_logs where worker_id = '${id}'`))[0].id;
    await as(ANA, `select decide_late('${await log(w1)}', true, 'Bus broke down')`);
    await expect(as(ANA, `select decide_late('${await log(w2)}', true, 'Bus broke down')`)).rejects.toThrow(HIDDEN);
    await as(ANA, `select correct_times('${await log(w1)}', '2026-12-07 08:20+08', '2026-12-07 18:00+08', 'Forgot')`);
    await expect(as(ANA, `select correct_times('${await log(w2)}', '2026-12-07 08:20+08', '2026-12-07 18:00+08', 'Forgot')`)).rejects.toThrow(HIDDEN);
    await as(ANA, `select adjust_timecard('${w1}', '2026-12-07', 1, 'Agreed')`);
    await expect(as(ANA, `select adjust_timecard('${w2}', '2026-12-07', 1, 'Agreed')`)).rejects.toThrow(HIDDEN);
    const review = async (id: string) => {
      const [day] = await rows<{ content: string }>(`select content from timecard_days('2026-12-07', '2026-12-07', '${id}')`);
      return as(ANA, `select review_timecard_days('${JSON.stringify({ [id]: { "2026-12-07": day.content } })}')`);
    };
    await review(w1);
    await expect(review(w2)).rejects.toThrow(HIDDEN);
    await as(ANA, `select close_timecards_early(array['${w1}']::uuid[], (date_trunc('month', sg_today()) + interval '9 days')::date, 'Leave', null)`);
    await expect(as(ANA, `select close_timecards_early(array['${w2}']::uuid[], (date_trunc('month', sg_today()) + interval '9 days')::date, 'Leave', null)`)).rejects.toThrow(HIDDEN);
    const [leave] = await server<{ id: string }>(`insert into leave_requests (worker_id, kind, from_date, to_date, photo_path)
      values ('${w2}', 'MC', current_date, current_date, '${w2}/a.jpg') returning id`);
    await expect(as(ANA, `select open_leave_photo('${leave.id}')`)).rejects.toThrow(HIDDEN);
    await expect(as(ANA, `select decide_leave('${leave.id}', true, null)`)).rejects.toThrow(HIDDEN);
    await as(BEN, `select decide_leave('${leave.id}', true, null)`);
  });
  it("adds a worker only to a company of theirs", async () => {
    const add = (code: string, permit: string, payout: string) =>
      as(ANA, `insert into workers (worker_code, full_name, pass_hash, named_employer, payout_company) values ('${code}', 'Test Person', 'x', ${permit}, ${payout})`);
    await add("N1", "'Alpha'", "'Alpha'");
    await add("N2", "'Gamma'", "'Alpha'");
    await add("N3", "'Alpha'", "null"); // paid by the same one
    await expect(add("N4", "'Beta'", "'Gamma'")).rejects.toThrow(/one of your companies/);
    await expect(add("N5", "null", "null")).rejects.toThrow(/one of your companies/);
    await expect(add("W002", "'Alpha'", "'Alpha'")).rejects.toMatchObject({ code: "23505" });
    await db.exec("delete from workers where worker_code like 'N%'");
  });
  it("does not take a worker from another admin, or give their own away", async () => {
    const change = (code: string, set: string) => as(ANA, `update workers set ${set} where worker_code = '${code}'`);
    await expect(change("W003", "payout_company = 'Alpha'")).rejects.toThrow(/Only a Super Admin can change/);
    await expect(change("W003", "named_employer = 'Gamma'")).rejects.toThrow(/Keep at least one/);
    await expect(change("W001", "named_employer = 'Beta', payout_company = 'Beta'")).rejects.toThrow(/Keep at least one/);
    await change("W001", "payout_company = 'Gamma'");
    await as(SUPER, "update workers set payout_company = 'Alpha' where worker_code = 'W001'");
  });
  it("only reads the shared lists", async () => {
    const statements = [
      "insert into sites (name) values ('New Yard')", "update packages set name = name", "update sub_packages set name = name", "delete from trades",
      "insert into permits (name) values ('New')", "update ppe_items set is_active = true", "update ppe_sub_items set is_active = true",
      "delete from public_holidays", "select set_meal_break('2026-12-10', 1, 6)",
      "select set_package_times((select id from packages limit 1), '2026-12-10', '08:00', '20:00', '20:00', '08:00')",
    ];
    for (const sql of statements) await expect(as(ANA, sql), sql).rejects.toThrow(/all companies/);
    await expect(as(ANA, "select merge_trades((select id from trades order by name limit 1), (select id from trades order by name desc limit 1))")).rejects.toThrow(/compan/);
    expect((await as(ANA, "select id from packages")).length).toBeGreaterThan(0);
    await as(OLD, "insert into sites (name) values ('New Yard')");
  });
});

describe("notices", () => {
  it("reaches only the workers of the admin who posts it", async () => {
    await as(ANA, "insert into notices (body) values ('From Alpha')");
    await as(SUPER, "insert into notices (body) values ('For all')");
    const audience = (uid: string, body: string) =>
      codes(uid, `select a.worker_code from notice_audience a join notices n on n.id = a.notice_id where n.body = '${body}'`);
    expect(await audience(SUPER, "From Alpha")).toEqual(["W001", "W003"]);
    expect(await audience(ANA, "For all")).toEqual(["W001", "W003"]);
    expect(await as(SUPER, "select body, companies from notices_report order by body")).toEqual([
      { body: "For all", companies: null }, { body: "From Alpha", companies: ["Alpha"] },
    ]);
  });
  it("shows an admin the notices for all, but lets them change only their own", async () => {
    const bodies = async (uid: string) => (await as<{ body: string }>(uid, "select body from notices_report order by body")).map((n) => n.body);
    expect(await bodies(ANA)).toEqual(["For all", "From Alpha"]);
    expect(await bodies(BEN)).toEqual(["For all"]);
    expect((await as(ANA, "update notices set ends_on = '2099-01-01' returning body"))).toEqual([{ body: "From Alpha" }]);
    expect((await as(BEN, "delete from notices returning body"))).toEqual([]);
  });
});

describe("a phone used by workers of two companies", () => {
  it("warns each admin about their own worker, without naming the other", async () => {
    const [w1, w2] = [await idOf("W001"), await idOf("W002")];
    await server(`insert into device_alerts (kind, worker_id, other_worker_id, device_id, label) values ('shared', '${w1}', '${w2}', gen_random_uuid(), 'Phone')`);
    const open = (uid: string) => as(uid, "select worker_code, other_worker_id, other_worker_code, other_worker_name from device_alerts_report where seen_at is null");
    expect(await open(ANA)).toEqual([{ worker_code: "W001", other_worker_id: null, other_worker_code: null, other_worker_name: null }]);
    expect(await open(BEN)).toEqual([{ worker_code: "W002", other_worker_id: null, other_worker_code: null, other_worker_name: null }]);
    expect(await open(SUPER)).toMatchObject([{ worker_code: "W001", other_worker_code: "W002" }]);
    // One admin's OK does not hide it from the other.
    await as(BEN, "update device_alerts set seen_at = now()");
    expect(await open(BEN)).toEqual([]);
    expect(await open(ANA)).toHaveLength(1);
    await as(SUPER, "update device_alerts set seen_at = now()");
    expect(await open(ANA)).toEqual([]);
  });
});
