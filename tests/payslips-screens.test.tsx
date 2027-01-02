// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AccessProvider } from "@/components/admin/access";
import { Payslips } from "@/components/admin/payslips";
import { MyPayslips } from "@/components/worker/my-payslips";
import type { MonthState } from "@/lib/database.types";
import { LanguageProvider } from "@/lib/i18n/client";
import { PHRASES } from "@/lib/i18n/phrases";
import type { Payslip } from "@/lib/payslip";
import type { ShownSlip } from "@/lib/payslip-data";

const actions = vi.hoisted(() => ({ showPayslips: vi.fn(async () => ({ ok: true })), hidePayslips: vi.fn(async () => ({ ok: true })), workerDays: vi.fn() }));
vi.mock("@/app/admin/payslip-actions", () => actions);
vi.mock("@/app/admin/log-actions", () => ({ recordExport: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/pay/payslips", useRouter: () => ({ refresh: () => {}, push: () => {} }), useSearchParams: () => new URLSearchParams() }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const ID = "a0000000-0000-4000-8000-000000000001";
const slip = (more: Partial<Payslip> = {}): Payslip => ({
  id: "1", month: "2026-12", employer: "Alpha Builders", paidBy: "Beta", company: "Alpha", name: "Worker One", code: "W001", fin: "•••••567X", trade: "Welder", pay: "Hourly workers, $10.00 an hour", from: "2026-12-01", to: "2026-12-31",
  hours: { nt: 160, ot: 10, bonus: 0, other: 0 }, days: { worked: 20, sundays: 0, holidays: 0, annual: 0, sick: 0, otherLeave: 0, unpaidLeave: 0, course: 0, downtime: 0, absent: 0 },
  earnings: [{ name: "Normal time", sum: "160 h × $10.00", amount: 1600 }], additions: [], deductions: [{ name: "Advance", sum: "Agreed", amount: -100 }], gross: 1600, taken: 100, net: 1500, leave: { annual: 1, sick: 14, hospital: 46 }, ...more,
});
const state = { id: ID, kind: "pay", month: "2026-12-01", status: "Approved", paid_on: null, steps: [] } as unknown as MonthState;
const slips: ShownSlip[] = [{ slip: slip(), holds: [], shownAt: null }, { slip: slip({ id: "2", code: "W002", name: "Worker Two" }), holds: ["Timecard not approved"], shownAt: null }, { slip: slip({ id: "3", code: "W003", name: "Worker Three" }), holds: [], shownAt: "2027-01-02T00:00:00Z" }];
const show = (access: { allCompanies: boolean; superAdmin: boolean }, pay: MonthState | undefined = state) =>
  render(<AccessProvider value={{ companies: [], ...access } as never}><Payslips month="2026-12" until="2026-12-31" state={pay} slips={slips} logos={{}} /></AccessProvider>);
const click = (name: string) => act(async () => void fireEvent.click(screen.getAllByRole("button", { name }).at(-1)!));

it("shows the ready payslips to workers, and says how many stay back", async () => {
  show({ allCompanies: true, superAdmin: true });
  expect(screen.getByText("Held back: Timecard not approved")).toBeTruthy();
  await click("Show to workers");
  expect(screen.getByRole("alert").textContent).toMatch(/1 payslip stays back/);
  await click("Show to workers");
  expect(actions.showPayslips).toHaveBeenCalledWith({ month: "2026-12", seen: 1 });
});

it("hides them again with a reason", async () => {
  show({ allCompanies: true, superAdmin: true });
  await click("Hide from workers");
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Only a test" } });
  await click("Hide from workers");
  expect(actions.hidePayslips).toHaveBeenCalledWith({ state: ID, reason: "Only a test" });
});

it("cannot show a draft, and gives the internal file only to admins of all companies", () => {
  const { unmount } = show({ allCompanies: true, superAdmin: true }, null as never);
  expect(screen.getByRole("button", { name: "Show to workers" })).toHaveProperty("disabled", true);
  expect(screen.getByText(/These are drafts/)).toBeTruthy();
  unmount();
  show({ allCompanies: false, superAdmin: false });
  expect(screen.queryByRole("button", { name: "Show to workers" })).toBeNull();
  expect(screen.queryByText(/day by day/i)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Worker One" }));
  expect(within(screen.getByRole("dialog")).queryByText(/day by day/i)).toBeNull();
  expect(within(screen.getByRole("dialog")).getByText("$1,500.00")).toBeTruthy();
});

it("shows a worker their own, in their language, with a link to the PDF", () => {
  const phrases = Object.fromEntries(Object.entries(PHRASES).map(([k, p]) => [k, p.zh]));
  const { rerender } = render(<LanguageProvider language="zh" phrases={phrases}><MyPayslips payslips={[{ id: ID, slip: slip(), paidOn: "2027-01-07" }, { id: "older", slip: slip({ month: "2026-11", net: 999 }), paidOn: null }]} /></LanguageProvider>);
  expect(screen.getByText("$1,500.00")).toBeTruthy();
  expect(screen.getByText("2027年1月7日 已支付")).toBeTruthy();
  expect(screen.getByText("预支")).toBeTruthy();
  expect(screen.getByRole("link").getAttribute("href")).toBe(`/worker/payslips/${ID}/pdf`);
  fireEvent.change(screen.getByLabelText("月份"), { target: { value: "older" } });
  expect(screen.getByText("$999.00")).toBeTruthy();
  rerender(<LanguageProvider language="en" phrases={{}}><MyPayslips payslips={[]} /></LanguageProvider>);
  expect(screen.getByText("You have no payslips yet.")).toBeTruthy();
});
