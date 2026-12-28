import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const SUPER = "00000000-0000-4000-8000-000000000001";
const ADMIN = "00000000-0000-4000-8000-000000000002";
const OUTSIDER = "00000000-0000-4000-8000-000000000003";
const MONTH = "2026-11-01"; // over, whenever these tests run
let db: PGlite;
let worker: string;
let other: string;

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
const day = (n: number) => `2026-11-${String(n).padStart(2, "0")}`;
type Times = { shift?: "Day" | "Night"; pkg?: number; who?: string; inDay?: number; outDay?: number };
/** Clocks someone in and out, by Singapore time. No finish means still clocked in. */
async function clock(n: number, from: string, to: string | null, { shift = "Day", pkg = 0, who = worker, inDay = n, outDay = n }: Times = {}) {
  const [row] = await server<{ id: string }>(`insert into attendance_logs
      (worker_id, attendance_date, shift, package_id, sub_package_id, clock_in_at, clock_out_at, status)
    select '${who}', '${day(n)}', '${shift}', p.id, (select id from sub_packages s where s.package_id = p.id order by code limit 1),
      '${day(inDay)} ${from}+08', ${to ? `'${day(outDay)} ${to}+08'` : "null"}, 'Completed'
    from (select id from packages order by code limit 1 offset ${pkg}) p returning id`);
  return row.id;
}
type Day = {
  day: string; state: string; nt: string | null; ot: string | null; bonus: string | null; other: string | null; packages: string | null;
  leave_kind: string | null; content: string; on_behalf_name: string | null; on_behalf_reason: string | null; signature_id: string | null;
};
const days = (who = worker) =>
  as<Day>(ADMIN, `select *, to_char(day, 'YYYY-MM-DD') as day from timecard_days('${MONTH}', '2026-11-30', '${who}') order by 2`);
/** "NT OT Bonus" of one day. */
const hours = async (n: number) => {
  const found = (await days()).find((d) => d.day === day(n));
  return found && [found.nt, found.ot, found.bonus].map((h) => (h === null ? "-" : Number(h))).join(" ");
};
const stateOf = async (n: number) => (await days()).find((d) => d.day === day(n))?.state;
const seen = async (who = worker) => {
  const waiting = (await days(who)).filter((d) => d.state === "unsigned");
  return JSON.stringify(Object.fromEntries(waiting.map((d) => [d.day, d.content])));
};
const signAll = async (who = worker) => server(`select sign_timecard_days('${who}', '${await seen(who)}')`);
type Card = { id: string; state: string; content: string; worker_name: string; nt: string; days: Day[]; admin_name: string | null; days_recorded: number; early_kind: string | null; early_by: string | null };
const card = async (who = worker) => (await as<Card>(ADMIN, `select * from timecards('${MONTH}', '${who}')`))[0];
const signMonth = async (who = worker) => server(`select sign_timecard_month('${who}', '${MONTH}', '${(await card(who)).content}')`);
const approve = async (...who: string[]) => {
  const contents = await Promise.all(who.map(async (w) => [w, (await card(w)).content]));
  return as(ADMIN, `select approve_timecards('${MONTH}', '${JSON.stringify(Object.fromEntries(contents))}')`);
};
const count = async (table: string) => (await db.query<{ n: number }>(`select count(*)::int as n from ${table}`)).rows[0].n;

/** As the scripts leave it, before the tests below use a month that is over. */
let started: unknown;

