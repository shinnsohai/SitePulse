import { describe, expect, it } from "vitest";
import { type ReportInput, reportRows, splitHours, totalOf, totalsBy } from "@/lib/claims";
import { marginShare, moneyMonth, sameDaysBefore } from "@/lib/money";
import type { ClaimLine, ClaimMonth, PayItem, PayLine, PaySettings, WorkerPay } from "@/lib/database.types";
import { dailyPay, monthPay, NEW_LINES, NEW_SETTINGS, type PayDay as CostDay } from "@/lib/pay";

const line = (more: Partial<ClaimLine>): ClaimLine => ({
  id: "l", place: 1, sheet_id: "s1", role_id: null, name: null, basis: "hour", price: 20, day_hours: 8, month_days: null, ot_price: 30, sunday_times: null, holiday_times: null, night_times: null, night_from: null, night_to: null,
  code: null, ot_code: null, ordered: null, ot_ordered: null, used_before: 0, ot_used_before: 0, from_date: "2026-12-01", to_date: null, saved_by_name: null, saved_at: "", ...more,
});

it("gives the first hours of a day to the first place", () => {
  expect(splitHours({ nt: 8, ot: 2, bonus: 0, other: 0 }, [5, 5])).toEqual([{ nt: 5, ot: 0, bonus: 0, other: 0 }, { nt: 3, ot: 2, bonus: 0, other: 0 }]);
  // The meal break is shared: 11 hours on site, 10 counted.
  expect(splitHours({ nt: 8, ot: 2, bonus: 0, other: 0 }, [5.5, 5.5])[0].nt).toBe(5);
});

// ---------------------------------------------------------------------- the pay

const MONTH = Array.from({ length: 31 }, (_, i) => `2027-01-${String(i + 1).padStart(2, "0")}`);
const kindOf = (day: string) => (day === "2027-01-01" ? "Public holiday" : new Date(`${day}T00:00:00Z`).getUTCDay() === 0 ? "Rest day" : "Normal day") as CostDay["kind"];
const LINES: PayLine[] = [...NEW_LINES, { name: "Rest day", when: "Rest day", from: 0, to: null, pays: "times", value: 2, floor: 2, own: null }, { name: "Night", when: "Night shift", from: 0, to: null, pays: "day", value: 10, floor: null, own: null }];
const item = (id: string, more: Partial<PayItem>): PayItem => ({ id, name: id, kind: "allowance", unit: "month", reduces: false, is_active: true, created_at: "", ...more });
const ITEMS = [item("transport", {}), item("skill", { reduces: true }), item("food", { unit: "day" }), item("dorm", { kind: "deduction" }), item("levy", { kind: "cost" })];
const sum = (m: Map<string, { pay: number | null; cost: number }>, k: "pay" | "cost") => [...m.values()].reduce((a, d) => a + (d[k] ?? 0), 0);

