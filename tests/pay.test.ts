import { describe, expect, it } from "vitest";
import type { LeaveFacts, PayItem, PayLine, PaySettings } from "@/lib/database.types";
import { annualDays, checkLeave, leaveBalance, monthsOfService } from "@/lib/leave-balance";
import { bandWords, lowPay, monthPay, NEW_SETTINGS, type PayDay, readOwnRate } from "@/lib/pay";

const line = (name: string, when: PayLine["when"], from: number, to: number | null, value: number, more: Partial<PayLine> = {}): PayLine => ({ name, when, from, to, pays: "times", value, floor: null, own: null, ...more });
const REST = [line("Rest day, up to half a day", "Rest day", 0, 4, 2, { floor: 1, own: "Rest day" }), line("Rest day, over half a day", "Rest day", 4, null, 2, { floor: 2, own: "Rest day" })];
const OT = [line("Overtime", "Normal day", 8, 10, 1.5, { own: "OT" }), line("Bonus", "Normal day", 10, null, 1.5, { own: "Bonus" })];
const HOURLY = [line("Normal time", "Normal day", 0, 8, 1), ...OT, ...REST, line("Public holiday worked", "Public holiday", 0, null, 2, { floor: 2, own: "Public holiday" })];
const MONTHLY = [...OT, ...REST, line("Public holiday worked", "Public holiday", 0, 8, 1, { floor: 1, own: "Public holiday" }), line("Public holiday overtime", "Public holiday", 8, null, 1.5, { own: "OT" })];
const hourly = (settings: Partial<PaySettings> = {}, lines = HOURLY) => ({ basis: "hour" as const, settings: { ...NEW_SETTINGS, saturday_hours: null, ...settings }, lines });
const monthly = (settings: Partial<PaySettings> = {}) => ({ basis: "month" as const, settings: { ...NEW_SETTINGS, saturday_hours: null, ...settings }, lines: MONTHLY });
const worker = (rate: number, more = {}) => ({ rate, own: {}, items: {}, ...more });
const day = (n: number, kind: PayDay["kind"], hours: number, more: Partial<PayDay> = {}): PayDay => ({ day: `2027-02-${String(n).padStart(2, "0")}`, kind, hours, ...more });
const amounts = (p: ReturnType<typeof monthPay>) => Object.fromEntries(p.earnings.map((r) => [r.name, r.amount]));

describe("a worker paid by the hour", () => {
  it("gets normal time, overtime and bonus for their hours", () => {
    const pay = monthPay(hourly(), worker(10), [day(1, "Normal day", 11.5)], []);
    expect(amounts(pay)).toEqual({ "Normal time": 80, Overtime: 30, Bonus: 22.5 });
    expect(pay.net).toBe(132.5);
  });
  it("gets at least one or two days of pay for a rest day", () => {
    expect(monthPay(hourly(), worker(10), [day(7, "Rest day", 3)], []).net).toBe(80);
    expect(monthPay(hourly(), worker(10), [day(7, "Rest day", 5)], []).net).toBe(160);
    expect(monthPay(hourly(), worker(10), [day(7, "Rest day", 9)], []).net).toBe(180);
  });
  it("uses their own rates, in dollars or as a multiple", () => {
    const own = { OT: "20", "Rest day": "3x" };
    expect(monthPay(hourly(), worker(10, { own }), [day(1, "Normal day", 9), day(7, "Rest day", 8)], []).net).toBe(80 + 20 + 240);
  });
  it("is paid for leave and a holiday, and nothing for a day away", () => {
    const pay = monthPay(hourly(), worker(10), [day(1, "Normal day", 0, { away: "paid leave" }), day(2, "Public holiday", 0), day(3, "Normal day", 0), day(7, "Rest day", 0)], []);
    expect([pay.net, pay.unpaid]).toEqual([160, 1]);
  });
  it("is paid up to the minimum hours, which unpaid days make smaller", () => {
    // 4 working days, 1 unpaid: 40 x 3/4 = 30 hours. Worked 16, paid leave counts as 8.
    const days = [day(1, "Normal day", 8), day(2, "Normal day", 8), day(3, "Normal day", 0, { away: "paid leave" }), day(4, "Normal day", 0)];
    expect(amounts(monthPay(hourly(), worker(10, { min_hours: 40 }), days, []))).toEqual({ "Normal time": 160, "Paid leave": 80, "Up to the minimum hours": 60 });
    expect(monthPay(hourly(), worker(10, { min_hours: 20 }), days, []).net).toBe(240);
  });
  it("gets overtime for hours over 44 a week only when that is switched on", () => {
    // Monday 1 to Saturday 6 February 2027.
    const week = [1, 2, 3, 4, 5, 6].map((n) => day(n, "Normal day", 8));
    expect(monthPay(hourly(), worker(10), week, []).net).toBe(480);
    expect(monthPay(hourly({ over_week: true }), worker(10), week, []).net).toBe(500);
  });
  it("gets a night amount once a night, on top of the least pay of a rest day", () => {
    const rules = hourly({}, [...HOURLY, line("Night allowance", "Night shift", 0, null, 12, { pays: "day" })]);
    expect(monthPay(rules, worker(10), [day(7, "Rest day", 3, { night: true }), day(8, "Normal day", 8, { night: true }), day(9, "Normal day", 8)], []).net).toBe(80 + 80 + 80 + 24);
  });
});