beforeAll(async () => {
  const read = (file: string) => readFile(path.join(import.meta.dirname, file), "utf8");
  db = new PGlite();
  await db.exec(await read("supabase-stub.sql"));
  for (const file of (await readdir(path.join(import.meta.dirname, "../supabase/migrations"))).sort()) {
    // Packages from before the timecards must get hours too.
    if (file.startsWith("016")) await db.exec(await read("../supabase/seed.sql"));
    await db.exec(await read(`../supabase/migrations/${file}`));
  }
  started = (await db.query("select timecard_start()::text as first, (select name from public_holidays where day = '2026-12-25') as holiday, (select count(*)::int from pg_proc where prosrc like '%January 2027%') as old_words")).rows[0];
  await db.exec(`insert into auth.users (id) values ('${SUPER}'), ('${ADMIN}'), ('${OUTSIDER}');
    insert into profiles (all_companies, id, role, full_name) values (true, '${SUPER}', 'super_admin', 'Ana Super'), (true, '${ADMIN}', 'admin', 'Ben Admin');
    create or replace function public.timecard_start() returns date language sql immutable as $$ select date '2026-06-01' $$`);
  const { rows } = await db.query<{ id: string }>("select id from workers order by worker_code limit 2");
  [worker, other] = rows.map((r) => r.id);
}, 30_000);

beforeEach(async () => {
  await db.exec(`delete from timecard_reviews; delete from timecard_early_closings; delete from timecard_approvals; delete from timecard_month_signs; delete from timecard_signs; delete from timecard_adjustments;
    delete from late_decisions; delete from attendance_corrections; delete from attendance_logs; delete from leave_requests; delete from signatures;
    delete from package_times where from_date > '2000-01-01'; delete from meal_breaks where from_date > '2000-01-01';
    insert into signatures (worker_id, file) values ('${worker}', 'w1.png'), ('${other}', 'w2.png');
    insert into signatures (admin_id, file) values ('${ADMIN}', 'a1.png')`);
});

describe("hours of a day", () => {
  it("gives a full day 8 NT, 2 OT and 1 Bonus", async () => {
    await clock(2, "08:00", "20:00");
    expect(await hours(2)).toBe("8 2 1");
  });
  it("counts from the start for someone early, and up to the real finish", async () => {
    await clock(2, "07:12", "20:00");
    await clock(3, "08:00", "21:40"); // 13 h 40 min less the meal: 12.5
    await clock(4, "08:00:45", "17:00"); // 08:00 on the screen is on time
    expect([await hours(2), await hours(3), await hours(4)]).toEqual(["8 2 1", "8 2 2.5", "8 0 0"]);
  });
  it("takes the meal break off only over 6 hours, and rounds down to the half hour", async () => {
    await clock(2, "08:00", "14:00");
    await clock(3, "08:00", "14:30");
    await clock(4, "08:00", "12:29");
    await clock(5, "06:00", "07:30"); // over before the start
    expect([await hours(2), await hours(3), await hours(4), await hours(5)]).toEqual(["6 0 0", "5.5 0 0", "4 0 0", "0 0 0"]);
  });
  it("counts a night on the day it began", async () => {
    await clock(2, "19:30", "08:00", { shift: "Night", outDay: 3 });
    await clock(4, "00:30", "08:00", { shift: "Night", inDay: 5, outDay: 5 }); // 4.5 h late: 7.5 less the meal
    expect([await hours(2), await hours(4)]).toEqual(["8 2 1", "6.5 0 0"]);
  });
  it("adds two packages of a day together, with one meal break, and shows both codes", async () => {
    await clock(2, "08:00", "13:00", { pkg: 1 });
    await clock(2, "13:30", "20:00");
    const codes = (await db.query<{ code: string }>("select code from packages order by code limit 2")).rows.map((r) => r.code);
    expect(await hours(2)).toBe("8 2 0.5");
    expect((await days())[0].packages).toBe(`${codes[1]} / ${codes[0]}`);
    // Coming back for a second package is not late.
    expect(await count("late_clock_ins")).toBe(0);
  });
  it("leaves a missed or open clock-out blank", async () => {
    const id = await clock(2, "08:00", null);
    expect([await hours(2), await stateOf(2)]).toEqual(["- - -", "open"]);
    await server(`update attendance_logs set missed_clock_out = true where id = '${id}'`);
    expect([await hours(2), await stateOf(2)]).toEqual(["- - -", "missed"]);
  });
  it("uses package hours and meal breaks from the day they were set", async () => {
    await clock(2, "07:00", "16:00");
    await clock(9, "07:00", "16:00");
    const pkg = "(select id from packages order by code limit 1)";
    await expect(as(OUTSIDER, `select set_package_times(${pkg}, '${day(9)}', '07:00', '16:00', '19:00', '04:00')`)).rejects.toThrow("Only an admin");
    await as(ADMIN, `select set_package_times(${pkg}, '${day(9)}', '07:00', '16:00', '19:00', '04:00')`);
    expect([await hours(2), await hours(9)]).toEqual(["7 0 0", "8 0 0"]);
    await as(ADMIN, `select set_meal_break('${day(9)}', 0.5, 4)`);
    expect([await hours(2), await hours(9)]).toEqual(["7 0 0", "8 0.5 0"]);
  });
  it("gives a new package the usual hours", async () => {
    await as(ADMIN, "insert into packages (code, name) values ('NEW', 'New package')");
    expect((await db.query("select day_start::text, night_start::text from package_times join packages on id = package_id where code = 'NEW'")).rows)
      .toEqual([{ day_start: "08:00:00", night_start: "20:00:00" }]);
    await db.exec("delete from packages where code = 'NEW'");
  });
  it("shows approved leave on a day without work", async () => {
    await clock(3, "08:00", "20:00");
    await db.exec(`insert into leave_requests (worker_id, kind, from_date, to_date) select '${worker}', 'MC', current_date, current_date;
      update leave_requests set from_date = '${day(2)}', to_date = '${day(3)}', status = 'Approved'`);
    expect((await days()).map((d) => [d.day, d.state, d.leave_kind])).toEqual([[day(2), "leave", "MC"], [day(3), "unsigned", "MC"]]);
  });
});