describe("the pay of each day", () => {
  const days = MONTH.map((day, i): CostDay => ({ day, kind: kindOf(day), hours: kindOf(day) === "Normal day" ? [8, 11, 9.5][i % 3] : day === "2027-01-10" ? 6 : 0, night: i % 7 === 0 }));
  const away = (list: string[], how: CostDay["away"]) => (d: CostDay): CostDay => (list.includes(d.day) ? { ...d, hours: 0, away: how } : d);
  const mixed = days.map(away(["2027-01-05", "2027-01-06"], "paid leave")).map(away(["2027-01-12"], "unpaid"));
  const cases: [string, "hour" | "month", Partial<PaySettings>, CostDay[]][] = [
    ["by the hour", "hour", {}, mixed],
    ["by the hour with many minimum hours", "hour", { min_hours: 300 }, mixed],
    ["with overtime over the week", "hour", { over_week: true }, mixed],
    ["by the month", "month", {}, mixed],
    ["by the month, less 1/26 a day", "month", { unpaid: "26 days", over_week: true }, mixed],
    ["by the month, with unpaid leave and holidays", "month", { pay_leave: false, pay_holidays: false, unpaid: "calendar days" }, mixed],
  ];
  it.each(cases)("adds up to the pay of the month: %s", (_, basis, more, list) => {
    const rules = { basis, settings: { ...NEW_SETTINGS, ...more }, lines: basis === "month" ? LINES.slice(1) : LINES };
    const contract = { rate: basis === "hour" ? 10 : 2600, own: {}, items: { transport: 100, skill: 260, food: 5, dorm: 200, levy: 800 } };
    const month = monthPay(rules, contract, list, ITEMS);
    const daily = dailyPay(() => ({ rules, contract }), list, ITEMS, "2027-01-31");
    expect(sum(daily, "pay")).toBeCloseTo(month.gross, 1);
    expect(sum(daily, "cost")).toBeCloseTo(800, 6);
  });
  it("puts a salary on the working days, and a month that is not over in proportion", () => {
    const rules = { basis: "month" as const, settings: NEW_SETTINGS, lines: LINES.slice(1) };
    // January 2027 has 26 working days, holidays included.
    const daily = dailyPay(() => ({ rules, contract: { rate: 2600, own: {}, items: { levy: 620 } } }), mixed, ITEMS, "2027-01-06");
    expect(daily.get("2027-01-01")).toEqual({ pay: 100, cost: 0 });
    expect(daily.get("2027-01-05")).toEqual({ pay: 100, cost: 0 });
    expect(daily.get("2027-01-04")!.cost).toBeCloseTo((620 * 6) / 31 / 2);
    expect(daily.has("2027-01-07")).toBe(false);
  });
});

// -------------------------------------------------------------------- the report

const pay = (worker: string, more: Partial<WorkerPay> = {}): WorkerPay => ({ id: worker, worker_id: worker, from_date: "2026-12-01", set_id: "hourly", rate: 10, own: {}, items: {}, min_hours: null, rest_day: null, cpf: false, group_id: null, saved_by_name: null, saved_at: "", ...more });
const record = (id: string, package_id: string, role: string, hours: number | null) => ({ id, package_id, role, night: false, hours });
const day = (d: string, records: ClaimMonth["days"][number]["records"], nt: number | null, ot = 0): ClaimMonth["days"][number] => ({ day: d, state: nt === null ? "missed" : "unsigned", nt, ot: nt === null ? null : ot, bonus: nt === null ? null : 0, other: null, records });
const worker = (id: string, days: ClaimMonth["days"]): ClaimMonth => ({ id, worker_code: id.toUpperCase(), worker_name: `Worker ${id}`, company: "Alpha", is_active: true, days });
const input = (more: Partial<ReportInput>): ReportInput => ({
  workers: [], month: MONTH, until: "2027-01-09", holidays: new Set(["2027-01-01"]), packages: [{ id: "p1", code: "P1", site: "North" }, { id: "p2", code: "P2", site: "South" }],
  roles: [{ id: "welder", name: "Welder" }, { id: "rigger", name: "Rigger" }], clients: [{ id: "c1", name: "Big Build", created_at: "" }], sheets: [{ id: "s1", client_id: "c1", name: "BB-01", created_at: "" }], sheetPackages: [{ package_id: "p1", sheet_id: "s1" }],
  lines: [line({ role_id: "welder" }), line({ id: "l2", role_id: "rigger", price: 15, ot_price: null })], subs: [], subLines: [],
  sets: [{ id: "hourly", name: "Hourly", note: null, basis: "hour", is_active: true, created_at: "", versions: [{ id: "v", set_id: "hourly", from_date: "2026-12-01", settings: { ...NEW_SETTINGS, pay_holidays: false }, lines: LINES, saved_by_name: null, saved_at: "" }] }],
  items: ITEMS, pays: [], joined: new Map(), lastDays: new Map(), groups: [], marks: [], adjustments: [], swaps: [], leave: [], ...more,
});

