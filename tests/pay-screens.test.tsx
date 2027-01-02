// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AccessProvider } from "@/components/admin/access";
import { LeaveList } from "@/components/admin/leave";
import { PayRulesManager } from "@/components/admin/pay-rules-manager";
import { PayTry } from "@/components/admin/pay-try";
import { WorkerPayManager } from "@/components/admin/worker-pay-manager";
import { MyLeave } from "@/components/worker/my-leave";
import type { LeaveRow, PayItem } from "@/lib/database.types";
import type { LeaveCheck } from "@/lib/leave-balance";
import { NEW_LINES, NEW_SETTINGS } from "@/lib/pay";
import type { PayListWorker } from "@/lib/pay-data";
import type { PaySet } from "@/lib/pay-excel";

const a = vi.hoisted(() => {
  const ok = () => vi.fn(async () => ({ ok: true, data: "Saved" }));
  return { savePayRules: ok(), saveWorkerPay: ok(), swapRestDay: ok(), setPayRulesActive: ok(), deletePayRules: ok(), deletePayItem: ok(), deleteWorkerPay: ok(), decideLeave: ok(), getLeaveCheck: vi.fn() };
});
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/pay", useRouter: () => ({ refresh: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/app/admin/pay-actions", () => a);
vi.mock("@/app/admin/log-actions", () => ({ recordExport: vi.fn() }));
vi.mock("@/app/admin/actions", () => ({ decideLeave: a.decideLeave, getLeaveCheck: a.getLeaveCheck, getLeavePhotoViews: vi.fn() }));
vi.mock("@/app/worker/actions", () => ({ askForLeave: vi.fn(), withdrawLeave: vi.fn() }));
beforeEach(() => void vi.clearAllMocks());
afterEach(cleanup);

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const TODAY = "2027-01-15";
const REST = { name: "Rest day", when: "Rest day", from: 0, to: null, pays: "times", value: 2, floor: 2, own: "Rest day" } as const;
const HOLIDAY = { ...REST, name: "Public holiday worked", when: "Public holiday", own: "Public holiday" } as const;
const sets: PaySet[] = [{ id: uuid(1), name: "Hourly workers", note: null, basis: "hour", is_active: true, created_at: "", versions: [{ id: uuid(9), set_id: uuid(1), from_date: "2026-12-01", settings: NEW_SETTINGS, lines: [...NEW_LINES, REST, HOLIDAY], saved_by_name: null, saved_at: "" }] }];
const items: PayItem[] = [{ id: uuid(5), name: "Transport", kind: "allowance", unit: "day", reduces: false, is_active: true, created_at: "" }];
const worker = (n: number, name: string, rate?: number): PayListWorker => ({
  id: uuid(n), worker_code: `W${n}`, full_name: name, trade: null, is_active: true, named_employer: null, payout_company: null, leave: null,
  pays: rate ? [{ id: uuid(n + 50), worker_id: uuid(n), from_date: "2027-01-01", set_id: uuid(1), rate, own: {}, items: {}, min_hours: null, rest_day: null, cpf: false, group_id: null, saved_by_name: null, saved_at: "" }] : [],
});
const type = (label: string | RegExp, value: string, within_: ReturnType<typeof within> | typeof screen = screen) => fireEvent.change(within_.getByLabelText(label), { target: { value } });
const submit = () => fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);