describe("a late clock-in", () => {
  it("counts from the real time until an admin accepts it with a reason", async () => {
    const id = await clock(2, "08:20", "20:00"); // 11 h 40 min less the meal
    expect(await hours(2)).toBe("8 2 0.5");
    expect(await as(ADMIN, "select worker_code, late_minutes from late_clock_ins")).toEqual([{ worker_code: "W001", late_minutes: 20 }]);
    await expect(as(ADMIN, `select decide_late('${id}', true, ' ')`)).rejects.toThrow("Write the reason");
    await expect(as(OUTSIDER, `select decide_late('${id}', true, 'x')`)).rejects.toThrow("Only an admin");
    await as(ADMIN, `select decide_late('${id}', true, 'Queue at the gate')`);
    expect(await hours(2)).toBe("8 2 1");
    expect(await count("late_clock_ins")).toBe(0);
  });
  it("can be left as it is, and is asked again when the clock-in changes", async () => {
    const id = await clock(2, "08:20", "20:00");
    await as(ADMIN, `select decide_late('${id}', false)`);
    expect([await hours(2), await count("late_clock_ins")]).toEqual(["8 2 0.5", 0]);
    await as(ADMIN, `select correct_times('${id}', '${day(2)} 09:00+08', '${day(2)} 20:00+08', 'Wrong time')`);
    expect(await count("late_clock_ins")).toBe(1);
  });
});