describe("the report", () => {
  it("claims each part of a day at the rate of its role, and shares the pay by hours", () => {
    const rows = reportRows(input({ workers: [worker("a", [day("2027-01-04", [record("1", "p1", "Welder", 5), record("2", "p1", "Rigger", 5)], 8, 2)])], pays: [pay("a")] }));
    // Pay: 8 × 10 + 2 × 15 = 110.
    expect(rows.map((r) => [r.role, r.site, r.client, r.claimed, r.pay, r.logs])).toEqual([["Welder", "North", "Big Build", 100, 55, ["1"]], ["Rigger", "North", "Big Build", 75, 55, ["2"]]]);
    expect(totalOf(rows)).toMatchObject({ workers: 1, days: 1, hours: 10, claimed: 175, pay: 110, difference: 65, missing: 0 });
  });
  it("counts what a subcontractor gets in place of pay", () => {
    const subs = { subs: [{ id: "alpha", name: "Alpha" }], holidays: new Set(["2027-01-01"]) };
    const day1 = day("2027-01-04", [record("1", "p1", "Welder", 5), record("2", "p1", "Rigger", 5)], 8, 2);
    const extra = { ...day("2027-01-05", [], 0), other: 2 };
    const prices = [line({ id: "x1", sheet_id: "alpha", role_id: null, price: 10, ot_price: 15 }), line({ id: "x2", sheet_id: "alpha", role_id: "welder", price: 12 }), line({ id: "x3", sheet_id: "alpha", role_id: null, basis: "fixed", name: "Tools", price: 310 })];
    // Pay that someone entered does not count, but a company cost does. No paid MC, no holiday.
    const rows = reportRows(input({ ...subs, subLines: prices, workers: [worker("a", [day1, extra])], pays: [pay("a", { items: { levy: 310 } })], leave: [{ worker_id: "a", kind: "MC", from_date: "2027-01-06", to_date: "2027-01-06", unpaid_days: 0 }], until: "2027-01-10" }));
    // Welder 5 x 12. Rigger by the price for other roles: 3 x 10 + 2 x 15. Two hours added: 2 x 10.
    expect(rows.map((r) => [r.worker, r.off, r.claimed, r.pay, r.sub === null ? null : Math.round(r.sub), Math.round(r.cost), r.problems])).toEqual([
      ["Worker a", null, 100, 0, 60, 25, []], ["Worker a", null, 75, 0, 60, 25, []], ["Worker a", "Other hours", 0, 0, 20, 50, []], ["Tools", "Monthly charge", 0, 0, 100, 0, []],
    ]);
    expect(totalOf(rows)).toMatchObject({ claimed: 175, pay: 0, sub: 240, cost: 100, difference: -165 });
    expect(totalsBy(rows, "company")).toMatchObject([{ name: "Alpha", sub: 240 }]);
    // A worker with their own price, and a role without one.
    const own = reportRows(input({ ...subs, subLines: [line({ sheet_id: "alpha", role_id: "a", price: 20, ot_price: null })], workers: [worker("a", [day1]), worker("b", [day1])] }));
    expect(own.map((r) => [r.code, r.sub, r.problems])).toEqual([["A", 100, []], ["A", 100, []], ["B", null, ["sub"]], ["B", null, ["sub"]]]);
  });
  it("shows paid MC as a minus, and nothing for a day that is not paid", () => {
    const rows = reportRows(input({ workers: [worker("a", [])], pays: [pay("a")], leave: [{ worker_id: "a", kind: "MC", from_date: "2027-01-04", to_date: "2027-01-05", unpaid_days: 1 }] }));
    expect(rows.map((r) => [r.day, r.off, r.claimed, r.pay, r.problems])).toEqual([["2027-01-04", "MC", 0, 80, []]]);
    expect(totalsBy(rows, "site")).toMatchObject([{ name: "Not at a site", days: 0, difference: -80 }]);
  });
  it("keeps a day with something missing out of the money, and says what it is", () => {
    const rows = reportRows(input({
      workers: [
        worker("a", [day("2027-01-04", [record("1", "p2", "Welder", 8)], 8), day("2027-01-05", [record("2", "p1", "Painter", 8)], 8), day("2027-01-06", [record("3", "p1", "Welder", null)], null)]),
        worker("b", [day("2027-01-04", [record("4", "p1", "Welder", 8)], 8)]),
      ],
      pays: [pay("a")],
    }));
    expect(rows.map((r) => [r.worker, r.problems])).toEqual([["Worker a", ["sheet"]], ["Worker a", ["price"]], ["Worker a", ["hours"]], ["Worker b", ["pay"]]]);
    expect(totalOf(rows)).toMatchObject({ claimed: 0, pay: 0, difference: 0, missing: 4, days: 4, hours: 24 });
  });
  it("adds charges without a worker", () => {
    const more = { lines: [line({ basis: "fixed", name: "Bins", price: 310 })], until: "2027-01-10" };
    const rows = reportRows(input(more));
    expect(rows).toMatchObject([{ day: "2027-01-10", worker: "Bins", off: "Monthly charge", package: "P1", site: "North", client: "Big Build", sheet: "BB-01", pay: 0, problems: [] }]);
    expect(totalOf(rows)).toMatchObject({ workers: 0, days: 0, claimed: 100, difference: 100 });
    expect(totalsBy(rows, "worker")[0].name).toBe("Bins");
  });
  it("still shows what an idle worker costs the company", () => {
    const rows = reportRows(input({ workers: [worker("a", [])], pays: [pay("a", { items: { levy: 620 } })] }));
    expect(rows).toMatchObject([{ day: "2027-01-09", off: "No work", claimed: 0, pay: 0, cost: 180 }]);
  });
  it("leaves out someone who has left, and the days before someone started", () => {
    const off = { ...worker("a", [day("2027-01-02", [record("1", "p1", "Welder", 8)], 8)]), is_active: false };
    const rows = reportRows(input({ until: "2027-01-31", workers: [off], pays: [pay("a", { items: { levy: 310 } })], joined: new Map([["a", "2027-01-02"]]) }));
    expect(rows).toHaveLength(1);
    expect(rows[0].cost).toBeCloseTo(10);
  });
});

