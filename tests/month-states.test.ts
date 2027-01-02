import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { bossPdf, bossTables } from "@/lib/boss-pdf";
import { type LiveRow, totalOf } from "@/lib/claims";
import type { MonthState } from "@/lib/database.types";
import { keptRows, shortBy, withKept } from "@/lib/month-states";
import { moneyMonth, monthSteps, shortfall, stepCounts } from "@/lib/money";
import type { MonthRow } from "@/lib/monthly-pay";
import { officeSheets } from "@/lib/office-excel";

const row = (more: Partial<LiveRow>): LiveRow => ({
  key: "a 2026-12-01 0", day: "2026-12-01", workerId: "a", code: "W001", worker: "Worker One", company: "Alpha", site: "North", package: "P1", role: "Welder", client: "Big Build", sheet: "BB-01", sheetId: "s1", subId: null,
  off: null, hours: { nt: 8, ot: 2, bonus: 0, other: 0 }, parts: [{ kind: "normal", why: "", times: 1, qty: 8, hours: 8, price: 20, amount: 160 }, { kind: "ot", why: "", times: 1, qty: 2, hours: 2, price: 20, amount: 40 }],
  claimed: 200, pay: 110, sub: 0, cost: 20, problems: [], logs: ["1"], ...more,
});
const state = (more: Partial<MonthState>): MonthState => ({ id: "x", kind: "claim", month: "2026-12-01", sheet_id: "s1", company_id: null, status: "Submitted", amount: 300, certified: null, paid_on: null, steps: [], ...more });
const second = row({ key: "a 2026-12-02 0", day: "2026-12-02", claimed: 100, parts: [], pay: 80 });
const claim = state({});

describe("the kept figures", () => {
  const kept = keptRows([row({}), second, row({ key: "b", sheetId: "s2", claimed: 999 })], claim);
  it("are only those of the claim", () => expect(kept.map((r) => [r.key, r.claimed, r.pay])).toEqual([["a 2026-12-01 0", 200, undefined], ["a 2026-12-02 0", 100, undefined]]));

  it("stay when a price changes, while the pay follows its own status", () => {
    const now = [row({ claimed: 250, pay: 130 }), second];
    const rows = withKept(now, [{ state: claim, rows: kept }]);
    expect(totalOf(rows)).toMatchObject({ claimed: 300, pay: 210, missing: 0 });
    expect(rows[0]).not.toHaveProperty("sheetId");
  });
  it("count what the client certified, in the same parts", () => {
    const rows = withKept([row({}), second], [{ state: state({ certified: 240 }), rows: kept }]);
    expect(rows.map((r) => Math.round(r.claimed!))).toEqual([160, 80]);
    expect(shortBy(state({ certified: 240 }))).toBe(60);
  });
  it("leave out a day that came later, and keep a day that has gone", () => {
    const later = row({ key: "a 2026-12-03 0", day: "2026-12-03" });
    const rows = withKept([later, row({ role: "Rigger" }), second], [{ state: claim, rows: kept }]);
    expect(rows.map((r) => [r.day, r.role, r.off, r.claimed])).toEqual([["2026-12-03", "Welder", null, 0], ["2026-12-01", "Rigger", null, 0], ["2026-12-02", "Welder", null, 100], ["2026-12-01", "Welder", "Changed after it was kept", 200]]);
    // The day is not counted twice.
    expect(totalOf(rows)).toMatchObject({ claimed: 300, days: 3, hours: 30 });
  });
  it("settle what was not claimed, but not pay that is missing", () => {
    const open = row({ claimed: null, pay: null, parts: [], problems: ["price", "pay"] });
    expect(withKept([open], [{ state: claim, rows: [] }])[0]).toMatchObject({ claimed: 0, pay: null, problems: ["pay"] });
    const pay = state({ kind: "pay", sheet_id: null, status: "Approved", amount: null });
    expect(withKept([open], [{ state: claim, rows: [] }, { state: pay, rows: keptRows([open], pay) }])[0]).toMatchObject({ claimed: 0, pay: null, cost: 20, problems: ["pay"] });
    // Set after the approval: nothing was paid by this month, which the page of the pay points out.
    expect(withKept([row({ cost: 30 })], [{ state: pay, rows: keptRows([open], pay) }])[0]).toMatchObject({ pay: 0, cost: 20, problems: [] });
  });
  it("go for a subcontractor by its own workers", () => {
    const sub = state({ kind: "sub", sheet_id: null, company_id: "c1", status: "Approved", amount: 90 });
    const theirs = row({ key: "d", workerId: "d", subId: "c1", pay: 0, sub: 90 });
    const rows = withKept([row({}), { ...theirs, sub: 120 }], [{ state: sub, rows: keptRows([row({}), theirs], sub) }]);
    expect(rows.map((r) => r.sub)).toEqual([0, 90]);
  });
});

const rows = withKept([row({}), second, row({ key: "f", workerId: "", code: "", worker: "Bins", off: "Monthly charge", hours: { nt: 0, ot: 0, bonus: 0, other: 0 }, parts: [], claimed: 50, pay: 0, cost: 0 }), row({ key: "d", workerId: "d", code: "W009", worker: "Worker Nine", company: "Delta Works", subId: "c1", pay: 0, sub: 90, cost: 0 })], []);
const now = moneyMonth(rows, ["2026-12-01", "2026-12-02"], "2026-12-02");
const steps = monthSteps([state({ status: "Certified", certified: 240 })], now, [{ id: "s1", name: "BB-01" }, { id: "s2", name: "Empty" }], [{ id: "c1", name: "Delta Works" }], rows);