describe("signing days", () => {
  it("signs every waiting day with the worker's e-sign", async () => {
    await clock(2, "08:00", "20:00");
    await clock(3, "08:00", "20:00");
    const both = await seen();
    await signAll();
    expect([await stateOf(2), await stateOf(3)]).toEqual(["signed", "signed"]);
    await server(`select sign_timecard_days('${worker}', '${both}')`); // a second tap
    expect(await count("timecard_signs")).toBe(2);
  });
  it("needs an e-sign, and the hours that the worker saw", async () => {
    await clock(2, "08:00", "20:00");
    await clock(2, "08:00", "20:00", { who: other });
    const before = await seen();
    await as(ADMIN, `select adjust_timecard('${worker}', '${day(2)}', 1, 'Toolbox talk')`);
    await expect(server(`select sign_timecard_days('${worker}', '${before}')`)).rejects.toThrow("The hours have changed");
    await db.exec(`delete from signatures where worker_id = '${other}'`);
    await expect(signAll(other)).rejects.toThrow("Draw your e-sign first.");
  });
  it("asks again when the hours change, and keeps the old signature as history", async () => {
    const id = await clock(2, "08:00", "20:00");
    await signAll();
    await as(ADMIN, `select correct_times('${id}', '${day(2)} 08:00+08', '${day(2)} 19:00+08', 'Left early')`);
    expect([await stateOf(2), await hours(2)]).toEqual(["unsigned", "8 2 0"]);
    await signAll();
    expect(await as(ADMIN, "select bonus::float from timecard_signs order by signed_at")).toEqual([{ bonus: 1 }, { bonus: 0 }]);
  });
  it("asks again for an adjustment, even with only another reason", async () => {
    await clock(2, "08:00", "20:00");
    await as(ADMIN, `select adjust_timecard('${worker}', '${day(2)}', -1.5, 'Left the site')`);
    expect(Number((await days())[0].other)).toBe(-1.5);
    await signAll();
    await as(ADMIN, `select adjust_timecard('${worker}', '${day(2)}', -1.5, 'Long break')`);
    expect(await stateOf(2)).toBe("unsigned");
    await as(ADMIN, `select adjust_timecard('${worker}', '${day(2)}', 0, 'A mistake')`);
    expect((await days())[0].other).toBeNull();
    await expect(as(ADMIN, `select adjust_timecard('${worker}', '${day(2)}', 1, '')`)).rejects.toThrow("Say why");
    await expect(as(ADMIN, `select adjust_timecard('${worker}', '2026-05-31', 1, 'x')`)).rejects.toThrow("Choose a day");
  });
  it("waits for a missed clock-out and for a correction that is being asked", async () => {
    const id = await clock(2, "08:00", null);
    await server(`update attendance_logs set missed_clock_out = true where id = '${id}'`);
    await expect(server(`select sign_timecard_days('${worker}', '{"${day(2)}": "${(await days())[0].content}"}')`)).rejects.toThrow("The hours have changed");
    await as(ADMIN, `select correct_times('${id}', '${day(2)} 08:00+08', '${day(2)} 18:00+08', 'Forgot to clock out')`);
    expect([await stateOf(2), await hours(2)]).toEqual(["unsigned", "8 1 0"]);
    await db.exec(`insert into attendance_corrections (worker_id, log_id, asked_in_at, asked_out_at, reason, by_admin)
      values ('${worker}', '${id}', '${day(2)} 08:00+08', '${day(2)} 19:00+08', 'It was 7 pm', true)`);
    expect(await stateOf(2)).toBe("waiting");
  });
  it("lets an admin sign on behalf, with their own e-sign, name and reason", async () => {
    await clock(2, "08:00", "20:00");
    const shown = await seen();
    await expect(as(ADMIN, `select sign_timecard_on_behalf('${worker}', '${shown}', '')`)).rejects.toThrow("Write why");
    await expect(as(SUPER, `select sign_timecard_on_behalf('${worker}', '${shown}', 'x')`)).rejects.toThrow("Draw your own e-sign");
    await expect(as(OUTSIDER, `select sign_timecard_on_behalf('${worker}', '${shown}', 'x')`)).rejects.toThrow("Only an admin");
    await as(ADMIN, `select sign_timecard_on_behalf('${worker}', '${shown}', 'Has left the company')`);
    const [mine] = (await db.query<{ id: string }>("select id from signatures where admin_id is not null")).rows;
    expect((await days())[0]).toMatchObject({ state: "signed", on_behalf_name: "Ben Admin", on_behalf_reason: "Has left the company", signature_id: mine.id });
  });
  it("keeps a drawing that signs a day, but goes when the worker is deleted", async () => {
    await clock(2, "08:00", "20:00");
    await signAll();
    await expect(server("delete from signatures where file = 'w1.png'")).rejects.toThrow(/foreign key/);
    await server("insert into workers (worker_code, full_name, pass_hash) values ('GONE', 'Gone', 'x')");
    await db.exec(`insert into signatures (worker_id, file) select id, 'gone.png' from workers where worker_code = 'GONE';
      insert into timecard_signs (worker_id, day, nt, ot, bonus, other, packages, content, signature_id)
        select worker_id, '${day(2)}', 0, 0, 0, 1, '', 'x', id from signatures where file = 'gone.png';
      delete from workers where worker_code = 'GONE'`);
    expect(await count("signatures where file = 'gone.png'")).toBe(0);
  });
  it("lets nobody sign for a worker from the browser", async () => {
    await clock(2, "08:00", "20:00");
    await expect(as(ADMIN, `select sign_timecard_days('${worker}', '${await seen()}')`)).rejects.toThrow(/permission denied/);
    await expect(as(ADMIN, "insert into timecard_signs (worker_id) values (null)")).rejects.toThrow(/permission denied/);
    expect(await as(OUTSIDER, `select * from timecards('${MONTH}')`)).toEqual([]);
  });
});

