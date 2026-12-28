import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { correctionTimes } from "@/lib/corrections";
import { ownPinSchema } from "@/lib/validation";

const ADMIN = "00000000-0000-4000-8000-000000000001";
const OUTSIDER = "00000000-0000-4000-8000-000000000002";
let db: PGlite;
let worker: string;
let other: string;

async function as<T>(uid: string, sql: string): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role authenticated; set local request.jwt.claim.sub = '${uid}'`);
    return (await tx.query<T>(sql)).rows;
  });
}
/** A Singapore time on the day that was `ago` days before today. */
const at = (ago: number, time: string) => `((now() at time zone 'Asia/Singapore')::date - ${ago} + time '${time}') at time zone 'Asia/Singapore'`;
const day = (ago: number) => `(now() at time zone 'Asia/Singapore')::date - ${ago}`;
const one = async <T>(sql: string) => (await db.query<T>(sql)).rows[0];

/** A day shift from 07:30. Without an end, its clock-out was missed. */
const record = async (ago: number, out: string | null, flag: string | null = out ? null : "Missed Clock Out") =>
  (await one<{ id: string }>(`insert into attendance_logs (worker_id, attendance_date, shift, package_id, sub_package_id, clock_in_at,
      clock_in_lat, clock_in_lng, clock_out_at, status, flag_reason, missed_clock_out)
    select '${worker}', ${day(ago)}, 'Day', package_id, id, ${at(ago, "07:30")}, 1.3, 103.8, ${out ? at(ago, out) : "null"},
      '${flag ? "Flagged" : "Completed"}', ${flag ? `'${flag}'` : "null"}, ${!out} from sub_packages order by id limit 1 returning id`)).id;
const ask = async (ago: number, log: string | null, from: string, to: string, by = worker) =>
  (await one<{ id: string }>(`insert into attendance_corrections (worker_id, log_id, attendance_date, shift, package_id, sub_package_id, asked_in_at, asked_out_at, reason)
    select '${by}', ${log ? `'${log}'` : "null"}, ${day(ago)}, 'Day', package_id, id, ${at(ago, from)}, ${at(ago, to)}, 'Phone was flat'
    from sub_packages order by id limit 1 returning id`)).id;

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
  worker = (await one<{ id: string }>("select id from workers where worker_code = 'W001'")).id;
  other = (await one<{ id: string }>("select id from workers where worker_code = 'W002'")).id;
}, 30_000);
beforeEach(() => db.exec("delete from attendance_corrections; delete from attendance_logs"));

describe("asking", () => {
  it("keeps what the record said, and changes nothing until it is approved", async () => {
    const log = await record(2, null);
    await ask(2, log, "07:30", "19:30");
    expect(await one("select adds_day, status, original_out_at, original_flag_reason from attendance_corrections"))
      .toEqual({ adds_day: false, status: "Pending", original_out_at: null, original_flag_reason: "Missed Clock Out" });
    expect(await one("select total_hours, status from attendance_logs")).toEqual({ total_hours: null, status: "Flagged" });
  });
  it("refuses another worker's record, old days, the future, overlaps and a second request", async () => {
    const log = await record(2, "19:30");
    await expect(ask(2, log, "07:30", "20:00", other)).rejects.toThrow("no longer exists");
    await expect(ask(15, null, "07:30", "19:30")).rejects.toThrow("more than 14 days ago");
    await expect(ask(-1, null, "07:30", "19:30")).rejects.toThrow("in the future");
    await expect(ask(2, null, "19:00", "21:00")).rejects.toThrow("overlap");
    await expect(ask(2, log, "20:00", "19:30")).rejects.toThrow("must be after");
    await ask(14, null, "07:30", "19:30");
    await ask(2, log, "07:30", "20:00");
    await expect(ask(2, log, "07:30", "21:00")).rejects.toThrow(/duplicate key/);
  });
  it("waits until someone still on site has clocked out", async () => {
    const log = await record(1, null);
    await db.exec("update attendance_logs set missed_clock_out = false");
    await expect(ask(1, log, "07:30", "19:30")).rejects.toThrow("still clocked in");
  });
});

describe("deciding", () => {
  it("puts the approved times on the record, and says who approved them", async () => {
    const id = await ask(2, await record(2, null, "Clock In: Outside Geofence; Missed Clock Out"), "07:30", "19:30");
    await as(ADMIN, `select decide_correction('${id}', true, null, ${at(2, "18:30")}, 'Seen on camera')`);
    expect(await one("select total_hours, status, flag_reason, missed_clock_out, corrected_at is not null as corrected from attendance_report"))
      .toEqual({ total_hours: "11.00", status: "Flagged", flag_reason: "Clock In: Outside Geofence", missed_clock_out: false, corrected: true });
    expect(await one("select correction ->> 'decided_by_name' as by, correction ->> 'decision_note' as note, correction ->> 'original_out_at' as was from attendance_report"))
      .toEqual({ by: "Ana Admin", note: "Seen on camera", was: null });
    await expect(as(ADMIN, `select decide_correction('${id}', false, null, null, 'No')`)).rejects.toThrow("already decided");
  });
  it("completes a record that had nothing else to check", async () => {
    const id = await ask(2, await record(2, null), "07:30", "19:30");
    await as(ADMIN, `select decide_correction('${id}', true)`);
    expect(await one("select status, flag_reason from attendance_logs")).toEqual({ status: "Completed", flag_reason: null });
  });
  it("adds a day that had no record, without inventing a place", async () => {
    const id = await ask(3, null, "08:00", "17:00");
    await as(ADMIN, `select decide_correction('${id}', true)`);
    expect(await one("select total_hours, status, clock_in_lat, trade is not null as trade from attendance_logs"))
      .toEqual({ total_hours: "9.00", status: "Completed", clock_in_lat: null, trade: true });
    expect(await one("select c.log_id = l.id as linked from attendance_corrections c, attendance_logs l")).toEqual({ linked: true });
  });
  it("needs a reason to reject, and leaves the record alone", async () => {
    const id = await ask(2, await record(2, null), "07:30", "19:30");
    await expect(as(ADMIN, `select decide_correction('${id}', false)`)).rejects.toThrow("Say why");
    await as(ADMIN, `select decide_correction('${id}', false, null, null, 'You left at 5')`);
    expect(await one("select status, total_hours from attendance_logs")).toEqual({ status: "Flagged", total_hours: null });
  });
  it("is only for admins", async () => {
    const id = await ask(3, null, "08:00", "17:00");
    await expect(as(OUTSIDER, `select decide_correction('${id}', true)`)).rejects.toThrow("Only an admin");
    expect(await as(OUTSIDER, "select * from corrections_report")).toHaveLength(0);
    await expect(as(ADMIN, "update attendance_corrections set status = 'Approved'")).rejects.toThrow(/permission denied/);
  });
});

it("asks for a new PIN when the worker did not choose it", async () => {
  const flag = () => one("select must_change_pin as must from workers where worker_code = 'W001'");
  expect(await flag()).toEqual({ must: true });
  await db.exec("update workers set pass_hash = 'own', pin_changed_at = now() where worker_code = 'W001'");
  expect(await flag()).toEqual({ must: false });
  await as(ADMIN, "update workers set pass_hash = 'reset' where worker_code = 'W001'");
  expect(await flag()).toEqual({ must: true });
});

describe("typed times", () => {
  it("puts a finish before the start on the next day", () => {
    expect(correctionTimes({ date: "2026-12-24", shift: "Night", from: "19:00", to: "07:00" }))
      .toEqual({ inAt: "2026-12-24T11:00:00.000Z", outAt: "2026-12-24T23:00:00.000Z", outDate: "2026-12-25", hours: 12 });
  });
  it("counts a night that starts after midnight for the day before", () => {
    expect(correctionTimes({ date: "2026-12-24", shift: "Night", from: "00:30", to: "07:00" })?.inAt).toBe("2026-12-24T16:30:00.000Z");
  });
  it("keeps the clocked seconds of a time that was left as it was", () => {
    const originalIn = "2026-12-23T23:30:45.123+00:00";
    expect(correctionTimes({ date: "2026-12-24", shift: "Day", from: "07:30", to: "19:00", originalIn })?.inAt).toBe(originalIn);
  });
  it("needs both", () => expect(correctionTimes({ date: "2026-12-24", shift: "Day", from: "07:30", to: "" })).toBeNull());
});

it("refuses a PIN that is easy to guess", () => {
  for (const pin of ["1234", "0000", "9876", "7890", "123"]) expect(ownPinSchema.safeParse(pin).success, pin).toBe(false);
  for (const pin of ["1357", "2580", "482913"]) expect(ownPinSchema.safeParse(pin).success, pin).toBe(true);
});