it("says where each claim and subcontractor is, without drafts that have no money", () => {
  expect(steps.claims).toEqual([{ name: "BB-01", status: "Certified", amount: 300, certified: 240 }]);
  expect([stepCounts(steps.claims), stepCounts(steps.subs), steps.pay.status, shortfall(steps.claims)]).toEqual(["1 Certified", "1 Draft", "Draft", 60]);
});

it("makes a PDF for the boss, also with names and lists that are long", async () => {
  const before = { until: "2026-11-30", total: totalOf([row({ claimed: 1000 })]) };
  const [month, claims] = bossTables({ now, before, steps });
  expect(month.rows[0]).toEqual(["Claimed from clients", "$550.00", "$1,000.00", "-$450.00"]);
  expect(claims.rows).toEqual([["BB-01", "Certified", "$300.00", "$240.00", "$60.00"]]);
  const many = Array.from({ length: 60 }, (_, i) => ({ ...now.by.package[0], name: `Package ${i} 建筑 ${"long ".repeat(30)}` }));
  const file = await bossPdf({ month: "2026-12", until: "2026-12-31", now: { ...now, by: { ...now.by, package: many, company: many } }, before, steps, missing: ["packages without a claim sheet: P-9"], today: "2027-01-02" });
  const pdf = await PDFDocument.load(file);
  expect(pdf.getTitle()).toBe("Money report, December 2026");
  expect(pdf.getPageCount()).toBe(2);
});

it("gives the office one row for each worker that adds up to the page", () => {
  const pay = {
    id: "a", code: "W001", name: "Worker One", trade: "Welder", named_employer: "Alpha", payout_company: "Alpha", pay: "Hourly, $10.00 an hour", group: "Dormitory", cpf: true, joined: "2026-12-01", lastDay: null,
    hours: { nt: 16, ot: 4, bonus: 0, other: 0 }, days: { worked: 2, sundays: 0, holidays: 0, annual: 0, sick: 1, otherLeave: 0, unpaidLeave: 0, course: 0, downtime: 0 }, absent: [], unsettled: 0,
    earnings: [{ name: "Normal time", sum: "", amount: 160 }], additions: [{ name: "Transport", sum: "", amount: 10 }, { name: "Addition", sum: "", amount: 20 }], deductions: [], costs: [], gross: 190, taken: 95, net: 95, cost: 40, total: 230,
    adjustments: [{ kind: "Addition", amount: 20 }, { kind: "Advance", amount: 30 }, { kind: "Penalty", amount: 5 }, { kind: "CPF", amount: 40 }], loans: [{ now: 15 }], warnings: [],
  } as unknown as MonthRow;
  const person = (id: string, code: string, name: string, company: string) => ({ id, worker_code: code, full_name: name, trade: "Welder", fin: "G1234567X", named_employer: company, payout_company: company });
  const [workers, packages, hours, status] = officeSheets({
    month: "2026-12", until: "2026-12-31", rows, pay: [pay], people: [person("a", "W001", "Worker One", "Alpha"), person("d", "W009", "Worker Nine", "Delta Works")], holidays: new Set(["2026-12-02"]),
    states: [state({ status: "Certified", certified: 240 })], names: new Map([["s1", "BB-01"]]),
  });
  const [head, one, nine, bins, total] = workers.data;
  const of = (line: typeof head, ...names: string[]) => names.map((n) => { expect(head).toContain(n); return line[head.indexOf(n)]; });
  expect(workers.data).toHaveLength(5);
  expect(of(one, "S/No", "FIN", "Packages", "Claimed", "Earned", "Allowances", "Other additions", "Total before deductions", "Advances and loans", "Penalties", "CPF, worker's share", "Other deductions", "To pay", "Total cost", "Monday to Friday", "Public holidays", "MC")).toEqual([1, "G1234567X", "P1", 300, 160, 10, 20, 190, 45, 5, 40, 5, 95, 230, 1, 1, 1]);
  expect(of(nine, "S/No", "Name", "Normal hours claimed", "Earned", "Subcontractor gets", "Total cost")).toEqual([2, "Worker Nine", 8, null, 90, 90]);
  expect(of(bins, "S/No", "Name", "Claimed")).toEqual([null, "Bins", 50]);
  expect(of(total, "Name", "Claimed", "Margin")).toEqual(["Total", now.total.claimed, now.total.difference]);
  // The second day has no parts, so its hours are not known.
  expect(of(one, "Normal hours claimed")).toEqual([null]);
  // Two workers, the bins, and a last row that is the same as the page.
  expect(packages.data).toHaveLength(5);
  const last = packages.data.at(-1)!;
  expect(["Claimed", "Workers' pay", "Margin"].map((n) => last[packages.data[0].indexOf(n)])).toEqual([now.total.claimed, now.total.pay, now.total.difference]);
  expect(hours.data[1].slice(0, 4)).toEqual(["W001", "Worker One", 10, 10]);
  expect(status.data[1].slice(0, 5)).toEqual(["Claim", "BB-01", "Certified", 300, 240]);
});