describe("a month", () => {
  it("goes from days to worker to ready to approved", async () => {
    expect((await card()).state).toBe("empty");
    await clock(2, "08:00", "20:00");
    expect((await card()).state).toBe("days");
    await expect(signMonth()).rejects.toThrow("This month cannot be signed yet.");
    await expect(approve(worker)).rejects.toThrow(/cannot be approved yet/);
    await signAll();
    expect((await card()).state).toBe("worker");
    await signMonth();
    expect((await card()).state).toBe("ready");
    await approve(worker);
    expect(await card()).toMatchObject({ state: "approved", admin_name: "Ben Admin", days_recorded: 1 });
    expect((await card()).days).toHaveLength(1);
  });
  it("is not over while it runs", async () => {
    const [now] = await as<Card>(ADMIN, `select * from timecards(sg_today(), '${worker}')`);
    expect(now.state).toBe("running");
    const [old] = await as<Card>(ADMIN, `select * from timecards('2026-01-01', '${worker}')`);
    expect(old.state).toBe("before");
  });
  it("needs the worker's sign again when a day changes", async () => {
    await clock(2, "08:00", "20:00");
    await signAll();
    await signMonth();
    await as(ADMIN, `select adjust_timecard('${worker}', '${day(3)}', 2, 'Training')`);
    expect((await card()).state).toBe("days");
    await signAll();
    expect((await card()).state).toBe("worker");
  });
  it("approves many at once, or none", async () => {
    for (const who of [worker, other]) await clock(2, "08:00", "20:00", { who });
    await signAll();
    await expect(approve(worker, other)).rejects.toThrow(/cannot be approved yet/);
    expect(await count("timecard_approvals")).toBe(0);
    await signAll(other);
    await approve(worker, other); // the worker's month sign may be missing: the app warns first
    expect(await count("timecard_approvals")).toBe(2);
  });
  it("is locked once approved, until a Super Admin opens it", async () => {
    const id = await clock(2, "08:00", "20:00");
    await signAll();
    await approve(worker);
    const locked = /is approved. A Super Admin must open it first/;
    await expect(clock(3, "08:00", "20:00")).rejects.toThrow(locked);
    await expect(server(`update attendance_logs set clock_out_at = clock_out_at + interval '1 hour' where id = '${id}'`)).rejects.toThrow(locked);
    await expect(server(`delete from attendance_logs where id = '${id}'`)).rejects.toThrow(locked);
    await expect(as(ADMIN, `select adjust_timecard('${worker}', '${day(2)}', 1, 'x')`)).rejects.toThrow(locked);
    await expect(as(ADMIN, `select correct_times('${id}', '${day(2)} 08:00+08', '${day(2)} 19:00+08', 'x')`)).rejects.toThrow(locked);
    // New package hours and a new name leave it as it was.
    await as(ADMIN, `select set_package_times(package_id, '${MONTH}', '10:00', '20:00', '20:00', '08:00') from attendance_logs where id = '${id}'`);
    const name = (await card()).worker_name;
    await db.exec(`update workers set full_name = 'Someone Else' where id = '${worker}'`);
    expect(await card()).toMatchObject({ worker_name: name, state: "approved" });
    expect(Number((await card()).nt)).toBe(8);
    await db.exec(`update workers set full_name = '${name}' where id = '${worker}'`);

    await expect(as(ADMIN, `select reopen_timecard('${worker}', '${MONTH}', 'x')`)).rejects.toThrow("Only a Super Admin");
    await expect(as(SUPER, `select reopen_timecard('${worker}', '${MONTH}', '')`)).rejects.toThrow("Write why");
    await as(SUPER, `select reopen_timecard('${worker}', '${MONTH}', 'Wrong hours')`);
    expect((await card()).state).toBe("days"); // the new package hours now count, so the day is signed again
    await as(ADMIN, `select adjust_timecard('${worker}', '${day(2)}', 1, 'x')`);
    expect(await as(ADMIN, "select admin_name, reopened_by_name, reopen_reason from timecard_approvals")).toEqual([
      { admin_name: "Ben Admin", reopened_by_name: "Ana Super", reopen_reason: "Wrong hours" },
    ]);
  });
});

