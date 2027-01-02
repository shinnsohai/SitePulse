import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, expect, it } from "vitest";

const SUPER = "00000000-0000-4000-8000-000000000001";
/** Looks after Alpha only. W001 is theirs, W002 is not. */
const ANA = "00000000-0000-4000-8000-000000000002";
let db: PGlite;
const ids: Record<string, string> = {};
const as = <T>(uid: string, sql: string): Promise<T[]> =>
  db.transaction(async (tx) => {
    await tx.exec(`set local role authenticated; set local request.jwt.claim.sub = '${uid}'`);
    return (await tx.query<T>(sql)).rows;
  });
const one = async <T>(sql: string) => (await db.query<T>(sql)).rows[0];
const read = (file: string) => readFile(path.join(import.meta.dirname, file), "utf8");
/** A Singapore time on a day in the past. */
const at = (time: string, day = "2026-12-09") => `'${day} ${time}+08'`;

type Place = { day?: string; shift?: string; pkg?: string; sub?: string };
const save = (uid: string, o: Place & { log?: string; worker?: string; from: string; to: string | null; reason?: string; seen?: [string, string | null] }) =>
  as<{ id: string }>(uid, `select save_attendance(${o.log ? `'${o.log}'` : "null"}, '${ids[o.worker ?? "W001"]}', '${o.day ?? "2026-12-09"}', '${o.shift ?? "Day"}', '${ids[o.pkg ?? "P1"]}', '${ids[o.sub ?? "S1"]}',
    ${o.from}, ${o.to ?? "null"}, '${o.reason ?? "Phone was flat"}', ${o.seen?.[0] ?? "null"}, ${o.seen?.[1] ?? "null"}) id`).then((r) => r[0].id);
/** As the phone of a worker would: no admin is signed in. */
const clocked = async (from: string, to: string | null, extra = "") =>
  (await one<{ id: string }>(`insert into attendance_logs (worker_id, attendance_date, shift, package_id, sub_package_id, clock_in_at, clock_out_at, clock_in_lat, clock_in_lng, clock_in_accuracy_m,
      clock_in_within_fence, clock_in_distance_m, clock_in_photo_url, status, flag_reason, missed_clock_out)
    values ('${ids.W001}', '2026-12-09', 'Day', '${ids.P1}', '${ids.S1}', ${from}, ${to ?? "null"}, 1.30, 103.80, 10, false, 5000, 'x/in.jpg', 'Flagged', 'Clock In: Outside Geofence, Low Face Match${extra}', ${Boolean(extra)}) returning id`)).id;
const changes = async () => (await db.query<{ kind: string; asked: boolean; admin_name: string; reason: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null }>(
  "select kind, asked, admin_name, reason, before, after from attendance_changes order by at")).rows;
const lastLog = () => one<{ action: string; items: { reason: string; changes: { field: string }[] }[] }>("select action, items from admin_logs order by id desc limit 1");

beforeAll(async () => {
  db = new PGlite();
  await db.exec(await read("supabase-stub.sql"));
  for (const file of (await readdir(path.join(import.meta.dirname, "../supabase/migrations"))).sort()) await db.exec(await read(`../supabase/migrations/${file}`));
  await db.exec(await read("../supabase/seed.sql"));
  await db.exec(`
    insert into auth.users (id, email) values ('${SUPER}', 's@example.test'), ('${ANA}', 'a@example.test');
    insert into profiles (id, full_name, role, all_companies) values ('${SUPER}', 'Sam Super', 'super_admin', true), ('${ANA}', 'Ana Alpha', 'admin', false);
    insert into companies (name) values ('Alpha'), ('Beta') on conflict do nothing;
    insert into admin_companies select '${ANA}', id from companies where name = 'Alpha';
    update workers set named_employer = 'Alpha', payout_company = 'Alpha' where worker_code = 'W001';
    update workers set named_employer = 'Beta', payout_company = 'Beta' where worker_code <> 'W001';
    insert into packages (code, name, site_lat, site_lng, geofence_radius_m) values ('T1', 'P1', 1.35, 103.80, 200), ('T2', 'P2', 1.30, 103.80, 200);
    insert into sub_packages (package_id, code, name) select id, 'A', replace(name, 'P', 'S') from packages where code in ('T1', 'T2');`);
  for (const t of ["select worker_code k, id from workers", "select name k, id from packages where code in ('T1', 'T2')", "select name k, id from sub_packages where name in ('S1', 'S2')"]) {
    for (const { k, id } of (await db.query<{ k: string; id: string }>(t)).rows) ids[k] = id;
  }
}, 60_000);
beforeEach(() => db.exec("delete from timecard_approvals; delete from attendance_changes; delete from attendance_corrections; delete from attendance_logs"));