it("adds up a month for the dashboard, next to the same days of the month before", () => {
  const rows = reportRows(input({
    lines: [line({ role_id: "welder" }), line({ id: "f", basis: "fixed", name: "Bins", price: 310 })], until: "2027-01-05", pays: [pay("a")],
    workers: [worker("a", [day("2027-01-04", [record("1", "p1", "Welder", 8)], 8), day("2027-01-05", [record("2", "p2", "Welder", 8)], 8)])],
  }));
  const m = moneyMonth(rows, MONTH, "2027-01-05");
  // 8 x $20 and 5/31 of $310 claimed, 8 x $10 paid. The second day has no claim sheet.
  expect(m.total).toMatchObject({ claimed: 210, pay: 80, difference: 130, missing: 1 });
  expect(marginShare(m.total)).toBe("61.9%");
  expect(m.days.slice(-2)).toEqual([{ day: "2027-01-04", claimed: 160, cost: 80 }, { day: "2027-01-05", claimed: 0, cost: 0 }]);
  expect(m.missing).toEqual([{ problem: "sheet", rows: 1 }]);
  expect(m.by.client.map((c) => c.name).sort()).toEqual(["Big Build", "No client"]);
  const december = MONTH.map((d) => d.replace("2027-01", "2026-12"));
  const february = MONTH.slice(0, 28).map((d) => d.replace("-01-", "-02-"));
  expect([sameDaysBefore("2027-01-05", MONTH, december), sameDaysBefore("2027-01-31", MONTH, december), sameDaysBefore("2027-02-28", february, MONTH), sameDaysBefore("2027-03-30", MONTH.map((d) => d.replace("-01-", "-03-")), february)]).toEqual(["2026-12-05", "2026-12-31", "2027-01-31", "2027-02-28"]);
});
