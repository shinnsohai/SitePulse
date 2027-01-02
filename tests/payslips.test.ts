import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import type { ReportRow } from "@/lib/claims";
import { daySheet, daySheetsPdf, priceWords } from "@/lib/day-sheets";
import type { LeaveBalance } from "@/lib/leave-balance";
import type { MonthRow } from "@/lib/monthly-pay";
import { type PayslipFacts, payslipOf, payslipsPdf, timeRows } from "@/lib/payslip";

const pay = (more: Partial<MonthRow> = {}): MonthRow => ({
  id: "a", code: "W001", name: "Worker One", trade: "Welder", named_employer: "Alpha", payout_company: "Beta", pay: "Hourly workers, $10.00 an hour", group: "Dormitory", cpf: false, joined: "2026-12-07", lastDay: null,
  hours: { nt: 160, ot: 20, bonus: 5, other: 0 }, days: { worked: 20, sundays: 1, holidays: 0, annual: 1, sick: 0, otherLeave: 0, unpaidLeave: 0, course: 0, downtime: 0 }, absent: ["2026-12-09"], unsettled: 0,
  earnings: [{ name: "Normal time", sum: "160 h × $10.00", amount: 1600 }], additions: [{ name: "Transport", sum: "20 days × $2.00", amount: 40 }], deductions: [{ name: "Advance", sum: "Agreed", amount: -100 }],
  costs: [{ name: "Levy", sum: "secret levy", amount: 777 }], gross: 1640, taken: 100, net: 1540, cost: 777, total: 2417, adjustments: [], loans: [], warnings: ["secret warning"], ...more,
});
const balance = { annual: { earned: 7, taken: 1, left: 6, from: null }, sick: { entitled: 14, taken: 0, left: 14 }, hospital: { entitled: 46, taken: 0, left: -1 } } as unknown as LeaveBalance;
const facts = (more: Partial<PayslipFacts> = {}): PayslipFacts => ({
  month: "2026-12", companies: [{ name: "Alpha", legal_name: "Alpha Builders Pte. Ltd." }, { name: "Beta", legal_name: null }],
  fins: new Map([["a", "G1234567X"]]), leave: new Map([["a", balance]]), approved: new Set(["a"]), ...more,
});

describe("a payslip", () => {
  const { slip, holds } = payslipOf(pay(), facts());
  it("names the work permit company as the employer, and who pays", () => expect(slip).toMatchObject({ employer: "Alpha Builders Pte. Ltd.", paidBy: "Beta", company: "Alpha", from: "2026-12-07", to: "2026-12-31", net: 1540, leave: { annual: 6, sick: 14, hospital: 0 } }));
  it("is ready when nothing is missing", () => expect(holds).toEqual([]));
  it("never has what the worker costs, or the whole FIN", () => {
    const all = JSON.stringify(slip);
    for (const word of ["Levy", "levy", "777", "2417", "Dormitory", "warning", "G1234567X"]) expect(all).not.toContain(word);
    expect(slip.fin).toMatch(/567X$/);
  });
  it("has one company when it pays too, and the payout company for a citizen", () => {
    expect(payslipOf(pay({ payout_company: "Alpha" }), facts()).slip.paidBy).toBeNull();
    expect(payslipOf(pay({ named_employer: null }), facts()).slip).toMatchObject({ employer: "Beta", paidBy: null });
  });
  it.each([
    ["No pay set", pay({ pay: "", gross: 0, net: 0, taken: 0 }), {}],
    ["Hours not settled", pay({ unsettled: 2 }), {}],
    ["Timecard not approved", pay(), { approved: new Set<string>() }],
    ["No company", pay({ named_employer: null, payout_company: null }), {}],
    ["CPF not entered", pay({ cpf: true }), {}],
    ["More is taken off than earned", pay({ net: -20 }), {}],
    ["Nothing to pay", pay({ gross: 0, taken: 0, net: 0 }), {}],
    ["The worker is deleted", pay(), { fins: new Map() }],
  ])("is held back: %s", (reason, row, more) => expect(payslipOf(row, facts(more)).holds).toEqual([reason]));
  it("needs no timecard from someone who did not work", () => expect(payslipOf(pay({ days: { ...pay().days, worked: 0 } }), facts({ approved: new Set() })).holds).toEqual([]));
  it("lists all hours worked, and only the days that there are", () =>
    expect(timeRows(slip)).toEqual([["Days worked", "20"], ["Hours worked", "185"], ["Worked on rest days", "1"], ["Annual leave", "1"], ["Absent", "1"]]));
  it("becomes a PDF with a page for each worker, also with names that the font does not have", async () => {
    const pdf = await PDFDocument.load(await payslipsPdf([{ slip, paidOn: "2027-01-07" }, { slip: { ...slip, name: "陈伟 ".repeat(40), earnings: Array.from({ length: 50 }, () => slip.earnings[0]) }, paidOn: null, draft: true, logo: new Uint8Array([1, 2, 3]) }]));
    expect(pdf.getTitle()).toBe("Payslips, December 2026");
    expect(pdf.getPageCount()).toBeGreaterThan(2);
  });
});