it("adds a record, and keeps who did it and why", async () => {
  await save(ANA, { from: at("08:00"), to: at("17:00") });
  expect(await one("select status, total_hours, corrected_at is not null as corrected, clock_in_lat from attendance_logs")).toEqual({ status: "Completed", total_hours: "9.00", corrected: true, clock_in_lat: null });
  expect(await changes()).toEqual([expect.objectContaining({ kind: "Added", asked: false, admin_name: "Ana Alpha", reason: "Phone was flat", before: null, after: expect.objectContaining({ package: "P1", sub_package: "S1", hours: 9 }) })]);
  expect(await one("select last_change ->> 'kind' k, last_change ->> 'admin_name' a from attendance_report")).toEqual({ k: "Added", a: "Ana Alpha" });
  expect(await lastLog()).toMatchObject({ action: "attendance.added", items: [{ reason: "Phone was flat" }] });
});

it("refuses what cannot be right", async () => {
  await save(ANA, { from: at("08:00"), to: at("17:00") });
  await expect(save(ANA, { from: at("16:00"), to: at("18:00") })).rejects.toThrow("overlap");
  await expect(save(ANA, { from: at("18:00"), to: at("17:30") })).rejects.toThrow("must be after");
  await expect(save(ANA, { from: at("18:00"), to: null })).rejects.toThrow("more than 16 hours ago");
  await expect(save(ANA, { from: at("18:00"), to: at("19:00"), reason: " " })).rejects.toThrow("Say why");
  await expect(save(ANA, { from: at("18:00"), to: at("19:00"), sub: "S2" })).rejects.toThrow("switched off or not in the list");
  await expect(save(ANA, { from: at("18:00"), to: at("19:00"), day: "2026-12-10" })).rejects.toThrow("not on this day");
  await expect(save(ANA, { worker: "W002", from: at("08:00"), to: at("17:00") })).rejects.toThrow("not in your list");
  await expect(save("00000000-0000-4000-8000-00000000000f", { from: at("18:00"), to: at("19:00") })).rejects.toThrow("Only an admin");
  expect(await changes()).toHaveLength(1);
});

it("clocks in someone whose phone failed, and clocks them out", async () => {
  await db.exec("create temp table t as select date_trunc('minute', now() - interval '2 hours') as i");
  const { i, d } = await one<{ i: string; d: string }>("select i::text, ((i at time zone 'Asia/Singapore')::date)::text d from t");
  const log = await save(SUPER, { day: d, from: `'${i}'`, to: null });
  expect(await one("select status, clock_out_at from attendance_logs")).toEqual({ status: "Clocked In", clock_out_at: null });
  await expect(save(SUPER, { day: d, from: `'${i}'::timestamptz + interval '1 hour'`, to: null })).rejects.toThrow("overlap");
  await save(SUPER, { log, day: d, from: `'${i}'`, to: `'${i}'::timestamptz + interval '1 hour'`, seen: [`'${i}'`, null] });
  expect(await one("select status, total_hours from attendance_logs")).toEqual({ status: "Completed", total_hours: "1.00" });
  // The worker clocked out while the admin had the window open.
  await expect(save(SUPER, { log, day: d, from: `'${i}'`, to: `'${i}'::timestamptz + interval '90 minutes'`, seen: [`'${i}'`, null] })).rejects.toThrow("has changed since you opened it");
});

it("moves a record to the right package, and measures the location again", async () => {
  const log = await clocked(at("08:00"), null, "; Missed Clock Out");
  const seen: [string, null] = [at("08:00"), null];
  // Without a finish it is still a missed clock-out.
  await save(ANA, { log, pkg: "P2", sub: "S2", from: at("08:00"), to: null, seen });
  expect(await one("select clock_in_within_fence w, clock_in_distance_m::float d, status, flag_reason f, missed_clock_out m from attendance_logs"))
    .toEqual({ w: true, d: 0, status: "Flagged", f: "Clock In: Low Face Match; Missed Clock Out", m: true });
  await save(ANA, { log, from: at("08:00"), to: at("17:00"), seen });
  expect(await one("select clock_in_within_fence w, round(clock_in_distance_m::numeric) d, flag_reason f, missed_clock_out m from attendance_logs"))
    .toEqual({ w: false, d: "5560", f: "Clock In: Low Face Match; Clock In: Outside Geofence", m: false });
  await expect(save(ANA, { log, from: at("08:00"), to: at("17:00"), seen: [at("08:00"), at("17:00")] })).rejects.toThrow("Nothing was changed");
  await expect(save(ANA, { log, from: at("08:00"), to: null, seen: [at("08:00"), at("17:00")] })).rejects.toThrow("Enter the finish");
});

it("moves a record to another day, and shows it under both", async () => {
  const log = await clocked(at("08:00"), at("17:00"));
  await save(ANA, { log, day: "2026-12-10", from: at("08:00", "2026-12-10"), to: at("17:00", "2026-12-10"), seen: [at("08:00"), at("17:00")] });
  expect(await one("select day::text, old_day::text from attendance_changes")).toEqual({ day: "2026-12-10", old_day: "2026-12-09" });
});

