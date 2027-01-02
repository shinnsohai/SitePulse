import { describe, expect, it } from "vitest";
import { reportRows } from "@/lib/claims";
import type { ClaimMonth, PayAdjustment, PayItem, PayLine, PayLoan, WorkerPay } from "@/lib/database.types";
import { loanPart, monthlyPay, type MonthlyPayInput, monthSum } from "@/lib/monthly-pay";
import { monthlyPaySheets } from "@/lib/monthly-pay-excel";
import { deductionWarnings, monthPay, NEW_SETTINGS, type PayDay } from "@/lib/pay";

const line = (name: string, when: PayLine["when"], from: number, to: number | null, value: number, more: Partial<PayLine> = {}): PayLine => ({ name, when, from, to, pays: "times", value, floor: null, own: null, ...more });
const LINES = [line("Normal time", "Normal day", 0, 8, 1), line("Overtime", "Normal day", 8, 10, 1.5), line("Bonus", "Normal day", 10, null, 2), line("Rest day", "Rest day", 0, null, 2)];
const hourly = { basis: "hour" as const, settings: NEW_SETTINGS, lines: LINES };
// 6 February 2027 is a Saturday.
const saturday = (hours: number, more: Partial<PayDay> = {}): PayDay => ({ day: "2027-02-06", kind: "Normal day", hours, ...more });
const earned = (days: PayDay[], rules = hourly) => Object.fromEntries(monthPay(rules, { rate: 10, own: {}, items: {} }, days, []).earnings.map((r) => [r.name, r.amount]));

describe("a Saturday", () => {
  it("has 4 normal hours, then overtime, and the bonus still starts after 10", () => {
    expect(earned([saturday(3)])).toEqual({ "Normal time": 30 });
    expect(earned([saturday(6)])).toEqual({ "Normal time": 40, Overtime: 30 });
    expect(earned([saturday(11)])).toEqual({ "Normal time": 40, Overtime: 90, Bonus: 20 });
  });
  it("is like other days when the rules say nothing", () => {
    expect(earned([saturday(9)], { ...hourly, settings: { ...NEW_SETTINGS, saturday_hours: undefined } })).toEqual({ "Normal time": 80, Overtime: 15 });
  });
  it("pays 4 hours of leave, but 8 for a course", () => {
    expect(earned([saturday(0, { away: "paid leave" })])).toEqual({ "Paid leave": 40 });
    expect(earned([saturday(0, { mark: "Course" })])).toEqual({ Course: 80 });
  });
});

it("takes a loan off until it is paid back or ended", () => {
  const loan: PayLoan = { id: "l", worker_id: "a", amount: 500, monthly: 200, from_month: "2026-12-01", ended_month: null, reason: "Family", saved_by_name: null, saved_at: "" };
  const at = (month: string, more = {}) => { const { before, now, left } = loanPart({ ...loan, ...more }, month); return [before, now, left]; };
  expect([at("2026-11-01"), at("2026-12-01"), at("2027-01-01"), at("2027-02-01"), at("2027-03-01")]).toEqual([[0, 0, 500], [0, 200, 300], [200, 200, 100], [400, 100, 0], [500, 0, 0]]);
  expect(at("2027-01-01", { ended_month: "2027-01-01" })).toEqual([200, 0, 300]);
});

it("holds deductions against MOM's limits, which leave out advances and loans", () => {
  const row = (name: string, amount: number) => ({ name, sum: "", amount: -amount });
  expect(deductionWarnings([row("Advance", 240), row("Loan", 240), row("Dormitory", 200)], 1000)).toEqual([]);
  expect(deductionWarnings([row("Loan", 300)], 1000)).toEqual([expect.stringMatching(/Loan is more than a quarter/)]);
  expect(deductionWarnings([row("Dormitory", 240), row("Food", 240), row("Penalty", 60)], 1000)).toEqual([expect.stringMatching(/more than half/), expect.stringMatching(/does not list a penalty/)]);
});

// -------------------------------------------------------------------- a whole month

