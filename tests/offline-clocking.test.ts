import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { placeLate, realTime, withoutMissed } from "@/lib/late-clocking";

const MIN = 60_000;
const t = (iso: string) => new Date(`${iso}+08:00`);
const ms = (iso: string) => t(iso).getTime();

describe("the time of a late clocking", () => {
  const now = ms("2027-01-05T12:00:00");
  const saved = ms("2027-01-05T07:58:00");
  it("is the phone's own when its clock is right", () => {
    expect(realTime({ savedAt: saved, sentAt: now - 2000, ahead: 1000, jumped: false }, now)).toEqual({ at: new Date(saved), reasons: [] });
  });
  it("is put right when the phone is always ten minutes slow", () => {
    expect(realTime({ savedAt: saved - 10 * MIN, sentAt: now - 10 * MIN, ahead: 10 * MIN, jumped: false }, now)).toEqual({ at: new Date(saved), reasons: [] });
  });
  it("is flagged when the clock was changed, in any of the ways that show", () => {
    const flagged = (p: Partial<Parameters<typeof realTime>[0]>) => realTime({ savedAt: saved, sentAt: now, ahead: 0, jumped: false, ...p }, now).reasons;
    expect(flagged({ sentAt: now - 120 * MIN })).toEqual(["Phone Clock Changed"]);
    expect(flagged({ jumped: true })).toEqual(["Phone Clock Changed"]);
    expect(flagged({ savedAt: now + 60 * MIN })).toEqual(["Phone Clock Changed"]);
  });
  it("is flagged after 24 hours, and never in the future", () => {
    expect(realTime({ savedAt: now - 25 * 60 * MIN, sentAt: now, ahead: null, jumped: false }, now).reasons).toEqual(["Sent Late"]);
    expect(realTime({ savedAt: now + 60 * MIN, sentAt: now, ahead: 0, jumped: false }, now).at.getTime()).toBe(now);
  });
});

describe("where a late clocking belongs", () => {
  const log = (from: string, to: string | null = null, missed = false) => ({ clock_in_at: t(from).toISOString(), clock_out_at: to && t(to).toISOString(), missed_clock_out: missed });
  const now = t("2027-01-06T09:00:00");
  it("starts a shift that is open only while it may still go on", () => {
    expect(placeLate("in", t("2027-01-06T07:58:00"), [], now)).toEqual({ fits: true, open: null, missed: false });
    expect(placeLate("in", t("2027-01-05T07:58:00"), [], now)).toMatchObject({ missed: true });
    // The worker has clocked in again since.
    expect(placeLate("in", t("2027-01-05T20:00:00"), [log("2027-01-06T08:30:00")], now)).toMatchObject({ missed: true });
  });
  it("ends the shift it belongs to, even one that was counted as missed", () => {
    const yesterday = log("2027-01-05T07:58:00", null, true);
    expect(placeLate("out", t("2027-01-05T19:00:00"), [yesterday, log("2027-01-06T08:00:00")], now)).toMatchObject({ fits: true, open: yesterday });
  });
  it("leaves to an admin what does not fit", () => {
    expect(placeLate("in", t("2027-01-06T08:00:00"), [log("2027-01-06T07:30:00")], now)).toEqual({ fits: false, reason: "already in" });
    expect(placeLate("in", t("2027-01-05T10:00:00"), [log("2027-01-05T08:00:00", "2027-01-05T19:00:00")], now)).toEqual({ fits: false, reason: "already in" });
    expect(placeLate("out", t("2027-01-05T19:00:00"), [], now)).toEqual({ fits: false, reason: "not in" });
    expect(placeLate("out", t("2027-01-05T19:00:00"), [log("2027-01-05T08:00:00", "2027-01-05T18:00:00")], now)).toEqual({ fits: false, reason: "not in" });
    expect(placeLate("out", t("2027-01-06T08:00:00"), [log("2027-01-05T08:00:00", null, true)], now)).toEqual({ fits: false, reason: "not in" });
  });
  it("keeps the other flags when the clock-out arrives", () => {
    expect(withoutMissed("Clock In: Outside Geofence; Missed Clock Out")).toBe("Clock In: Outside Geofence");
    expect(withoutMissed("Missed Clock Out")).toBeNull();
  });
});

describe("the database", () => {
  const SUPER = "00000000-0000-4000-8000-000000000001";
  const ANA = "00000000-0000-4000-8000-000000000002";
  const KEY = "00000000-0000-4000-8000-0000000000c1";
  let db: PGlite;
  const as = <T>(uid: string, sql: string) =>
    db.transaction(async (tx) => {
      await tx.exec(`set local role authenticated; set local request.jwt.claim.sub = '${uid}'`);
      return (await tx.query<T>(sql)).rows;
    });
  const hold = (key: string) =>
    db.query<{ id: string }>(`insert into held_clockings (key, worker_id, side, at, reason) select '${key}', id, 'out', now(), 'No clock-in' from workers where worker_code = 'W001' returning id`).then((r) => r.rows[0].id);
  beforeAll(async () => {
    const read = (file: string) => readFile(path.join(import.meta.dirname, file), "utf8");
    db = new PGlite();
    await db.exec(await read("supabase-stub.sql"));
    for (const file of (await readdir(path.join(import.meta.dirname, "../supabase/migrations"))).sort()) await db.exec(await read(`../supabase/migrations/${file}`));
    await db.exec(await read("../supabase/seed.sql"));
    await db.exec(`insert into auth.users (id) values ('${SUPER}'), ('${ANA}');
      insert into profiles (id, role, full_name) values ('${SUPER}', 'super_admin', 'Sue Super'), ('${ANA}', 'admin', 'Ana Alpha')`);
  }, 60_000);

  it("keeps a clocking that is sent twice only once", async () => {
    const add = () =>
      db.query(`insert into attendance_logs (worker_id, attendance_date, shift, package_id, sub_package_id, clock_in_at, clock_out_at, status, clock_in_key)
        select w.id, '2027-01-04', 'Day', s.package_id, s.id, '2027-01-04T00:00:00Z', '2027-01-04T10:00:00Z', 'Completed', '${KEY}' from workers w, sub_packages s where w.worker_code = 'W001' limit 1`);
    await add();
    await expect(add()).rejects.toThrow(/clock_in_key/);
  });
  it("shows what does not fit to the admins of that worker, who close it once", async () => {
    const id = await hold("00000000-0000-4000-8000-0000000000c2");
    expect(await as(ANA, "select id from held_clockings_report")).toEqual([]);
    await expect(as(ANA, `select close_held_clocking('${id}')`)).rejects.toThrow(/another company/);
    await expect(as(SUPER, `update held_clockings set done_at = now()`)).rejects.toThrow(/permission denied/);
    expect(await as(SUPER, "select worker_code, done_at from held_clockings_report")).toEqual([{ worker_code: "W001", done_at: null }]);
    await as(SUPER, `select close_held_clocking('${id}')`);
    await expect(as(SUPER, `select close_held_clocking('${id}')`)).rejects.toThrow(/already closed/);
    expect((await db.query("select done_by_name from held_clockings")).rows).toEqual([{ done_by_name: "Sue Super" }]);
    expect((await db.query("select admin_name from admin_logs where action = 'held.closed'")).rows).toEqual([{ admin_name: "Sue Super" }]);
  });
});
