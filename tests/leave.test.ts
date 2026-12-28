import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leaveCalendar } from "@/lib/leave";

const ADMIN = "00000000-0000-4000-8000-000000000001";
const OUTSIDER = "00000000-0000-4000-8000-000000000002";
const TODAY = "(now() at time zone 'Asia/Singapore')::date";
let db: PGlite;

async function as<T>(uid: string, sql: string): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role authenticated; set local request.jwt.claim.sub = '${uid}'`);
    return (await tx.query<T>(sql)).rows;
  });
}
const rows = async <T>(sql: string) => (await db.query<T>(sql)).rows;
const ask = async (from: number, to: number, { kind = "MC", photo = "", code = "W001" } = {}) =>
  (await rows<{ id: string }>(`insert into leave_requests (worker_id, kind, from_date, to_date, photo_path)
    select id, '${kind}', ${TODAY} + ${from}, ${TODAY} + ${to}, nullif('${photo}', '') from workers where worker_code = '${code}' returning id`))[0].id;
const status = async (id: string) =>
  (await rows<{ status: string; decided_by_name: string; decision_note: string }>(`select status, decided_by_name, decision_note from leave_requests where id = '${id}'`))[0];

beforeAll(async () => {
  const read = (file: string) => readFile(path.join(import.meta.dirname, file), "utf8");
  db = new PGlite();
  await db.exec(await read("supabase-stub.sql"));
  for (const file of (await readdir(path.join(import.meta.dirname, "../supabase/migrations"))).sort()) {
    await db.exec(await read(`../supabase/migrations/${file}`));
  }
  await db.exec(await read("../supabase/seed.sql"));
  await db.exec(`insert into auth.users (id) values ('${ADMIN}'), ('${OUTSIDER}');
    insert into profiles (all_companies, id, role, full_name) values (true, '${ADMIN}', 'site_admin', 'Ana Admin')`);
}, 30_000);
beforeEach(() => db.exec("delete from leave_requests; delete from attendance_logs; delete from push_subscriptions"));

describe("leave requests", () => {
  it("cover sensible dates, and no day twice", async () => {
    await expect(ask(3, 2)).rejects.toThrow("The last day must be on or after the first day.");
    await expect(ask(-31, 0)).rejects.toThrow("The first day is more than 30 days ago. Ask your supervisor.");
    await expect(ask(1, 366)).rejects.toThrow("The last day is more than a year away. Ask your supervisor.");
    const first = await ask(-30, -2);
    await expect(ask(-2, 0)).rejects.toThrow("You already asked for leave on some of these days.");
    await ask(-2, 0, { code: "W002" });
    await as(ADMIN, `select decide_leave('${first}', false, 'Send the MC')`);
    await ask(-2, 0); // a rejected one no longer counts
  });

  it("are decided once, by an admin, with a reason for a no", async () => {
    const id = await ask(1, 2);
    await expect(as(OUTSIDER, `select decide_leave('${id}', true)`)).rejects.toThrow("Only an admin can decide this.");
    await expect(as(ADMIN, `select decide_leave('${id}', false, ' ')`)).rejects.toThrow("Say why, so that the worker knows.");
    await as(ADMIN, `select decide_leave('${id}', true)`);
    expect(await status(id)).toEqual({ status: "Approved", decided_by_name: "Ana Admin", decision_note: null });
    await expect(as(ADMIN, `select decide_leave('${id}', true)`)).rejects.toThrow("Another admin has already decided this. Refresh the page.");
  });

  it("can be cancelled by an admin after approval, with a reason", async () => {
    const id = await ask(1, 2);
    await as(ADMIN, `select decide_leave('${id}', true)`);
    await as(ADMIN, `select decide_leave('${id}', false, 'Plans changed')`);
    expect(await status(id)).toMatchObject({ status: "Cancelled", decision_note: "Plans changed" });
    await expect(as(ADMIN, `select decide_leave('${id}', false, 'Again')`)).rejects.toThrow("already decided");
  });

  it("are read by admins, who cannot change them directly", async () => {
    await ask(0, 0);
    expect(await as(ADMIN, "select worker_code, kind from leave_report")).toEqual([{ worker_code: "W001", kind: "MC" }]);
    expect(await as(OUTSIDER, "select id from leave_report")).toEqual([]);
    await expect(as(ADMIN, "update leave_requests set status = 'Approved'")).rejects.toThrow("permission denied");
  });
});

describe("leave photos", () => {
  it("are given out only to an admin, and every opening is written down", async () => {
    const id = await ask(0, 0, { photo: "w/mc.jpg" });
    await expect(as(OUTSIDER, `select open_leave_photo('${id}')`)).rejects.toThrow("Only an admin can open this.");
    expect(await as(ADMIN, `select open_leave_photo('${id}') as path`)).toEqual([{ path: "w/mc.jpg" }]);
    await as(ADMIN, `select open_leave_photo('${id}')`);
    expect(await as(ADMIN, "select viewer_name, by_worker from leave_photo_views")).toEqual([
      { viewer_name: "Ana Admin", by_worker: false }, { viewer_name: "Ana Admin", by_worker: false },
    ]);
    await expect(as(ADMIN, "delete from leave_photo_views")).rejects.toThrow("permission denied");
    const none = await ask(1, 1);
    expect(await as(ADMIN, `select open_leave_photo('${none}') as path`)).toEqual([{ path: null }]);
    expect(await rows(`select 1 from leave_photo_views where leave_id = '${none}'`)).toEqual([]);
  });

  it("cannot be read from storage, even by an admin", async () => {
    await db.exec("insert into storage.objects (bucket_id, name) values ('leave-photos', 'w/mc.jpg')");
    expect(await as(ADMIN, "select name from storage.objects where bucket_id = 'leave-photos'")).toEqual([]);
    expect(await rows("select public from storage.buckets where id = 'leave-photos'")).toEqual([{ public: false }]);
  });
});

describe("clock-out reminders", () => {
  const clockIn = (code: string, hours: number) => db.exec(`
    insert into attendance_logs (worker_id, attendance_date, shift, package_id, sub_package_id, clock_in_at, clock_in_lat, clock_in_lng, clock_in_within_fence, status)
    select w.id, ${TODAY}, 'Day', s.package_id, s.id, now() - interval '${hours * 60} minutes', 1.3, 103.8, true, 'Clocked In'
    from workers w, (select * from sub_packages limit 1) s where w.worker_code = '${code}'`);
  const phone = (code: string, endpoint = `https://push/${code}`) =>
    db.exec(`insert into push_subscriptions (endpoint, worker_id, p256dh, auth) select '${endpoint}', id, 'k', 'a' from workers where worker_code = '${code}'`);
  const claim = () => rows<{ endpoint: string; hours: number }>("select endpoint, hours from claim_clock_reminders() order by endpoint");

  it("go out once at 12 hours and once at 14, to workers who asked for them", async () => {
    for (const [code, hours] of [["W001", 11.9], ["W002", 12.1], ["W003", 14.1], ["W004", 16.1], ["W005", 13]] as const) await clockIn(code, hours);
    for (const code of ["W001", "W002", "W003", "W004"]) await phone(code);
    expect(await claim()).toEqual([{ endpoint: "https://push/W002", hours: 12 }, { endpoint: "https://push/W003", hours: 14 }]);
    expect(await claim()).toEqual([]);
    await db.exec("update attendance_logs set clock_in_at = clock_in_at - interval '2 hours' where worker_id = (select id from workers where worker_code = 'W002')");
    expect(await claim()).toEqual([{ endpoint: "https://push/W002", hours: 14 }]);
  });

  it("stop once the worker has clocked out, and reach each of their phones", async () => {
    await clockIn("W001", 13);
    await phone("W001");
    await phone("W001", "https://push/other");
    await db.exec("update attendance_logs set clock_out_at = now(), status = 'Completed'");
    expect(await claim()).toEqual([]);
    await db.exec("update attendance_logs set clock_out_at = null, status = 'Clocked In'");
    expect(await claim()).toHaveLength(2);
  });

  it("show admins who is still clocked in after 12 hours, and when they were reminded", async () => {
    await clockIn("W001", 11);
    await clockIn("W002", 13);
    await clockIn("W003", 15);
    await phone("W003");
    await claim();
    expect(await as(ADMIN, "select worker_code, reminded_at is not null as reminded from still_clocked_in order by clock_in_at")).toEqual([
      { worker_code: "W003", reminded: true }, { worker_code: "W002", reminded: false },
    ]);
    expect(await as(OUTSIDER, "select 1 from still_clocked_in")).toEqual([]);
  });

  it("keep the keys and the phones' addresses away from every signed-in person", async () => {
    for (const table of ["app_settings", "push_subscriptions"]) {
      await expect(as(ADMIN, `select * from ${table}`)).rejects.toThrow("permission denied");
    }
    await expect(as(ADMIN, "select * from claim_clock_reminders()")).rejects.toThrow("permission denied");
    const [settings] = await rows<{ job_token: string }>("select job_token from app_settings");
    expect(settings.job_token).toMatch(/^[0-9a-f]{64}$/);
  });
});