const MONTH = Array.from({ length: 31 }, (_, i) => `2027-01-${String(i + 1).padStart(2, "0")}`);
const item = (id: string, more: Partial<PayItem>): PayItem => ({ id, name: id, kind: "allowance", unit: "month", reduces: false, is_active: true, created_at: "", ...more });
const ITEMS = [item("Housing", {}), item("Food", { unit: "day" }), item("Levy", { kind: "cost" }), item("CPF by the company", { kind: "cost" })];
const pay = (worker: string, more: Partial<WorkerPay> = {}): WorkerPay => ({ id: `${worker}${more.from_date ?? ""}`, worker_id: worker, from_date: "2026-12-01", set_id: "h", rate: 10, own: {}, items: {}, min_hours: null, rest_day: null, cpf: false, group_id: null, saved_by_name: null, saved_at: "", ...more });
/** Works 8 hours on these days of January. */
const worker = (id: string, days: number[], more: Partial<ClaimMonth> = {}): ClaimMonth => ({
  id, worker_code: id.toUpperCase(), worker_name: `Worker ${id}`, company: "Alpha", is_active: true,
  days: days.map((n) => ({ day: MONTH[n - 1], state: "signed" as ClaimMonth["days"][number]["state"], nt: 8, ot: 0, bonus: 0, other: null, records: [{ id: `${id}${n}`, package_id: null, role: null, night: false, hours: 8 }] })), ...more,
});
const entered = (kind: PayAdjustment["kind"], amount: number): PayAdjustment => ({ id: kind, worker_id: "a", month: "2027-01-01", kind, amount, reason: "Agreed", saved_by_name: null, saved_at: "" });
const version = { id: "v", set_id: "h", from_date: "2026-12-01", settings: NEW_SETTINGS, lines: LINES, saved_by_name: null, saved_at: "" };
const input = (more: Partial<MonthlyPayInput>): MonthlyPayInput => ({
  workers: [], people: new Map(), month: MONTH, until: "2027-01-31", holidays: new Set(["2027-01-01"]), items: ITEMS, pays: [pay("a")], groups: [{ id: "g1", group_id: "r1", from_date: "2026-12-01", items: { Levy: 620, "CPF by the company": 100 }, saved_by_name: null, saved_at: "" }],
  groupNames: new Map([["r1", "R1, dormitory"]]), sets: [{ id: "h", name: "Hourly", note: null, basis: "hour", is_active: true, created_at: "", versions: [version] }], joined: new Map(), lastDays: new Map(), swaps: [], leave: [], marks: [], adjustments: [], loans: [], ...more,
});
const one = (more: Partial<MonthlyPayInput>) => monthlyPay(input(more))[0];