it("saves changed rules from the next month, and asks why when they look too low", async () => {
  render(<PayRulesManager sets={sets} items={items} today={TODAY} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit Hourly workers" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.queryByLabelText("Reason for saving it anyway")).toBeNull();
  type("Amount", "1.25", within(dialog.getByRole("group", { name: "Overtime" })));
  expect(dialog.getByText(/^Normal day: 9 hours of work pays 9.25/)).toBeTruthy();
  type("Reason for saving it anyway", "Agreed", dialog);
  submit();
  await waitFor(() => expect(a.savePayRules).toHaveBeenCalled());
  expect(a.savePayRules.mock.calls[0]).toMatchObject([{ items: [], from: "2027-02-01", reason: "Agreed", sets: [{ id: uuid(1), name: "Hourly workers", settings: NEW_SETTINGS, lines: [{}, { value: 1.25, to: null }, {}, {}] }] }]);
});

it("says what is wrong instead of saving rules that pay hours twice", () => {
  render(<PayRulesManager sets={sets} items={items} today={TODAY} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit Hourly workers" }));
  type("After hours", "6", within(screen.getByRole("group", { name: "Overtime" })));
  submit();
  expect(screen.getByText("Overtime: Normal time and Overtime both pay for some of the same hours.")).toBeTruthy();
  expect(a.savePayRules).not.toHaveBeenCalled();
});

it("shows rules without any way to change them to an admin of some companies", () => {
  render(<AccessProvider value={{ allCompanies: false, companies: ["Alpha"] }}><PayRulesManager sets={sets} items={items} today={TODAY} /></AccessProvider>);
  expect(screen.getByRole("cell", { name: "1.5x rate" })).toBeTruthy();
  expect(screen.getAllByRole("button").map((b) => b.textContent?.trim())).toEqual(["Download Excel"]);
});

it("sets the pay and the start of a worker", async () => {
  render(<WorkerPayManager workers={[worker(20, "Test One"), worker(21, "Test Two", 12)]} sets={sets} items={items} today={TODAY} search="" />);
  expect(screen.getByRole("status").textContent).toMatch(/^2 of 2 workers shown/);
  fireEvent.click(screen.getByRole("button", { name: "Edit the pay of Test One" }));
  type("Rule set", uuid(1), within(screen.getByRole("dialog")));
  type("Dollars an hour", "13.5");
  type("Transport", "4");
  type("Started work on", "2026-06-15");
  submit();
  await waitFor(() => expect(a.saveWorkerPay).toHaveBeenCalled());
  expect(a.saveWorkerPay.mock.calls[0]).toMatchObject([[{ worker_id: uuid(20), pay: { from_date: "2027-01-01", set_id: uuid(1), rate: 13.5, items: { [uuid(5)]: 4 } }, leave: { joined_on: "2026-06-15", opening_year: 2027, carried: 0 } }], ""]);
});

it("moves the rest day of ticked workers, but only from their own rest day", async () => {
  render(<WorkerPayManager workers={[worker(21, "Test Two", 12)]} sets={sets} items={items} today={TODAY} search="" />);
  fireEvent.click(screen.getByRole("checkbox", { name: "Tick Test Two" }));
  fireEvent.click(screen.getByRole("button", { name: "Move a rest day (1)" }));
  type("Rest day to move", "2027-01-18");
  expect(screen.getByText(/^Monday is not the rest day of Test Two/)).toBeTruthy();
  type("Rest day to move", "2027-01-17");
  type("They rest on", "2027-01-16");
  submit();
  await waitFor(() => expect(a.swapRestDay).toHaveBeenCalledWith([uuid(21)], "2027-01-17", "2027-01-16"));
});

it("tries a month of pay, where holidays and rest days count as such", () => {
  render(<PayTry sets={sets} items={items} workers={[worker(21, "Test Two", 12)]} holidays={["2027-02-08"]} swaps={[]} month="2027-02" />);
  const pay = within(screen.getByRole("region", { name: "Pay" }));
  // February 2027: 4 Sundays, 1 holiday, 19 days of 8 hours and 4 Saturdays of 4 hours at $10, and the holiday paid as 8 hours.
  expect(pay.getByText("168 h × $10.00")).toBeTruthy();
  expect(pay.getByText("Total pay").nextSibling?.textContent).toBe("$1,760.00");
  type("Hours on Sun 7 Feb", "3");
  expect(pay.getByText("Topped up to 2 days of pay").parentElement?.nextSibling?.textContent).toBe("$100.00");
  type("Worker", uuid(21));
  expect(pay.getByText("168 h × $12.00")).toBeTruthy();
});

const leave = (l: Partial<LeaveRow>): LeaveRow => ({
  id: "l1", worker_id: "w", worker_code: "W1", worker_name: "Test One", trade: null, named_employer: null, payout_company: null, packages: [], sub_packages: [], kind: "Annual leave", from_date: "2027-03-01", to_date: "2027-03-06",
  note: null, photo_path: null, photo_deleted_at: null, status: "Pending", decided_at: null, decided_by: null, decided_by_name: null, decision_note: null, unpaid_days: 0, created_at: "2027-01-01T00:00:00Z", ...l,
});
const review = async (l: Partial<LeaveRow>, check: LeaveCheck | null) => {
  a.getLeaveCheck.mockResolvedValue(check);
  render(<LeaveList requests={[leave(l)]} />);
  fireEvent.click(screen.getByRole("button", { name: /^Review/ }));
  await waitFor(() => expect(screen.queryByText("Checking the balance…")).toBeNull());
};
it("warns before approving more leave than there is, and proposes the rest as unpaid", async () => {
  await review({}, { days: 6, left: 4, over: 2, from: null });
  expect(screen.getByText("2 days are more than they have left.")).toBeTruthy();
  expect((screen.getByLabelText("Unpaid days") as HTMLInputElement).value).toBe("2");
  submit();
  await waitFor(() => expect(a.decideLeave).toHaveBeenCalledWith({ id: "l1", approve: true, note: "", unpaid: 2 }));
});
it("has no answer ready for Other, and none needed for leave within the balance", async () => {
  await review({ kind: "Other" }, { days: 6, left: null, over: 0, from: null });
  expect((screen.getByLabelText("Is this leave paid?") as HTMLSelectElement).value).toBe("");
  cleanup();
  await review({ kind: "MC" }, { days: 2, left: 14, over: 0, from: null });
  submit();
  await waitFor(() => expect(a.decideLeave).toHaveBeenCalledWith({ id: "l1", approve: true, note: "", unpaid: 0 }));
});

it("shows a worker what they have left, and never money", () => {
  const balance = { year: 2027, annual: { days: 7, carried: 0, taken: 0, left: 7, from: "2027-04-01" }, sick: { days: 5, taken: 4, left: 1 }, hospital: { days: 15, taken: 4, left: 11 } };
  render(<MyLeave balance={balance} requests={[]} earliest="2026-11-26" latest="2027-12-26" />);
  const box = screen.getByRole("region", { name: "Paid leave you have left in 2027" });
  expect([...box.querySelectorAll("dd")].map((d) => d.textContent)).toEqual(["From 1 Apr 2027", "1 day", "11 days"]);
  expect(box.textContent).not.toContain("$");
});