it("starts in December 2026, in every message too", () => {
  expect(started).toEqual({ first: "2026-12-01", holiday: "Christmas Day", old_words: 0 });
});

it("lets admins keep the public holidays", async () => {
  expect(await count("public_holidays where day between '2027-01-01' and '2027-12-31'")).toBe(12);
  await as(ADMIN, "insert into public_holidays values ('2028-01-01', 'New Year''s Day')");
  await as(ADMIN, "delete from public_holidays where day = '2028-01-01'");
  await expect(as(OUTSIDER, "insert into public_holidays values ('2028-01-01', 'x')")).rejects.toThrow(/row-level security/);
});

describe("closing a month early", () => {
  /** Pretends that it is this day of the month. */
  const today = (n: number) => db.exec(`create or replace function public.sg_today() returns date language sql stable as $$ select date '${day(n)}' $$`);
  const close = (n: number, { who = [worker], kind = "Leave", note = "", uid = ADMIN } = {}) =>
    as(uid, `select close_timecards_early('{${who.join(",")}}', '${day(n)}', '${kind}', '${note}')`);
  afterAll(() => db.exec("create or replace function public.sg_today() returns date language sql stable as $$ select (now() at time zone 'Asia/Singapore')::date $$"));

  it("lets the worker sign and an admin approve before the month ends", async () => {
    await today(12);
    await clock(10, "08:00", "20:00");
    await signAll();
    expect((await card()).state).toBe("running");
    await close(11);
    expect((await card()).state).toBe("worker");
    await signMonth();
    await approve(worker);
    expect(await card()).toMatchObject({ state: "approved", early_kind: "Leave", early_by: "Ben Admin" });
  });
  it("waits for the last day, and on that day until the worker has finished", async () => {
    await today(12);
    await clock(10, "08:00", "20:00");
    await close(13);
    expect((await card()).state).toBe("running");
    await today(13);
    expect((await card()).state).toBe("running");
    await clock(13, "08:00", "17:00");
    expect((await card()).state).toBe("days");
  });
  it("closes several workers at once, but nobody who worked after the last day", async () => {
    await today(12);
    await clock(10, "08:00", "20:00");
    await clock(12, "08:00", "17:00", { who: other });
    await expect(close(11, { who: [worker, other] })).rejects.toThrow("has attendance after this day");
    expect(await count("timecard_early_closings")).toBe(0);
    await close(12, { who: [worker, other], kind: "Resigned" });
    expect(await count("early_closings_to_review")).toBe(2);
  });
  it("lets a worker who comes back clock in, which opens the month again and keeps the signed days", async () => {
    await today(12);
    await clock(10, "08:00", "20:00");
    await close(10);
    await signAll();
    await approve(worker);
    await today(20);
    await clock(20, "08:00", null);
    const now = await card();
    expect([now.state, now.days.map((d) => d.state)]).toEqual(["running", ["signed", "open"]]);
    const [past] = await as<{ reopen_reason: string; reopened_by_name: string }>(ADMIN, "select reopen_reason, reopened_by_name from timecard_approvals");
    expect(past).toEqual({ reopen_reason: "The worker clocked in again on 20 Nov 2026.", reopened_by_name: "Site Pulse" });
    expect(await count("early_closings_to_review")).toBe(0);
  });
  it("takes a second shift on the last day, and stays closed early", async () => {
    await today(12);
    await clock(12, "08:00", "17:00");
    await close(12);
    await signAll();
    await approve(worker);
    await clock(12, "19:50", "23:00", { shift: "Night" });
    expect((await card()).state).toBe("days");
  });
  it("keeps the lock on days before the last one", async () => {
    await today(12);
    await clock(10, "08:00", "20:00");
    await close(11);
    await signAll();
    await approve(worker);
    await expect(clock(9, "08:00", "17:00")).rejects.toThrow("is approved");
  });
  it("can be given another day or taken back, until it is approved", async () => {
    await today(12);
    await clock(10, "08:00", "20:00");
    await close(11);
    await close(15);
    expect((await card()).state).toBe("running");
    await as(ADMIN, `select cancel_early_closing('${worker}', '${MONTH}')`);
    await expect(as(ADMIN, `select cancel_early_closing('${worker}', '${MONTH}')`)).rejects.toThrow("not closed early any more");
    await close(11);
    await signAll();
    await approve(worker);
    await expect(as(ADMIN, `select cancel_early_closing('${worker}', '${MONTH}')`)).rejects.toThrow("is approved");
    await expect(close(12)).rejects.toThrow("is approved");
  });
  it("needs a reason for Other, a month that is not over, and an admin", async () => {
    await today(12);
    await expect(close(11, { kind: "Other" })).rejects.toThrow("Write why");
    await expect(as(ADMIN, `select close_timecards_early('{${worker}}', '2026-10-30', 'Leave')`)).rejects.toThrow("already over");
    await expect(close(11, { uid: OUTSIDER })).rejects.toThrow("Only an admin");
    await expect(server(`select close_timecards_early('{${worker}}', '${day(11)}', 'Leave')`)).rejects.toThrow("permission denied");
    expect(await as(OUTSIDER, "select * from early_closings_to_review")).toEqual([]);
  });
});