describe("the month of a worker", () => {
  it("adds up pay, what is entered for the month, and what the company pays", () => {
    const row = one({
      workers: [worker("a", [4, 5, 6])], pays: [pay("a", { items: { Housing: 50, Food: 5 }, group_id: "r1" })], marks: [{ worker_id: "a", day: "2027-01-07", kind: "Course" }],
      adjustments: [entered("Addition", 30), entered("Advance", 60), entered("Company CPF", 170)],
    });
    // 3 × 80 of work, the public holiday and the course; 50 + 15 + 30 more. The CPF that was typed takes the place of the fixed 100.
    expect(row.earnings.map((r) => [r.name, r.amount])).toEqual([["Normal time", 240], ["Public holiday, not worked", 80], ["Course", 80]]);
    expect([row.gross, row.taken, row.net, row.cost, row.total]).toEqual([495, 60, 435, 790, 1285]);
    expect(row.days).toMatchObject({ worked: 3, course: 1 });
    // Mondays to Saturdays: 26 days, less the holiday, 3 worked and the course.
    expect(row.absent).toHaveLength(21);
  });
  it("counts new pay from its day, and lets an amount of the worker's own come before the group", () => {
    const row = one({ workers: [worker("a", [4, 18])], pays: [pay("a", { group_id: "r1", items: { Levy: 310 } }), pay("a", { from_date: "2027-01-15", rate: 12, group_id: "r1", items: { Levy: 310 } })] });
    expect(row.earnings.map((r) => r.amount)).toEqual([80, 96, 80]);
    expect(row.costs.map((r) => [r.name, r.amount])).toEqual([["Levy", 310], ["CPF by the company", 100]]);
    expect(row.pay).toBe("Hourly, $10.00 an hour; Hourly, $12.00 an hour from 15 Jan 2027");
  });
  it("costs a part of the month for someone who starts or leaves in it, and nothing after that", () => {
    const row = one({ workers: [worker("a", [11, 12])], pays: [pay("a", { group_id: "r1" })], joined: new Map([["a", "2027-01-11"]]), lastDays: new Map([["a", "2027-01-15"]]) });
    expect(row.costs[0].amount).toBe(100);
    expect(row.absent).toEqual(["2027-01-13", "2027-01-14", "2027-01-15"]);
    expect(monthlyPay(input({ workers: [worker("a", [])], lastDays: new Map([["a", "2026-12-20"]]) }))).toEqual([]);
  });
  it("tops up to the minimum hours once the month is over", () => {
    const facts = { workers: [worker("a", MONTH.map((_, i) => i + 1).filter((n) => n !== 1 && new Date(`${MONTH[n - 1]}T00:00:00Z`).getUTCDay() !== 0))], pays: [pay("a", { min_hours: 260 })] };
    // 25 days of 8 hours and the holiday are 208 hours. Five Saturdays have 4 hours at 1.5.
    expect(one(facts).earnings.at(-1)).toEqual({ name: "Up to the minimum hours", sum: "260 h less 208 h, × $10.00", amount: 520 });
    expect(one({ ...facts, until: "2027-01-20" }).warnings).toEqual(["The minimum hours are added when the month is over."]);
  });
  it("says what to check", () => {
    const loan: PayLoan = { id: "l", worker_id: "a", amount: 100, monthly: 10, from_month: "2027-01-01", ended_month: null, reason: "Family", saved_by_name: null, saved_at: "" };
    const row = one({ workers: [worker("a", [4, 5])], pays: [pay("a", { cpf: true })], lastDays: new Map([["a", "2027-01-04"]]), loans: [loan] });
    expect(row.warnings).toEqual(["CPF applies, but no CPF is entered for this month.", "1 day was worked after the last day of work.", "$90.00 of a loan is not paid back, and the worker leaves."]);
  });
  it("costs the same in the money report, also in a month that is not over", () => {
    const all: Partial<MonthlyPayInput> = {
      workers: [worker("a", [1, 3, 4, 5, 9, 18])], pays: [pay("a", { items: { Housing: 50, Food: 5 }, group_id: "r1", min_hours: 192 }), pay("a", { from_date: "2027-01-15", rate: 12, items: { Housing: 80 }, group_id: "r1" })],
      marks: [{ worker_id: "a", day: "2027-01-07", kind: "Downtime" }, { worker_id: "a", day: "2027-01-16", kind: "Course" }], adjustments: [entered("Addition", 30), entered("Penalty", 10), entered("Company CPF", 170)], joined: new Map([["a", "2026-12-30"]]),
    };
    for (const until of ["2027-01-31", "2027-01-19"]) {
      const facts = input({ ...all, until });
      const row = monthlyPay(facts)[0];
      const report = reportRows({ ...facts, packages: [], roles: [], clients: [], sheets: [], sheetPackages: [], lines: [], subs: [], subLines: [] });
      expect(report.reduce((sum, r) => sum + r.pay!, 0)).toBeCloseTo(row.gross, 1);
      expect(report.reduce((sum, r) => sum + r.cost, 0)).toBeCloseTo(row.cost, 1);
      expect(report.find((r) => r.day === "2027-01-07")).toMatchObject({ off: "Downtime", claimed: 0, pay: expect.closeTo(80) });
    }
  });
});

it("shows a worker without pay as not complete, and adds up the file", () => {
  const rows = monthlyPay(input({ workers: [worker("a", [4]), worker("b", [4])] }));
  expect(monthSum(rows)).toMatchObject({ workers: 2, gross: 160, open: 1 });
  const [sheet, lines] = monthlyPaySheets(rows, "2027-01", "2027-01-31");
  const column = sheet.data[0].indexOf("Total before deductions");
  expect(sheet.data.map((r) => r[column])).toEqual(["Total before deductions", 160, 0, 160]);
  expect(lines.data[1]).toEqual(["A", "Worker a", "Earned", "Normal time", "8 h × $10.00", 80]);
});