describe("the boss's version", () => {
  const day = (more: Partial<ReportRow>): ReportRow => ({
    key: "k", day: "2026-12-08", workerId: "a", code: "W001", worker: "Worker One", company: "Beta", site: "North", package: "P1", role: "Welder", client: "Big Build", sheet: "BB-01", off: null, hours: { nt: 8, ot: 2, bonus: 0, other: 0 },
    parts: [{ kind: "normal", why: "", times: 1, qty: 1, hours: 8, price: 144, amount: 144 }, { kind: "ot", why: "", times: 1, qty: 2, hours: 2, price: 18, amount: 36 }], claimed: 180, pay: 110, sub: 0, cost: 20, problems: [], logs: [], ...more,
  });
  const rows = [day({ day: "2026-12-10", site: "South", package: "P2", role: "Rigger", client: "Other Co", sheet: "OC-02", claimed: null, parts: [], problems: ["price"] }), day({}), day({ day: "2026-12-09", off: "MC", site: "", package: "", role: "", client: "", sheet: "", hours: { nt: 0, ot: 0, bonus: 0, other: 0 }, parts: [], claimed: 0, pay: 80, cost: 20 })];
  it("has every day in order, with its place, role, client and price, and no total for what is missing", () => {
    const { days, total, missing, packages } = daySheet(rows);
    expect(days[0]).toEqual([expect.stringContaining("8 Dec"), "North", "P1", "Welder", "Big Build", "BB-01", "10", "1 × $144.00 + 2 h × $18.00", "$180.00", "$110.00", "$20.00", "$50.00"]);
    expect(days[1].slice(1, 3)).toEqual(["MC", null]);
    expect(days[2].slice(1)).toEqual(["South", "P2", "Rigger", "Other Co", "OC-02", "10", "", "-", "$110.00", "$20.00", "-"]);
    expect(total.slice(-4)).toEqual(["$180.00", "$190.00", "$40.00", "-$50.00"]);
    expect(missing).toEqual(["Role has no price: 1 row"]);
    expect(packages.map((p) => p[0]).sort()).toEqual(["P1", "P2"]);
  });
  it("writes a day of a monthly price as a share of the month", () => expect(priceWords({ parts: [{ kind: "normal", why: "", times: 1, qty: 1 / 26, hours: 8, price: 2730, amount: 105 }] })).toBe("$2,730.00 ÷ 26"));
  it("becomes a PDF with a part for each worker, also one without days", async () => {
    const { slip } = payslipOf(pay(), facts());
    expect((await PDFDocument.load(await daySheetsPdf("2026-12", [{ slip, rows }, { slip, rows: [] }]))).getPageCount()).toBe(2);
  });
});
