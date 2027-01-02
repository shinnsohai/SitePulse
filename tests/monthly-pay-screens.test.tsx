// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AccessProvider } from "@/components/admin/access";
import { DayMarksDialog } from "@/components/admin/day-marks";
import { MonthlyPay } from "@/components/admin/monthly-pay";
import { PayRulesManager } from "@/components/admin/pay-rules-manager";
import type { PayItem } from "@/lib/database.types";
import type { MonthRow } from "@/lib/monthly-pay";

const actions = vi.hoisted(() => ({ saveAdjustment: vi.fn(async () => ({ ok: true })), saveLoan: vi.fn(async () => ({ ok: true })), setLastDay: vi.fn(async () => ({ ok: true })), saveCostGroup: vi.fn(async () => ({ ok: true })) }));
const markDays = vi.hoisted(() => vi.fn(async () => ({ ok: true, data: "1 day marked" })));
vi.mock("@/app/admin/month-actions", () => ({ keepMonth: vi.fn(), moveMonth: vi.fn(), undoMonth: vi.fn(), officeFile: vi.fn() }));
vi.mock("@/app/admin/pay-actions", () => actions);
vi.mock("@/app/admin/timecard-actions", () => ({ markDays }));
vi.mock("@/app/admin/log-actions", () => ({ recordExport: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/pay/month", useRouter: () => ({ refresh: () => {}, push: () => {} }), useSearchParams: () => new URLSearchParams() }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const row = (more: Partial<MonthRow>): MonthRow => ({
  id: "a0000000-0000-4000-8000-000000000001", code: "W001", name: "Worker One", trade: "Rigger", named_employer: null, payout_company: "Alpha", pay: "Hourly, $10.00 an hour", group: "", cpf: false, joined: null, lastDay: null,
  hours: { nt: 160, ot: 10, bonus: 0, other: 0 }, days: { worked: 20, sundays: 0, holidays: 0, annual: 0, sick: 1, otherLeave: 0, unpaidLeave: 0, course: 2, downtime: 0 }, absent: ["2026-12-07"], unsettled: 0,
  earnings: [{ name: "Normal time", sum: "160 h × $10.00", amount: 1600 }], additions: [], deductions: [], costs: [], gross: 1600, taken: 0, net: 1600, cost: 0, total: 1600, adjustments: [], loans: [], warnings: [], ...more,
});
const show = (rows: MonthRow[]) => render(<AccessProvider value={{ allCompanies: true, companies: [] } as never}><MonthlyPay month="2026-12" until="2026-12-31" rows={rows} ofSubs={3} search="" /></AccessProvider>);
const click = (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

it("lists who is not complete, and opens every line of a worker", async () => {
  show([row({}), row({ id: "a0000000-0000-4000-8000-000000000002", code: "W002", name: "Worker Two", pay: "", gross: 0, net: 0, total: 0, earnings: [] })]);
  expect(screen.getByText(/1 worker has no pay set/)).toBeTruthy();
  expect(screen.getByText(/3 workers of subcontractors are not listed/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Show"), { target: { value: "nopay" } });
  expect(screen.queryByText("Worker One")).toBeNull();
  fireEvent.change(screen.getByLabelText("Show"), { target: { value: "all" } });
  await click("Worker One");
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("160 h × $10.00")).toBeTruthy();
  expect(dialog.getByText(/20 days worked, 1 MC, 2 course/)).toBeTruthy();
});

it("saves an amount with its reason, a loan and the last day, and comes back to the worker", async () => {
  show([row({})]);
  await click("Worker One");
  await click("Add an amount");
  fireEvent.change(screen.getByLabelText("What it is"), { target: { value: "Penalty" } });
  expect(screen.getByText(/MOM does not list fines/)).toBeTruthy();
  type("Amount ($)", "1,050.50");
  type("Reason", "Lost harness");
  await click("Save");
  expect(actions.saveAdjustment).toHaveBeenCalledWith({ id: null, worker: row({}).id, month: "2026-12", kind: "Penalty", amount: 1050.5, reason: "Lost harness" });
  await click("Add a loan");
  type("Loan ($)", "600");
  type("Taken off each month ($)", "200");
  type("Reason", "Family");
  await click("Save");
  expect(actions.saveLoan).toHaveBeenCalledWith({ worker: row({}).id, amount: 600, monthly: 200, from: "2026-12", reason: "Family" });
  await click("Last day");
  type("Last day", "2026-12-20");
  await click("Save");
  expect(actions.setLastDay).toHaveBeenCalledWith(row({}).id, "2026-12-20");
});

it("marks a course for several workers, or takes it away", async () => {
  render(<DayMarksDialog workers={[{ id: "1", name: "One" }, { id: "2", name: "Two" }]} month="2026-12" onClose={() => {}} />);
  type("From", "2026-12-07");
  type("To", "2026-12-09");
  await click("Save");
  expect(markDays).toHaveBeenLastCalledWith(["1", "2"], "2026-12-07", "2026-12-09", "Course", "");
  fireEvent.click(screen.getByLabelText("Take the marks away instead"));
  await click("Save");
  expect(markDays).toHaveBeenLastCalledWith(["1", "2"], "2026-12-07", "2026-12-09", null, "");
});

it("adds a cost group from the company costs", async () => {
  const item = (id: string, name: string, kind: PayItem["kind"]): PayItem => ({ id, name, kind, unit: "month", reduces: false, is_active: true, created_at: "" });
  render(<AccessProvider value={{ allCompanies: true, companies: [] } as never}><PayRulesManager sets={[]} items={[item("i1", "Levy", "cost"), item("i2", "Housing", "allowance")]} today="2027-01-02" /></AccessProvider>);
  await click("Add a cost group");
  type("Name", "R1, dormitory");
  type("Levy ($)", "650");
  expect(screen.queryByLabelText("Housing ($)")).toBeNull();
  await click("Save");
  expect(actions.saveCostGroup).toHaveBeenCalledWith({ id: null, name: "R1, dormitory", from: "2026-12-01", items: { i1: 650 } });
});