describe("a worker paid by the month", () => {
  const weekdays = (away: number[]) => Array.from({ length: 28 }, (_, i) => day(i + 1, (i + 1) % 7 === 0 ? "Rest day" : "Normal day", (i + 1) % 7 === 0 || away.includes(i + 1) ? 0 : 8));
  it("loses unpaid days by the chosen method", () => {
    expect(monthPay(monthly(), worker(2400), weekdays([]), []).net).toBe(2400);
    expect(monthPay(monthly(), worker(2400), weekdays([1, 2]), []).net).toBe(2200);
    expect(monthPay(monthly({ unpaid: "26 days" }), worker(2600), weekdays([1, 2]), []).net).toBe(2400);
    expect(monthPay(monthly({ unpaid: "calendar days" }), worker(2800), weekdays([1, 2]), []).net).toBe(2600);
  });
  it("gets overtime at 1.5 times 12 x basic / (52 x 44)", () => {
    const pay = monthPay(monthly(), worker(2288), [day(1, "Normal day", 10)], []);
    expect(amounts(pay)).toEqual({ "Monthly salary": 2288, Overtime: 36 });
  });
  it("gets one more day for working on a holiday", () => {
    expect(monthPay(monthly(), worker(2600), [day(1, "Public holiday", 3)], []).net).toBe(2700);
  });
});

it("adds allowances, takes off deductions, and warns when too much is taken", () => {
  const item = (id: string, kind: PayItem["kind"], unit: PayItem["unit"], reduces = false): PayItem => ({ id, name: id, kind, unit, reduces, is_active: true, created_at: "" });
  const items = [item("Phone", "allowance", "month", true), item("Food", "allowance", "day"), item("Tools", "allowance", "hour"), item("Skill", "allowance", "rate"), item("Dormitory", "deduction", "month")];
  const days = [day(1, "Normal day", 8), day(2, "Normal day", 0)];
  const pay = monthPay(hourly(), worker(10, { items: { Phone: 30, Food: 5, Tools: 0.5, Skill: 1, Dormitory: 80 } }), days, items);
  expect([...pay.additions, ...pay.deductions].map((i) => i.amount)).toEqual([15, 5, 4, 10, -80]);
  expect([pay.gross, pay.net]).toEqual([114, 34]);
  expect(pay.warnings).toHaveLength(2);
});

describe("the check against MOM's minimum", () => {
  it("has nothing against the rules that the app starts with", () => {
    expect(lowPay(hourly())).toEqual([]);
    expect(lowPay(monthly())).toEqual([]);
  });
  it("finds a low overtime, rest day or holiday rate, also one of the worker's own", () => {
    expect(lowPay(hourly(), { OT: "1.25x" }, 10, true)).toEqual(["Normal day: 9 hours of work pays 9.25 hours' pay. MOM's minimum looks like 9.5."]);
    expect(lowPay(hourly(), { OT: "14" }, 10, true)).toHaveLength(1);
    expect(lowPay(hourly(), { OT: "15" }, 10, true)).toEqual([]);
    const noFloor = HOURLY.map((l) => ({ ...l, floor: null }));
    expect(lowPay(hourly({}, noFloor)).map((w) => w.split(":")[0])).toEqual(["Rest day", "Public holiday"]);
  });
  it("finds too little leave", () => expect(lowPay(hourly({ annual_first: 5, sick_days: 10, pay_holidays: false }))).toHaveLength(3));
});

