import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

const SUPER = "00000000-0000-4000-8000-000000000001";
const ADMIN = "00000000-0000-4000-8000-000000000002";
type Item = { act?: string; code?: string; who?: string; about?: string; days?: string[]; until?: string; month?: string; reason?: string; changes?: { field: string; from?: unknown; to?: unknown; hidden?: true }[] };
type Entry = { admin_name: string; automatic: boolean; action: string; items: Item[]; people: string; times: number };
let db: PGlite;

const read = (file: string) => readFile(path.join(import.meta.dirname, file), "utf8");
async function as<T>(uid: string, sql: string, group?: string): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role authenticated; set local request.jwt.claim.sub = '${uid}'`);
    if (group) await tx.query("select set_config('request.headers', $1, true)", [JSON.stringify({ "x-log-group": group })]);
    return (await tx.query<T>(sql)).rows;
  });
}
async function server<T>(sql: string): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.exec("set local role service_role");
    return (await tx.query<T>(sql)).rows;
  });
}
const logs = () => as<Entry>(SUPER, "select admin_name, automatic, action, items, people, times from admin_logs order by id");
const only = async () => {
  const all = await logs();
  expect(all).toHaveLength(1);
  return all[0];
};
const clockIn = (code: string, day: string, more = "") =>
  db.exec(`insert into attendance_logs (worker_id, attendance_date, shift, package_id, sub_package_id, clock_in_at, clock_in_lat, clock_in_lng, clock_in_distance_m, clock_in_within_fence, status)
    select w.id, '${day}', 'Day', s.package_id, s.id, '${day} 08:20+08', 1.3, 103.8, 5, false, 'Clocked In' from workers w, (select * from sub_packages order by id limit 1) s where w.worker_code = '${code}'; ${more}`);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(await read("supabase-stub.sql"));
  for (const file of (await readdir(path.join(import.meta.dirname, "../supabase/migrations"))).sort()) await db.exec(await read(`../supabase/migrations/${file}`));
  await db.exec(await read("../supabase/seed.sql"));
  await db.exec(`insert into auth.users (id, email) values ('${SUPER}', 'ana@example.com'), ('${ADMIN}', 'ben@example.com');
    insert into profiles (all_companies, id, role, full_name) values (true, '${SUPER}', 'super_admin', 'Ana Admin'), (true, '${ADMIN}', 'admin', 'Ben Admin')`);
}, 60_000);
beforeEach(() => db.exec("truncate admin_logs"));

describe("what is written down", () => {
  it("says who changed what, from what to what", async () => {
    await db.exec("insert into trades (name) values ('Rigger'), ('Welder') on conflict do nothing; update workers set trade = 'Rigger' where worker_code = 'W001'");
    await as(ADMIN, "update workers set trade = 'Welder' where worker_code = 'W001'");
    const entry = await only();
    expect(entry).toMatchObject({ admin_name: "Ben Admin", automatic: false, action: "worker.edited" });
    expect(entry.items[0]).toMatchObject({ code: "W001", changes: [{ field: "trade", from: "Rigger", to: "Welder" }] });
    expect(entry.people).toContain("W001");
  });
  it("keeps an emptied value as a change", async () => {
    await db.exec("update workers set nationality = 'Indian' where worker_code = 'W001'");
    await as(ADMIN, "update workers set nationality = null where worker_code = 'W001'");
    expect((await only()).items[0].changes).toEqual([{ field: "nationality", from: "Indian", to: null }]);
  });
  it("never keeps identity numbers, birth dates or PINs", async () => {
    await as(ADMIN, "update workers set fin = 'G0000009X', passport_no = 'P1234567', wp_no = '012345678', date_of_birth = '1990-02-03', pass_hash = 'newhash' where worker_code = 'W001'");
    const entry = await only();
    expect(entry.items[0].changes?.map((c) => [c.field, c.hidden])).toEqual([["fin", true], ["wp_no", true], ["passport_no", true], ["date_of_birth", true], ["pass_hash", true]]);
    expect(JSON.stringify(entry)).not.toMatch(/G0000009X|P1234567|012345678|1990|newhash/);
  });
  it("leaves out a save that changes nothing, and what workers do", async () => {
    await as(ADMIN, "update workers set full_name = full_name where worker_code = 'W001'");
    await server("update workers set failed_attempts = 1, pass_hash = 'own' where worker_code = 'W001'");
    expect(await logs()).toEqual([]);
  });
  it("is one entry for the change itself, not for what follows from it", async () => {
    await db.exec("insert into trades (name) values ('Old name'); update workers set trade = 'Old name' where worker_code in ('W001', 'W002')");
    await as(ADMIN, "update trades set name = 'New name' where name = 'Old name'");
    expect(await only()).toMatchObject({ action: "trade.edited", items: [{ about: "New name", changes: [{ field: "name", from: "Old name", to: "New name" }] }] });
  });
  it("tells switching off and deleting apart", async () => {
    await as(ADMIN, "insert into sites (name) values ('Test yard A')");
    await as(ADMIN, "update sites set is_active = false where name = 'Test yard A'");
    await as(ADMIN, "delete from sites where name = 'Test yard A'");
    expect((await logs()).map((l) => [l.action, l.items[0].about])).toEqual([["site.added", "Test yard A"], ["site.off", "Test yard A"], ["site.deleted", "Test yard A"]]);
  });
  it("keeps the times of a package before and after, also when set twice for one day", async () => {
    const [{ id }] = await as<{ id: string }>(ADMIN, "select id from packages order by code limit 1");
    const set = (from: string, start: string) => as(ADMIN, `select set_package_times('${id}', '${from}', '${start}', '20:00', '20:00', '08:00')`);
    await set("2027-01-01", "07:00");
    await set("2027-01-01", "07:30");
    await set("2026-12-15", "09:00");
    const entries = await logs();
    expect(entries.map((l) => l.action)).toEqual(["package.hours", "package.hours", "package.hours"]);
    expect(entries.map((l) => l.items[0].changes)).toEqual([
      [{ field: "day_start", from: "08:00:00", to: "07:00:00" }],
      [{ field: "day_start", from: "07:00:00", to: "07:30:00" }],
      [{ field: "day_start", from: "08:00:00", to: "09:00:00" }, { field: "later_rules", from: ["2027-01-01"], to: null }],
    ]);
  });
  it("keeps the meal break before and after", async () => {
    await as(ADMIN, "select set_meal_break('2027-02-01', 0.5, 6)");
    expect((await only()).items[0]).toMatchObject({ days: ["2027-02-01"], changes: [{ field: "break_hours", from: 1, to: 0.5 }] });
  });
  it("keeps the reason of a decision", async () => {
    await db.exec(`insert into leave_requests (worker_id, kind, from_date, to_date, note) select id, 'Annual leave', sg_today() + 10, sg_today() + 12, 'x' from workers where worker_code = 'W003'`);
    await as(ADMIN, "select decide_leave(id, false, 'Too many away') from leave_requests");
    const entry = await only();
    expect(entry).toMatchObject({ action: "leave.rejected", items: [{ code: "W003", about: "Annual leave", reason: "Too many away" }] });
    expect(entry.items[0].until).toMatch(/^\d{4}-\d\d-\d\d$/);
  });
  it("keeps certificates, PPE, notices, faces and detail reports", async () => {
    await as(ADMIN, "insert into certificates (worker_id, permit_id, expires_on, files) select w.id, p.id, '2028-01-31', '{}' from workers w, (select id from permits limit 1) p where worker_code = 'W002'");
    await as(ADMIN, "insert into ppe_issues (worker_id, ppe_item_id, issued_on) select w.id, i.id, '2026-12-01' from workers w, (select id from ppe_items order by name limit 1) i where worker_code = 'W002'");
    await as(ADMIN, "update ppe_issues set status = 'Returned', returned_at = now()");
    await as(ADMIN, "insert into notices (body) values ('Wear a helmet')");
    await as(ADMIN, "update notices set ended_at = now()");
    await db.exec(`insert into detail_reports (worker_id, note) select id, 'My FIN is G0000009X' from workers where worker_code = 'W002';
      insert into face_changes (worker_id, descriptor, photo) select id, (select jsonb_agg(0) from generate_series(1, 128)), 'new.jpg' from workers where worker_code = 'W002'`);
    await as(ADMIN, "select resolve_detail_report(id, 'Done') from detail_reports");
    await as(ADMIN, "update face_changes set status = 'Accepted'");
    const entries = await logs();
    expect(entries.map((l) => l.action)).toEqual(["certificate.added", "ppe.added", "ppe.returned", "notice.added", "notice.ended", "detail_report.answered", "face.accepted"]);
    expect(entries[0].items[0].changes).toEqual([{ field: "expires_on", from: null, to: "2028-01-31" }]);
    expect(JSON.stringify(entries)).not.toContain("G0000009X");
  });
});

describe("one entry for one button", () => {
  it("joins every worker and day of a review", async () => {
    await db.exec(`insert into signatures (admin_id, file) values ('${ADMIN}', 'ben.png')`);
    await as(ADMIN, `insert into notices (body) values ('x')`);
    await db.exec("truncate admin_logs");
    await db.transaction(async (tx) => {
      await tx.exec(`set local request.jwt.claim.sub = '${ADMIN}'`);
      await tx.exec(`insert into timecard_reviews (worker_id, day, nt, ot, bonus, other, packages, content, reviewed_by, reviewed_by_name)
        select w.id, d.day, 8, 0, 0, 0, '', 'c', '${ADMIN}', 'Ben Admin' from workers w, (values (date '2026-12-01'), (date '2026-12-02')) d(day) where worker_code in ('W001', 'W002')`);
    });
    const entry = await only();
    expect(entry.action).toBe("timecard.reviewed");
    expect(entry.items.map((i) => [i.code, i.days])).toEqual([["W001", ["2026-12-01", "2026-12-02"]], ["W002", ["2026-12-01", "2026-12-02"]]]);
  });
  it("joins closing several months early, and an undone one is its own", async () => {
    const [{ day }] = await as<{ day: string }>(ADMIN, "select to_char(greatest(sg_today(), date '2026-12-01'), 'YYYY-MM-DD') as day");
    await as(ADMIN, `select close_timecards_early((select array_agg(id) from workers where worker_code in ('W001', 'W002')), '${day}', 'Leave', 'Flight home')`);
    const entry = await only();
    expect(entry.action).toBe("timecard.closed_early");
    expect(entry.items.map((i) => i.code).sort()).toEqual(["W001", "W002"]);
    expect(entry.items[0]).toMatchObject({ reason: "Leave: Flight home", days: [day] });
    await as(ADMIN, `select cancel_early_closing(id, '${day}') from workers where worker_code = 'W001'`);
    expect((await logs()).map((l) => [l.action, l.automatic, l.admin_name])).toEqual([["timecard.closed_early", false, "Ben Admin"], ["timecard.early_cancelled", false, "Ben Admin"]]);
  });
  it("joins the requests of one imported file, but not those of two admins", async () => {
    const edit = (uid: string, code: string, name: string) => as(uid, `update workers set full_name = '${name}' where worker_code = '${code}'`, "import:abc");
    await as(ADMIN, "insert into workers (worker_code, full_name, trade, pass_hash) select 'W900', 'New Person', (select name from trades limit 1), 'h'", "import:abc");
    await edit(ADMIN, "W001", "Changed One");
    await edit(ADMIN, "W002", "Changed Two");
    await edit(SUPER, "W003", "Changed Three");
    const entries = await logs();
    expect(entries.map((l) => [l.action, l.admin_name, l.items.map((i) => `${i.act} ${i.code}`)])).toEqual([
      ["worker.imported", "Ben Admin", ["worker.added W900", "worker.edited W001", "worker.edited W002"]],
      ["worker.imported", "Ana Admin", ["worker.edited W003"]],
    ]);
    expect(entries[0].people).toMatch(/W900 New Person.*W001 Changed One/);
  });
});

describe("attendance", () => {
  it("keeps a seen location, a late decision and corrected times", async () => {
    await clockIn("W004", "2026-12-02");
    await as(ADMIN, "update attendance_logs set clock_in_location_seen_at = now() where attendance_date = '2026-12-02'");
    await db.exec("update attendance_logs set clock_out_at = '2026-12-02 20:00+08', status = 'Completed' where attendance_date = '2026-12-02'");
    await as(ADMIN, "select decide_late(id, true, 'Lorry broke down') from attendance_logs where attendance_date = '2026-12-02'");
    await as(ADMIN, "select correct_times(id, '2026-12-02 08:00+08', '2026-12-02 20:00+08', 'Queue at the gate') from attendance_logs where attendance_date = '2026-12-02'");
    await as(ADMIN, "select adjust_timecard(id, sg_today(), 1.5, 'Standby') from workers where worker_code = 'W004' and sg_today() >= '2026-12-01'");
    const entries = await logs();
    expect(entries.slice(0, 3).map((l) => [l.action, l.items[0].days, l.items[0].reason])).toEqual([
      ["location.seen", ["2026-12-02"], undefined],
      ["late.accepted", ["2026-12-02"], "Lorry broke down"],
      ["times.corrected", ["2026-12-02"], "Queue at the gate"],
    ]);
    expect(entries[2].items[0].changes).toEqual([{ field: "clock_in", from: "2026-12-02T00:20:00+00:00", to: "2026-12-02T00:00:00+00:00" }]);
    if (entries[3]) expect(entries[3].items[0]).toMatchObject({ reason: "Standby", changes: [{ field: "other", from: 0, to: 1.5 }] });
  });
  it("marks what the app did by itself", async () => {
    await clockIn("W005", "2026-12-03");
    await server("select flag_missed_clock_outs(16, (select id from workers where worker_code = 'W005'))");
    expect(await only()).toMatchObject({ admin_name: "Site Pulse", automatic: true, action: "attendance.missed_clock_out", items: [{ code: "W005", days: ["2026-12-03"] }] });
  });
});

describe("signing in, exports and accounts", () => {
  it("are written by the server only", async () => {
    await server(`select log_admin_event('${ADMIN}', 'export.made', 'Workers, Excel, 3 workers')`);
    expect(await only()).toMatchObject({ admin_name: "Ben Admin", action: "export.made", items: [{ about: "Workers, Excel, 3 workers" }] });
    await expect(as(ADMIN, `select log_admin_event('${SUPER}', 'export.made')`)).rejects.toThrow(/permission denied/);
    await expect(server("select log_admin_event(gen_random_uuid(), 'export.made')")).rejects.toThrow(/no such admin/);
  });
  it("counts failed tries within the hour, and never keeps an unknown email", async () => {
    for (const email of ["BEN@example.com", "ben@example.com", "my-secret-password", "other@example.com"]) await server(`select log_failed_sign_in('${email}')`);
    const entries = await logs();
    expect(entries.map((l) => [l.admin_name, l.items[0]?.about, l.times])).toEqual([["Not signed in", "Account of Ben Admin", 2], ["Not signed in", "An email that no admin has", 2]]);
    expect(JSON.stringify(entries)).not.toMatch(/secret|other@/);
  });
});

describe("who can do what with the log", () => {
  it("only lets a Super Admin read it", async () => {
    await as(ADMIN, "insert into sites (name) values ('Test yard B')");
    expect(await as(ADMIN, "select id from admin_logs")).toEqual([]);
    expect(await logs()).toHaveLength(1);
  });
  it("lets nobody add, change or delete an entry", async () => {
    await as(ADMIN, "insert into sites (name) values ('Test yard C')");
    for (const sql of ["update admin_logs set admin_name = 'x'", "delete from admin_logs", "truncate admin_logs", "insert into admin_logs (admin_name, action) values ('x', 'a.b')"]) {
      await expect(as(SUPER, sql)).rejects.toThrow(/permission denied/);
      await expect(server(sql)).rejects.toThrow(/permission denied/);
    }
  });
  it("deletes entries after 24 months, and keeps those of an admin who was removed", async () => {
    await db.exec(`insert into admin_logs (at, admin_id, admin_name, action) values
      (now() - interval '25 months', '${ADMIN}', 'Too old', 'site.added'), (now() - interval '23 months', gen_random_uuid(), 'Removed Admin', 'site.added')`);
    expect((await logs()).map((l) => l.admin_name)).toEqual(["Removed Admin"]);
    await as(ADMIN, "insert into sites (name) values ('Test yard D')");
    expect((await db.query<{ admin_name: string }>("select admin_name from admin_logs order by id")).rows.map((r) => r.admin_name)).toEqual(["Removed Admin", "Ben Admin"]);
  });
});
