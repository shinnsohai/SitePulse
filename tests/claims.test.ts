import { describe, expect, it } from "vitest";
import { type ReportInput, rateFor, claimed, reportRows, splitHours, totalOf, totalsBy } from "@/lib/claims";
import type { ClaimMonth, ClaimRate, PayItem, PayLine, PaySettings, WorkerPay } from "@/lib/database.types";
import { type CostDay, dailyPay, monthPay, NEW_LINES, NEW_SETTINGS } from "@/lib/pay";

const rate = (more: Partial<ClaimRate>): ClaimRate => ({ id: "r", client_id: "c1", package_id: null, role_id: null, from_date: "2026-12-01", nt: 20, ot: 30, bonus: 35, sunday: 40, holiday: 50, saved_by_name: null, saved_at: "", ...more });

describe("the claim rate of a day", () => {
  const rates = [rate({ nt: 1 }), rate({ nt: 2, package_id: "p1" }), rate({ nt: 3, role_id: "welder" }), rate({ nt: 4, package_id: "p1", role_id: "welder" }), rate({ nt: 5, package_id: "p1", role_id: "welder", from_date: "2027-02-01" }), rate({ nt: 9, client_id: "c2" })];
  const nt = (pkg: string, role: string | null, day = "2027-01-05") => rateFor(rates, "c1", pkg, role, day)?.nt;
  it("is the closest one that has started", () => {
    expect([nt("p1", "welder"), nt("p2", "welder"), nt("p1", "rigger"), nt("p2", null)]).toEqual([4, 3, 2, 1]);
    expect(nt("p1", "welder", "2027-02-01")).toBe(5);
    expect(nt("p1", "welder", "2026-11-30")).toBeUndefined();
  });
  it("charges NT, OT and Bonus, or all hours at the Sunday or holiday rate", () => {
    const h = { nt: 8, ot: 2, bonus: 1, other: 0 };
    expect(claimed(rate({}), h, false, false)).toBe(8 * 20 + 2 * 30 + 35);
    expect(claimed(rate({}), h, true, false)).toBe(11 * 40);
    expect(claimed(rate({}), h, true, true)).toBe(11 * 50);
    // Empty rates fall back to the one before.
    expect(claimed(rate({ ot: null, bonus: null, sunday: null }), h, true, false)).toBe(11 * 20);
    expect(claimed(rate({ bonus: null }), h, false, false)).toBe(8 * 20 + 3 * 30);
  });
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

const pay = (worker: string, more: Partial<WorkerPay> = {}): WorkerPay => ({ id: worker, worker_id: worker, from_date: "2026-12-01", set_id: "hourly", rate: 10, own: {}, items: {}, min_hours: null, rest_day: null, cpf: false, saved_by_name: null, saved_at: "", ...more });
const record = (id: string, package_id: string, role: string, hours: number | null) => ({ id, package_id, role, night: false, hours });
const day = (d: string, records: ClaimMonth["days"][number]["records"], nt: number | null, ot = 0): ClaimMonth["days"][number] => ({ day: d, state: nt === null ? "missed" : "unsigned", nt, ot: nt === null ? null : ot, bonus: nt === null ? null : 0, other: null, records });
const worker = (id: string, days: ClaimMonth["days"]): ClaimMonth => ({ id, worker_code: id.toUpperCase(), worker_name: `Worker ${id}`, company: "Alpha", is_active: true, days });
const input = (more: Partial<ReportInput>): ReportInput => ({
  workers: [], month: MONTH, until: "2027-01-09", holidays: new Set(["2027-01-01"]), packages: [{ id: "p1", code: "P1", site: "North" }, { id: "p2", code: "P2", site: "South" }],
  roles: [{ id: "welder", name: "Welder" }, { id: "rigger", name: "Rigger" }], clients: [{ id: "c1", name: "Big Build", created_at: "" }], packageClients: [{ package_id: "p1", client_id: "c1" }],
  rates: [rate({ role_id: "welder" }), rate({ role_id: "rigger", nt: 15, ot: null, bonus: null, sunday: null, holiday: null })],
  sets: [{ id: "hourly", name: "Hourly", note: null, basis: "hour", is_active: true, created_at: "", versions: [{ id: "v", set_id: "hourly", from_date: "2026-12-01", settings: { ...NEW_SETTINGS, pay_holidays: false }, lines: LINES, saved_by_name: null, saved_at: "" }] }],
  items: ITEMS, pays: [], joined: new Map(), swaps: [], leave: [], ...more,
});

describe("the report", () => {
  it("claims each part of a day at the rate of its role, and shares the pay by hours", () => {
    const rows = reportRows(input({ workers: [worker("a", [day("2027-01-04", [record("1", "p1", "Welder", 5), record("2", "p1", "Rigger", 5)], 8, 2)])], pays: [pay("a")] }));
    // Pay: 8 × 10 + 2 × 15 = 110.
    expect(rows.map((r) => [r.role, r.site, r.client, r.claimed, r.pay, r.logs])).toEqual([["Welder", "North", "Big Build", 100, 55, ["1"]], ["Rigger", "North", "Big Build", 75, 55, ["2"]]]);
    expect(totalOf(rows)).toMatchObject({ workers: 1, days: 1, hours: 10, claimed: 175, pay: 110, difference: 65, missing: 0 });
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
    expect(rows.map((r) => [r.worker, r.problems])).toEqual([["Worker a", ["client"]], ["Worker a", ["rate"]], ["Worker a", ["hours"]], ["Worker b", ["pay"]]]);
    expect(totalOf(rows)).toMatchObject({ claimed: 0, pay: 0, difference: 0, missing: 4, days: 4, hours: 24 });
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