it("hides a deleted record everywhere, and brings it back as it was", async () => {
  const log = await clocked(at("08:00"), at("17:00"));
  await db.exec(`insert into clock_devices (log_id, side, device_id, device_type, browser) values ('${log}', 'in', gen_random_uuid(), 'Phone', 'Chrome'); update clock_devices set is_new = true`);
  await expect(as(ANA, `select delete_attendance('${log}', 'Clocked twice', ${at("08:30")}, ${at("17:00")})`)).rejects.toThrow("has changed since");
  await as(ANA, `select delete_attendance('${log}', 'Clocked twice', ${at("08:00")}, ${at("17:00")})`);
  expect(await one("select count(*)::int n from attendance_report")).toEqual({ n: 0 });
  expect(await lastLog()).toMatchObject({ action: "attendance.deleted", items: [{ reason: "Clocked twice" }] });
  const [change] = await as<{ id: string; photo_in: string }>(ANA, "select id, photo_in from attendance_changes_report where kind = 'Deleted'");
  expect(change.photo_in).toBe("x/in.jpg");

  const other = await save(ANA, { from: at("12:00"), to: at("13:00") });
  await expect(as(ANA, `select bring_back_attendance('${change.id}', 'My mistake')`)).rejects.toThrow("overlap");
  await as(ANA, `select delete_attendance('${other}', 'Test', ${at("12:00")}, ${at("13:00")})`);
  await as(ANA, `select bring_back_attendance('${change.id}', 'My mistake')`);
  expect(await one("select id, total_hours, clock_in_photo_url, clock_in_device ->> 'is_new' as new_phone from attendance_report")).toEqual({ id: log, total_hours: "9.00", clock_in_photo_url: "x/in.jpg", new_phone: "true" });
  expect((await changes()).map((c) => c.kind)).toEqual(["Deleted", "Added", "Deleted", "Brought back"]);
  await expect(as(ANA, `select bring_back_attendance('${change.id}', 'Again')`)).rejects.toThrow("back already");
});

it("keeps an approved month closed", async () => {
  const log = await clocked(at("08:00"), at("17:00"));
  await db.exec(`with s as (insert into signatures (admin_id, file) values ('${SUPER}', 'b.png') returning id)
    insert into timecard_approvals (worker_id, month, card, admin_name, signature_id) select '${ids.W001}', '2026-12-01', '{}', 'Sam', id from s`);
  await expect(save(ANA, { from: at("18:00"), to: at("19:00") })).rejects.toThrow("is approved");
  await expect(save(ANA, { log, sub: "S2", pkg: "P2", from: at("08:00"), to: at("17:00"), seen: [at("08:00"), at("17:00")] })).rejects.toThrow("is approved");
  await expect(as(ANA, `select delete_attendance('${log}', 'x', ${at("08:00")}, ${at("17:00")})`)).rejects.toThrow("is approved");
});

it("also keeps what workers asked for and corrected times, but not a worker's own clocking", async () => {
  const log = await clocked(at("08:00"), at("17:00"));
  expect(await changes()).toEqual([]);
  await as(ANA, `select correct_times('${log}', ${at("08:00")}, ${at("18:00")}, 'Seen on camera')`);
  const ask = await one<{ id: string }>(`insert into attendance_corrections (worker_id, log_id, attendance_date, shift, package_id, sub_package_id, asked_in_at, asked_out_at, reason, by_admin)
    values ('${ids.W001}', '${log}', '2026-12-09', 'Day', '${ids.P1}', '${ids.S1}', ${at("08:00")}, ${at("19:00")}, 'I stayed longer', true) returning id`);
  await db.exec("update attendance_corrections set by_admin = false where status = 'Pending'");
  await expect(as(ANA, `select delete_attendance('${log}', 'x', ${at("08:00")}, ${at("18:00")})`)).rejects.toThrow("Decide that request first");
  await as(ANA, `select decide_correction('${ask.id}', true)`);
  expect((await changes()).map((c) => [c.kind, c.asked, c.reason, c.after?.hours])).toEqual([["Changed", false, "Seen on camera", 10], ["Changed", true, "I stayed longer", 11]]);
});

it("lets admins read only their own workers' changes, and nobody change them", async () => {
  await save(SUPER, { worker: "W002", from: at("08:00"), to: at("17:00") });
  expect(await as(ANA, "select id from attendance_changes_report")).toEqual([]);
  expect(await as(SUPER, "select id from attendance_changes_report")).toHaveLength(1);
  await expect(as(SUPER, "delete from attendance_changes")).rejects.toThrow("permission denied");
  await expect(as(SUPER, "update attendance_changes set reason = 'x'")).rejects.toThrow("permission denied");
  await expect(as(SUPER, "select clocked(l) from attendance_logs l")).rejects.toThrow("permission denied");
  // A worker who is deleted takes it along.
  await as(SUPER, `select delete_worker('${ids.W002}', 'W002')`);
  expect(await changes()).toEqual([]);
});
