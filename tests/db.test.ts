import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { compare } from "bcryptjs";
import { beforeAll, describe, expect, it } from "vitest";

const read = (file: string) => readFile(path.join(import.meta.dirname, file), "utf8");
const ADMIN = "00000000-0000-4000-8000-000000000001";
const OUTSIDER = "00000000-0000-4000-8000-000000000002";

let db: PGlite;
let ids: { worker: string; csa: string; csaArea: string; liftArea: string };

async function as<T>(role: string, uid: string, sql: string): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role ${role}; set local request.jwt.claim.sub = '${uid}'`);
    return (await tx.query<T>(sql)).rows;
  });
}
const clockIn = (at: string, sub = ids.csaArea) =>
  db.query<{ id: string }>(
    `insert into attendance_logs (worker_id, attendance_date, shift, package_id, sub_package_id,
       clock_in_at, clock_in_lat, clock_in_lng, status)
     values ($1, '2026-01-05', 'Day', $2, $3, ${at}, 1.3, 103.8, 'Clocked In') returning id`,
    [ids.worker, ids.csa, sub],
  );

beforeAll(async () => {
  db = new PGlite();
  await db.exec(await read("supabase-stub.sql"));
  const migrations = path.join(import.meta.dirname, "../supabase/migrations");
  for (const file of (await readdir(migrations)).sort()) await db.exec(await readFile(path.join(migrations, file), "utf8"));
  const seed = await read("../supabase/seed.sql");
  await db.exec(seed);
  await db.exec(seed); // must be repeatable
  await db.exec(`insert into auth.users (id) values ('${ADMIN}'), ('${OUTSIDER}');
    insert into profiles (all_companies, id, role) values (true, '${ADMIN}', 'site_admin');`);
  const { rows } = await db.query<typeof ids>(`select
    (select id from workers where worker_code = 'W001') as worker,
    (select id from packages where code = 'CSA') as csa,
    (select s.id from sub_packages s join packages p on p.id = package_id where p.code = 'CSA' and s.code = 'L2') as "csaArea",
    (select s.id from sub_packages s join packages p on p.id = package_id where p.code = 'LIFT' and s.code = 'L2') as "liftArea"`);
  ids = rows[0];
}, 30_000);

describe("seed", () => {
  it("loads each row once, with PINs that verify", async () => {
    const { rows } = await db.query<{ worker_code: string; pass_hash: string }>("select * from workers order by worker_code");
    expect(rows).toHaveLength(5);
    expect(await compare("1234", rows[0].pass_hash)).toBe(true);
    expect(await compare("5678", rows[1].pass_hash)).toBe(true);
    expect((await db.query("select 1 from sub_packages")).rows).toHaveLength(12);
  });
});

describe("row level security", () => {
  it("lets a profile holder read and write, and nobody else", async () => {
    expect(await as("authenticated", ADMIN, "select id, worker_code from workers")).toHaveLength(5);
    expect(await as("authenticated", OUTSIDER, "select id, worker_code from workers")).toHaveLength(0);
    expect(await as("authenticated", OUTSIDER, "select * from attendance_report")).toHaveLength(0);
    await expect(
      as("authenticated", OUTSIDER, "insert into packages (code, name) values ('X', 'X')"),
    ).rejects.toThrow(/row-level security/);
    await expect(as("anon", "", "select * from packages")).rejects.toThrow(/permission denied/);
  });
  it("never exposes PIN hashes, face descriptors or the login function", async () => {
    await expect(as("authenticated", ADMIN, "select pass_hash from workers")).rejects.toThrow(/permission denied/);
    await expect(as("authenticated", ADMIN, "select face_descriptor from workers")).rejects.toThrow(/permission denied/);
    await expect(as("authenticated", ADMIN, "select * from claim_login_attempt('W001')")).rejects.toThrow(/permission denied/);
  });
  it("stops anyone from granting themselves admin", async () => {
    await expect(
      as("authenticated", OUTSIDER, `insert into profiles (id, role) values ('${OUTSIDER}', 'admin')`),
    ).rejects.toThrow(/permission denied/);
  });
});

it("fills in the compared face on older records only when it is certain", async () => {
  const old = new PGlite();
  await old.exec(await read("supabase-stub.sql"));
  await old.exec(await read("../supabase/migrations/001_init.sql"));
  await old.exec(await read("../supabase/migrations/002_flag_missed_clock_outs.sql"));
  // Enrolled again at noon: the morning clock-in used a face we no longer know.
  await old.exec(`
    insert into workers (worker_code, full_name, pass_hash, trade, face_reference_url, enrolled_at) values
      ('W001', 'A', 'x', ' rigger ', 'now.jpg', '2026-01-05 12:00+08'), ('W002', 'B', 'x', 'Rigger', null, null),
      ('W003', 'C', 'x', '  ', null, null);
    insert into packages (code, name) values ('P', 'P');
    insert into sub_packages (package_id, code, name) select id, 'S', 'S' from packages;
    insert into attendance_logs (worker_id, attendance_date, shift, package_id, sub_package_id,
      clock_in_at, clock_in_lat, clock_in_lng, clock_out_at, status)
    select w.id, '2026-01-05', 'Day', s.package_id, s.id, '2026-01-05 08:00+08', 1.3, 103.8, '2026-01-05 18:00+08', 'Completed'
    from workers w, (select * from sub_packages limit 1) s where w.worker_code = 'W001'`);
  await old.exec(await read("../supabase/migrations/003_keep_compared_face.sql"));
  const { rows } = await old.query("select clock_in_reference_url, clock_out_reference_url from attendance_report");
  expect(rows).toEqual([{ clock_in_reference_url: null, clock_out_reference_url: "now.jpg" }]);

  // Typed trades become one list, whatever their spacing and capitals.
  await old.exec(await read("../supabase/migrations/004_trades.sql"));
  expect((await old.query("select name from trades")).rows).toEqual([{ name: "Rigger" }]);
  expect((await old.query("select trade from workers order by worker_code")).rows).toEqual([
    { trade: "Rigger" }, { trade: "Rigger" }, { trade: null },
  ]);
  expect((await old.query("select trade from attendance_report")).rows).toEqual([{ trade: "Rigger" }]);

  // PPE ticked on a worker becomes one record for each item, with no made-up issue date.
  await old.exec(await read("../supabase/migrations/005_worker_details.sql"));
  await old.exec(`insert into ppe_items (name) values ('Gloves'), ('Helmet');
    update workers set ppe_issued = '{Gloves,Helmet}' where worker_code = 'W001'`);
  await old.exec(await read("../supabase/migrations/006_ppe_records.sql"));
  expect((await old.query("select worker_code, item_name, issued_on, status from ppe_report order by item_name")).rows).toEqual([
    { worker_code: "W001", item_name: "Gloves", issued_on: null, status: "In use" },
    { worker_code: "W001", item_name: "Helmet", issued_on: null, status: "In use" },
  ]);

  // Designation fills an empty trade, permits become a list, and photos are kept.
  await old.exec(`update workers set permit_list = 'Hot Work, lifting; hot work' where worker_code = 'W001';
    update workers set designation = 'rigger', permit_list = 'Lifting' where worker_code = 'W003';
    update workers set designation = 'Crane Operator' where worker_code = 'W002';
    update ppe_issues set photo_url = 'proof.jpg' where ppe_item_id = (select id from ppe_items where name = 'Gloves')`);
  await old.exec(await read("../supabase/migrations/007_multiple_permits_photos_packages.sql"));
  expect((await old.query("select trade, permits from workers order by worker_code")).rows).toEqual([
    { trade: "Rigger", permits: ["Hot Work", "Lifting"] },
    { trade: "Rigger", permits: [] },
    { trade: "Rigger", permits: ["Lifting"] },
  ]);
  expect((await old.query("select photos from ppe_report order by item_name")).rows).toEqual([{ photos: ["proof.jpg"] }, { photos: [] }]);
}, 30_000);

describe("trades", () => {
  const trade = (sql: string) => as<{ trade: string }>("authenticated", ADMIN, sql);
  it("keeps the trade a record was made with, and follows a rename", async () => {
    await db.exec("update attendance_logs set clock_out_at = now() where clock_out_at is null");
    const { rows } = await clockIn("now()");
    await db.query("update attendance_logs set trade = 'Scaffolder', clock_out_at = now() where id = $1", [rows[0].id]);
    const recorded = () => trade(`select trade from attendance_report where id = '${rows[0].id}'`);

    await trade(`update workers set trade = 'Welder' where id = '${ids.worker}'`);
    expect(await recorded()).toEqual([{ trade: "Scaffolder" }]);
    await trade("update trades set name = 'Scaffold Erector' where name = 'Scaffolder'");
    expect(await recorded()).toEqual([{ trade: "Scaffold Erector" }]);
    await expect(trade("delete from trades where name = 'Scaffold Erector'")).rejects.toThrow(/foreign key/);
  });
  it("refuses duplicates, unknown trades and outsiders", async () => {
    await expect(trade("insert into trades (name) values ('welder')")).rejects.toThrow(/duplicate/);
    await expect(trade(`update workers set trade = 'Astronaut' where id = '${ids.worker}'`)).rejects.toThrow(/foreign key/);
    await expect(as("authenticated", OUTSIDER, "insert into trades (name) values ('X')")).rejects.toThrow(/row-level security/);
    await expect(as("anon", "", "select * from trades")).rejects.toThrow(/permission denied/);
  });
});

describe("worker details", () => {
  const admin = <T,>(sql: string) => as<T>("authenticated", ADMIN, sql);
  const lists = () => admin(`select sites from workers where id = '${ids.worker}'`);
  it("gives a worker several sites, and follows a rename", async () => {
    await admin("insert into sites (name) values ('East Wing'), ('West Wing')");
    await admin(`update workers set sites = '{East Wing,West Wing}' where id = '${ids.worker}'`);
    await admin("update sites set name = 'Annex' where name = 'West Wing'");
    expect(await lists()).toEqual([{ sites: ["East Wing", "Annex"] }]);
  });
  it("refuses items that are not in the list, and deleting one in use", async () => {
    await expect(admin(`update workers set sites = '{Moon}' where id = '${ids.worker}'`)).rejects.toThrow(/not in the list/);
    await expect(admin("delete from sites where name = 'East Wing'")).rejects.toThrow(/in use/);
    await expect(admin(`update workers set permits = '{Flying}' where id = '${ids.worker}'`)).rejects.toThrow(/not in the list/);
  });
  it("assigns permits and packages, and follows a changed package code", async () => {
    await admin("insert into permits (name) values ('Diving')");
    await admin("insert into packages (code, name) values ('TMP', 'Temporary')");
    await admin(`update workers set permits = '{Diving}', packages = '{TMP,CSA}' where id = '${ids.worker}'`);
    await admin("update packages set code = 'TMP2' where code = 'TMP'");
    expect(await admin(`select permits, packages from workers where id = '${ids.worker}'`)).toEqual([
      { permits: ["Diving"], packages: ["TMP2", "CSA"] },
    ]);
    await expect(admin("delete from packages where code = 'TMP2'")).rejects.toThrow(/in use/);
    await expect(admin("delete from permits where name = 'Diving'")).rejects.toThrow(/in use/);
    await expect(as("anon", "", "select * from permits")).rejects.toThrow(/permission denied/);
  });
  it("keeps each FIN to one worker, and the details to admins", async () => {
    await admin("update workers set fin = 'G0000001X', passport_no = 'P1', date_of_birth = '1990-03-15' where worker_code = 'W001'");
    await expect(admin("update workers set fin = 'G0000001X' where worker_code = 'W002'")).rejects.toThrow(/workers_fin_key/);
    expect(await as("authenticated", OUTSIDER, "select fin, passport_no from workers")).toEqual([]);
    await expect(as("authenticated", OUTSIDER, "insert into sites (name) values ('X')")).rejects.toThrow(/row-level security/);
    await expect(as("anon", "", "select fin from workers")).rejects.toThrow(/permission denied/);
    await expect(as("anon", "", "select * from ppe_items")).rejects.toThrow(/permission denied/);
  });
});

describe("PPE records", () => {
  const admin = <T,>(sql: string) => as<T>("authenticated", ADMIN, sql);
  const issue = (item: string, sub: string | null) =>
    admin<{ id: string }>(`insert into ppe_issues (worker_id, ppe_item_id, ppe_sub_item_id, issued_on)
      values ('${ids.worker}', (select id from ppe_items where name = '${item}'),
        ${sub ? `(select id from ppe_sub_items where name = '${sub}')` : "null"}, '2026-03-05') returning id`);
  it("issues an item with its sub-category, and keeps types in use", async () => {
    await admin("insert into ppe_items (name) values ('Boots'), ('Mask')");
    await admin("insert into ppe_sub_items (ppe_item_id, name) select id, 'Wide fit' from ppe_items where name = 'Boots'");
    await issue("Boots", "Wide fit");
    expect(await admin("select item_name, sub_item_name, status from ppe_report where item_name = 'Boots'")).toEqual([
      { item_name: "Boots", sub_item_name: "Wide fit", status: "In use" },
    ]);
    await expect(issue("Mask", "Wide fit")).rejects.toThrow(/foreign key/);
    await expect(admin("delete from ppe_sub_items where name = 'Wide fit'")).rejects.toThrow(/foreign key/);
    await expect(admin("delete from ppe_items where name = 'Boots'")).rejects.toThrow(/foreign key/);
    await expect(
      admin("insert into ppe_sub_items (ppe_item_id, name) select id, 'wide fit' from ppe_items where name = 'Boots'"),
    ).rejects.toThrow(/duplicate/);
  });
  it("marks what a worker added, and an admin's own issues not", async () => {
    await db.query(`insert into ppe_issues (worker_id, ppe_item_id, photos, added_by_worker)
      select $1, id, '{a.jpg}', true from ppe_items where name = 'Mask'`, [ids.worker]);
    expect(await admin("select item_name, added_by_worker from ppe_report where item_name in ('Boots', 'Mask') order by 1")).toEqual([
      { item_name: "Boots", added_by_worker: false },
      { item_name: "Mask", added_by_worker: true },
    ]);
  });
  it("shows records, types and photos to admins only", async () => {
    await db.exec("insert into storage.objects (bucket_id, name) values ('ppe-photos', 'a.jpg')");
    expect(await admin("select name from storage.objects where bucket_id = 'ppe-photos'")).toHaveLength(1);
    expect(await as("authenticated", OUTSIDER, "select * from storage.objects")).toHaveLength(0);
    expect(await as("authenticated", OUTSIDER, "select * from ppe_report")).toHaveLength(0);
    for (const table of ["ppe_issues", "ppe_sub_items", "ppe_report"]) {
      await expect(as("anon", "", `select * from ${table}`)).rejects.toThrow(/permission denied/);
    }
  });
});

describe("sign-in attempts", () => {
  it("locks after five and hides the hash while locked", async () => {
    const claim = () =>
      as<{ is_locked: boolean; pass_hash: string | null }>("service_role", "", "select * from claim_login_attempt('W005')");
    for (let i = 0; i < 5; i++) expect((await claim())[0].is_locked).toBe(false);
    expect((await claim())[0]).toMatchObject({ is_locked: true, pass_hash: null });
  });
});

describe("attendance records", () => {
  it("allows one open shift, totals hours, and flags a missed clock-out without waiting for that worker", async () => {
    const first = await clockIn("now() - interval '9 hours 30 minutes'");
    await expect(clockIn("now()")).rejects.toThrow(/one_open_shift/);
    const done = await db.query<{ total_hours: string }>(
      "update attendance_logs set clock_out_at = clock_in_at + interval '9 hours 30 minutes', status = 'Completed' where id = $1 returning total_hours",
      [first.rows[0].id],
    );
    expect(Number(done.rows[0].total_hours)).toBe(9.5);

    const stale = await clockIn("now() - interval '20 hours'");
    await as("service_role", "", "select flag_missed_clock_outs(16)");
    const { rows } = await db.query("select status, flag_reason, missed_clock_out from attendance_logs where id = $1", [stale.rows[0].id]);
    expect(rows[0]).toEqual({ status: "Flagged", flag_reason: "Missed Clock Out", missed_clock_out: true });

    const next = await clockIn("now()");
    await as("service_role", "", "select flag_missed_clock_outs(16)");
    const fresh = await db.query("select status from attendance_logs where id = $1", [next.rows[0].id]);
    expect(fresh.rows[0]).toEqual({ status: "Clocked In" });
  });
  it("keeps the face each clocking was compared with after the worker enrols again", async () => {
    await db.exec("update attendance_logs set clock_out_at = now() where clock_out_at is null");
    const enrol = (photo: string | null) =>
      as("authenticated", ADMIN, `update workers set face_reference_url = ${photo && `'${photo}'`} where id = '${ids.worker}'`);
    await enrol("old.jpg");
    const { rows } = await clockIn("now()");
    await db.query("update attendance_logs set clock_in_reference_url = 'old.jpg' where id = $1", [rows[0].id]);
    await enrol(null);
    await enrol("new.jpg");
    await db.query("update attendance_logs set clock_out_at = now(), clock_out_reference_url = 'new.jpg' where id = $1", [rows[0].id]);

    const report = await as("authenticated", ADMIN,
      `select clock_in_reference_url, clock_out_reference_url from attendance_report where id = '${rows[0].id}'`);
    expect(report).toEqual([{ clock_in_reference_url: "old.jpg", clock_out_reference_url: "new.jpg" }]);
    await expect(
      as("authenticated", ADMIN, "update attendance_logs set clock_in_reference_url = 'other.jpg'"),
    ).rejects.toThrow(/permission denied/);
    expect(await as("authenticated", OUTSIDER, "select * from attendance_report")).toHaveLength(0);
  });
  it("lists each clocking outside the site once, until an admin marks it seen", async () => {
    await db.exec("update attendance_logs set clock_out_at = now() where clock_out_at is null");
    const admin = <T,>(sql: string) => as<T>("authenticated", ADMIN, sql);
    const alerts = () => admin("select side, distance_m, package_name from location_alerts where seen_at is null order by side");
    const { rows } = await clockIn("now() - interval '1 hour'");
    expect(await alerts()).toEqual([]);
    await db.query("update attendance_logs set clock_in_within_fence = false, clock_in_distance_m = 900 where id = $1", [rows[0].id]);
    expect(await alerts()).toMatchObject([{ side: "in", distance_m: 900 }]);
    await admin(`update attendance_logs set clock_in_location_seen_at = now() where id = '${rows[0].id}'`);
    expect(await alerts()).toEqual([]);

    await db.query(`update attendance_logs set clock_out_at = now(), clock_out_lat = 1.4, clock_out_lng = 103.8,
      clock_out_within_fence = false, clock_out_distance_m = 1200 where id = $1`, [rows[0].id]);
    expect(await alerts()).toMatchObject([{ side: "out", distance_m: 1200 }]);
    expect(await admin("select * from location_alerts")).toHaveLength(2); // seen ones stay on record
    expect(await as("authenticated", OUTSIDER, "select * from location_alerts")).toHaveLength(0);
    await expect(as("anon", "", "select * from location_alerts")).rejects.toThrow(/permission denied/);
    await as("authenticated", OUTSIDER, "update attendance_logs set clock_out_location_seen_at = now()");
    expect(await alerts()).toHaveLength(1);
    await expect(admin("update attendance_logs set clock_in_within_fence = true")).rejects.toThrow(/permission denied/);
  });
  it("rejects a sub-package from another package and protects used packages", async () => {
    await db.exec("update attendance_logs set clock_out_at = now() where clock_out_at is null");
    await expect(clockIn("now()", ids.liftArea)).rejects.toThrow(/foreign key/);
    await expect(as("authenticated", ADMIN, "delete from packages where code = 'CSA'")).rejects.toThrow(/foreign key|in use/);
    await as("authenticated", ADMIN, "delete from packages where code = 'LIFT'");
  });
});

describe("sites, packages and sub-packages", () => {
  const admin = <T,>(sql: string) => as<T>("authenticated", ADMIN, sql);
  const held = () => admin(`select packages, sub_packages from workers where id = '${ids.worker}'`);
  it("puts a package on one site, follows a rename and keeps a site in use", async () => {
    await admin("insert into sites (name) values ('Dock')");
    await admin("update packages set site = 'Dock' where code = 'CSA'");
    await admin("update sites set name = 'Dock 2' where name = 'Dock'");
    expect(await admin("select site from packages where code = 'CSA'")).toEqual([{ site: "Dock 2" }]);
    await expect(admin("delete from sites where name = 'Dock 2'")).rejects.toThrow(/foreign key/);
    await expect(admin("update packages set site = 'Moon' where code = 'CSA'")).rejects.toThrow(/foreign key/);
  });
  it("assigns sub-packages, dropping those whose package the worker leaves", async () => {
    await admin(`update workers set packages = '{CSA}', sub_packages = '{${ids.csaArea}}' where id = '${ids.worker}'`);
    expect(await held()).toEqual([{ packages: ["CSA"], sub_packages: [ids.csaArea] }]);
    await expect(admin(`delete from sub_packages where id = '${ids.csaArea}'`)).rejects.toThrow(/in use|foreign key/);
    await expect(admin(`update workers set sub_packages = '{${OUTSIDER}}' where id = '${ids.worker}'`)).rejects.toThrow(/not in the list/);
    await admin(`update workers set packages = '{SCAFF}' where id = '${ids.worker}'`);
    expect(await held()).toEqual([{ packages: ["SCAFF"], sub_packages: [] }]);
  });
});

describe("devices", () => {
  const PHONE = "10000000-0000-4000-8000-000000000001";
  const OTHER = "10000000-0000-4000-8000-000000000002";
  const service = <T,>(sql: string) => as<T>("service_role", "", sql);
  const worker = (code: string) => `(select id from workers where worker_code = '${code}')`;
  const use = (code: string, device: string) => service(`select record_device(${worker(code)}, '${device}', 'Phone, Chrome')`);
  const alerts = () =>
    as<{ kind: string; worker_code: string; other_worker_code: string | null }>("authenticated", ADMIN,
      "select kind, worker_code, other_worker_code from device_alerts_report where seen_at is null order by at, kind");
  const markSeen = () => as("authenticated", ADMIN, "update device_alerts set seen_at = now()");

  it("trusts the first phone, then reports a new one once", async () => {
    await use("W002", PHONE);
    await use("W002", PHONE);
    expect(await alerts()).toEqual([]);
    await use("W002", OTHER);
    await use("W002", OTHER);
    expect(await alerts()).toEqual([{ kind: "new", worker_code: "W002", other_worker_code: null }]);
    await markSeen();
    await use("W002", OTHER);
    expect(await alerts()).toEqual([]);
  });
  it("reports one phone used by two workers, once a day for the pair", async () => {
    await use("W003", PHONE);
    await use("W002", PHONE);
    await use("W003", PHONE);
    expect(await alerts()).toEqual([{ kind: "shared", worker_code: "W003", other_worker_code: "W002" }]);
    await markSeen();
    await use("W003", PHONE);
    expect(await alerts()).toEqual([]);
    // The same thing on another day is a new alert.
    await db.exec("update device_alerts set at = at - interval '2 days'");
    await use("W003", PHONE);
    expect(await alerts()).toHaveLength(1);
    await markSeen();
  });
  it("lets a phone change hands after 30 days", async () => {
    await db.exec(`update worker_devices set last_seen_at = now() - interval '31 days' where device_id = '${OTHER}'`);
    await use("W004", OTHER);
    expect(await alerts()).toEqual([]);
  });
  it("marks a clocking from a phone the worker had not clocked with before", async () => {
    await db.exec("update attendance_logs set clock_out_at = now() where clock_out_at is null");
    const { rows } = await clockIn("now()");
    const clock = (side: string, device: string) =>
      service<{ is_new: boolean }>(`insert into clock_devices (log_id, side, device_id, device_type, browser)
        values ('${rows[0].id}', '${side}', '${device}', 'iPhone', 'Safari') returning is_new`);
    expect(await clock("in", PHONE)).toEqual([{ is_new: false }]);
    expect(await clock("out", OTHER)).toEqual([{ is_new: true }]);
  });
  it("deletes details after 12 months and keeps the attendance record", async () => {
    await db.exec("update attendance_logs set clock_out_at = now() where clock_out_at is null");
    const { rows } = await clockIn("now()");
    await service(`insert into clock_devices (log_id, side, device_id, device_type, browser)
      values ('${rows[0].id}', 'in', '${PHONE}', 'iPhone', 'Safari')`);
    const report = () => as<{ d: { device_type: string } | null }>("authenticated", ADMIN,
      `select clock_in_device as d from attendance_report where id = '${rows[0].id}'`);
    expect((await report())[0].d).toMatchObject({ device_type: "iPhone" });
    await db.exec("update clock_devices set created_at = now() - interval '13 months'");
    await db.exec("update worker_devices set last_seen_at = now() - interval '13 months' where worker_id = " + worker("W004"));
    await use("W002", PHONE);
    expect(await report()).toEqual([{ d: null }]);
    expect(await db.query(`select 1 from worker_devices where worker_id = ${worker("W004")}`)).toMatchObject({ rows: [] });
  });
  it("is for admins to read, and only the seen mark to change", async () => {
    for (const table of ["worker_devices", "clock_devices", "device_alerts", "device_alerts_report"]) {
      await expect(as("anon", "", `select * from ${table}`)).rejects.toThrow(/permission denied/);
      expect(await as("authenticated", OUTSIDER, `select * from ${table}`)).toEqual([]);
    }
    await expect(as("authenticated", ADMIN, "delete from device_alerts")).rejects.toThrow(/permission denied/);
    await expect(as("authenticated", ADMIN, "update device_alerts set kind = 'new'")).rejects.toThrow(/permission denied/);
    await expect(as("authenticated", ADMIN, `select record_device(${worker("W002")}, '${PHONE}', 'x')`)).rejects.toThrow(/permission denied/);
  });
});