it("takes annual and urgent leave, keeps the older type, and refuses others", async () => {
  await ask(1, 1, { kind: "Annual leave" });
  await ask(2, 2, { kind: "Urgent leave" });
  await ask(3, 3, { kind: "Leave" });
  await expect(ask(4, 4, { kind: "Holiday" })).rejects.toThrow("leave_requests_kind_check");
});

describe("the leave calendar", () => {
  const away = (worker_id: string, from_date: string, to_date: string, ...packages: string[]) => ({ worker_id, worker_name: worker_id, from_date, to_date, packages });
  const leave = [
    away("Cy", "2026-12-30", "2027-01-03", "LIFT", "SCAFF"),
    away("Ali", "2027-01-03", "2027-01-04", "LIFT"),
    away("Bo", "2027-01-03", "2027-01-03", "PIPE"),
    away("Di", "2027-01-03", "2027-01-03", "LIFT"),
    away("Ed", "2027-01-03", "2027-01-03"),
    away("Flo", "2027-01-03", "2027-01-03"),
  ];
  const on = (shown: string[], day: number) => {
    const d = leaveCalendar(leave, "2027-01", shown)[day - 1];
    return { away: d.away.map((l) => l.worker_id).join(" "), overlaps: d.overlaps.map((o) => `${o.code} ${o.people.length}`) };
  };
  it("shows who is away each day, also from the month before", () => {
    expect(leaveCalendar(leave, "2027-01", [])).toHaveLength(31);
    expect(on([], 1)).toEqual({ away: "Cy", overlaps: [] });
    expect(on([], 5)).toEqual({ away: "", overlaps: [] });
  });
  it("marks only workers of the same package as overlapping", () => {
    expect(on([], 3)).toEqual({ away: "Ali Bo Cy Di Ed Flo", overlaps: ["LIFT 3"] });
  });
  it("limits both to the chosen packages", () => {
    expect(on(["SCAFF", "PIPE"], 3)).toEqual({ away: "Bo Cy", overlaps: [] });
  });
});