describe("reviewing days", () => {
  const contents = async (who = worker, ...only: number[]) =>
    Object.fromEntries((await days(who)).filter((d) => only.length === 0 || only.some((n) => d.day === day(n))).map((d) => [d.day, d.content]));
  /** Gives how many days were left out. */
  const review = async (seen: Record<string, Record<string, string>>, uid = ADMIN) =>
    (await as<{ left: number }>(uid, `select review_timecard_days('${JSON.stringify(seen)}') as left`))[0].left;
  const toReview = async (who = worker) =>
    (await as<{ to_review: number }>(ADMIN, `select to_review from timecard_review_counts('${MONTH}') where id = '${who}'`))[0]?.to_review ?? 0;
  const ofDay = (n: number) =>
    as<{ id: string; approved: boolean; day: Day; reviewed_by_name: string | null }>(ADMIN, `select * from timecards_of_day('${day(n)}')`);

  it("reviews a finished day before or after the worker signs it, and signing keeps the review", async () => {
    await clock(2, "08:00", "20:00");
    await clock(3, "08:00", "20:00");
    expect(await toReview()).toBe(2);
    expect(await review({ [worker]: await contents(worker, 2) })).toBe(0);
    await signAll();
    expect(await toReview()).toBe(1);
    await review({ [worker]: await contents() });
    await review({ [worker]: await contents() }); // a second tap
    expect([await toReview(), await count("timecard_reviews")]).toEqual([0, 2]);
  });
  it("leaves out a day without a clock-out, and one whose hours changed on the way", async () => {
    await clock(2, "08:00", null);
    await clock(3, "08:00", "20:00");
    await clock(4, "08:00", "20:00");
    const old = await contents();
    await as(ADMIN, `select adjust_timecard('${worker}', '${day(4)}', 1, 'x')`);
    expect(await review({ [worker]: old })).toBe(2);
    expect((await as<{ day: string }>(ADMIN, "select day::text from timecard_last_reviews")).map((r) => r.day)).toEqual([day(3)]);
  });
  it("asks for a new review when the hours change", async () => {
    await clock(2, "08:00", "20:00");
    await review({ [worker]: await contents() });
    expect((await ofDay(2))[0]).toMatchObject({ id: worker, approved: false, reviewed_by_name: "Ben Admin" });
    await as(ADMIN, `select adjust_timecard('${worker}', '${day(2)}', -1, 'Left the site')`);
    expect(await toReview()).toBe(1);
    expect((await ofDay(2))[0].reviewed_by_name).toBeNull();
  });
  it("reviews the whole month of several workers at once, but not one that changed on the way", async () => {
    await clock(2, "08:00", "20:00");
    await clock(3, "08:00", null);
    await clock(2, "08:00", "20:00", { who: other });
    const shown = JSON.stringify({ [worker]: (await card()).content, [other]: (await card(other)).content });
    await clock(4, "08:00", "20:00", { who: other });
    const [{ left }] = await as<{ left: number }>(ADMIN, `select review_timecard_months('${MONTH}', '${shown}') as left`);
    expect([left, await toReview(), await toReview(other)]).toEqual([1, 0, 2]);
  });
  it("can be undone, and locks nothing", async () => {
    await clock(2, "08:00", "20:00");
    await review({ [worker]: await contents() });
    await as(ADMIN, `select undo_timecard_review('${worker}', '${day(2)}')`);
    expect(await toReview()).toBe(1);
    await expect(as(ADMIN, `select undo_timecard_review('${worker}', '${day(2)}')`)).rejects.toThrow("not reviewed any more");
    await review({ [worker]: await contents() });
    expect(await toReview()).toBe(0);
  });
  it("does not have to come before the approval, which ends reviewing", async () => {
    await clock(2, "08:00", "20:00");
    await clock(3, "08:00", "20:00");
    await review({ [worker]: await contents(worker, 2) });
    await signAll();
    await approve(worker);
    await expect(review({ [worker]: await contents() })).rejects.toThrow("is approved");
    await expect(as(ADMIN, `select undo_timecard_review('${worker}', '${day(2)}')`)).rejects.toThrow("is approved");
    expect((await ofDay(2))[0]).toMatchObject({ approved: true, reviewed_by_name: "Ben Admin", day: { nt: 8 } });
  });
  it("is for admins only", async () => {
    await clock(2, "08:00", "20:00");
    const seen = { [worker]: await contents() };
    await expect(review(seen, OUTSIDER)).rejects.toThrow("Only an admin");
    await expect(as(OUTSIDER, `select review_timecard_months('${MONTH}', '{}')`)).rejects.toThrow("Only an admin");
    await expect(as(OUTSIDER, `select undo_timecard_review('${worker}', '${day(2)}')`)).rejects.toThrow("Only an admin");
    await review(seen);
    expect(await as(OUTSIDER, "select * from timecard_last_reviews")).toEqual([]);
    expect(await as(OUTSIDER, `select * from timecards_of_day('${day(2)}')`)).toEqual([]);
  });
});