it("reads an own rate, and says bands in words", () => {
  expect([readOwnRate("1.5x"), readOwnRate(" $24.50 "), readOwnRate("2 X"), readOwnRate("abc"), readOwnRate("0")]).toEqual([{ times: 1.5 }, { dollars: 24.5 }, { times: 2 }, null, null]);
  expect([bandWords({ from: 0, to: 8 }), bandWords({ from: 8, to: 10 }), bandWords({ from: 10, to: null }), bandWords({ from: 0, to: null })]).toEqual(["First 8 hours", "Over 8 to 10 hours", "Over 10 hours", "All hours"]);
});

describe("leave balances", () => {
  const facts = (f: Partial<LeaveFacts> = {}): LeaveFacts => ({ worker_id: "w", joined_on: "2025-01-01", annual_days: null, opening_year: 2027, carried: 0, annual_used: 0, sick_used: 0, hospital_used: 0, settings: null, rest_day: "Sunday", swaps: [], ...f });
  const none = new Set<string>();
  it("counts whole months in the job", () => {
    expect([["2027-01-01", "2027-03-31"], ["2027-01-01", "2027-03-30"], ["2026-11-15", "2027-02-14"], ["2026-11-15", "2027-02-13"], ["2026-11-30", "2027-02-27"], ["2027-05-01", "2027-04-30"]].map(([a, b]) => monthsOfService(a, b))).toEqual([3, 2, 3, 2, 3, 0]);
  });
  it("gives 7 days in the first year, 1 more each year up to 14, and part-years in proportion", () => {
    expect([2024, 2025, 2026, 2027, 2040].map((y) => annualDays(facts(), y))).toEqual([0, 7, 8, 9, 14]);
    // Joined 1 July: 6 months at 7 days, then 6 at 7 and 6 at 8.
    expect([2026, 2027].map((y) => annualDays(facts({ joined_on: "2026-07-01" }), y))).toEqual([4, 8]);
    expect(annualDays(facts({ annual_days: 18, joined_on: "2027-05-01" }), 2027)).toBe(12);
  });
  it("leaves out rest days and public holidays, and unpaid days", () => {
    const leave = [{ kind: "Annual leave" as const, from_date: "2027-02-05", to_date: "2027-02-10", unpaid_days: 1 }];
    // Fri 5, Sat 6, (Sun 7), Mon 8, Tue 9, Wed 10 is a holiday: 4 days, 1 unpaid.
    expect(leaveBalance(facts({ carried: 2, annual_used: 1 }), leave, new Set(["2027-02-10"]), 2027, "2027-03-01").annual).toEqual({ days: 9, carried: 2, taken: 4, left: 7, from: null });
    expect(leaveBalance(facts({ swaps: [{ from: "2027-02-07", to: "2027-02-06" }] }), [{ ...leave[0], unpaid_days: 0 }], none, 2027, "2027-03-01").annual.taken).toBe(5);
  });
  it("keeps unused days until the end of the next year only", () => {
    const took = (year: number, days: number) => ({ kind: "Urgent leave" as const, from_date: `${year}-03-01`, to_date: `${year}-03-0${days}`, unpaid_days: 0 });
    const f = facts({ carried: 3 });
    // 2027: 9 + 3, took 5 (Mon 1 to Fri 5), so 7 of this year's 9 are kept. 2028: 10 + 7, took none, keeps its own 10.
    expect([2027, 2028, 2029].map((y) => leaveBalance(f, [took(2027, 5)], none, y, `${y}-06-01`).annual.carried)).toEqual([3, 7, 10]);
  });
  it("gives a new worker fewer days of MC, and hospital leave includes MC", () => {
    const at = (day: string) => leaveBalance(facts({ joined_on: "2027-01-01" }), [{ kind: "MC", from_date: "2027-04-05", to_date: "2027-04-06", unpaid_days: 0 }], none, 2027, day);
    expect(["2027-03-01", "2027-04-10", "2027-05-10", "2027-06-10", "2027-07-10"].map((d) => at(d).sick.days)).toEqual([0, 5, 8, 11, 14]);
    expect([at("2027-07-10").sick.left, at("2027-07-10").hospital.left]).toEqual([12, 58]);
  });
  it("offers the days over the balance as unpaid", () => {
    const ask = { kind: "Annual leave" as const, from_date: "2027-03-01", to_date: "2027-03-13" };
    expect(checkLeave(ask, facts(), [], none)).toEqual({ days: 12, left: 9, over: 3, from: null });
    expect(checkLeave(ask, facts({ joined_on: "2027-02-01" }), [], none)).toEqual({ days: 12, left: 0, over: 12, from: "2027-05-01" });
    expect(checkLeave({ ...ask, kind: "Other" }, facts(), [], none)).toEqual({ days: 12, left: null, over: 0, from: null });
  });
});
