// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AccessProvider } from "@/components/admin/access";
import { MonthStatus } from "@/components/admin/month-status";
import type { MonthState } from "@/lib/database.types";

const actions = vi.hoisted(() => ({ keepMonth: vi.fn(async () => ({ ok: true })), moveMonth: vi.fn(async () => ({ ok: true })), undoMonth: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/app/admin/month-actions", () => actions);
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const ID = "a0000000-0000-4000-8000-000000000001";
const state = (more: Partial<MonthState>): MonthState => ({ id: ID, kind: "claim", month: "2026-12-01", sheet_id: ID, company_id: null, status: "Submitted", amount: 2000, certified: null, paid_on: null, steps: [{ status: "Submitted", by: "Ola Office", at: "2027-01-03T02:00:00Z", amount: 2000, note: "Invoice 12" }], ...more });
const show = (more: Partial<React.ComponentProps<typeof MonthStatus>>, superAdmin = false, allCompanies = true) =>
  render(<AccessProvider value={{ allCompanies, companies: [], superAdmin }}><MonthStatus kind="claim" refId={ID} name="BB-01" month="2026-12" until="2026-12-31" state={undefined} now={2000} kept={null} missing={[]} {...more} /></AccessProvider>);
const click = (name: string) => act(async () => void fireEvent.click(screen.getAllByRole("button", { name }).at(-1)!));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

it("submits what is on the screen, and says what stays out", async () => {
  show({ missing: ["2 worked days without settled hours"] });
  await click("Mark as submitted");
  expect(screen.getByRole("alert").textContent).toMatch(/2 worked days without settled hours/);
  type("Note", "Invoice 12");
  await click("Mark as submitted");
  expect(actions.keepMonth).toHaveBeenCalledWith({ kind: "claim", ref: ID, month: "2026-12", seen: 2000, note: "Invoice 12" });
});

it("waits for the end of the month", () => {
  show({ until: "2026-12-20" });
  expect(screen.getByRole("button", { name: "Mark as submitted" })).toHaveProperty("disabled", true);
  expect(screen.getByText(/once December 2026 is over/)).toBeTruthy();
});

it("takes the certified amount, and says how much is missing and what has changed since", async () => {
  const { unmount } = show({ state: state({}), kept: 2000, now: 2100 });
  expect(screen.getByText(/Submitted by Ola Office.*\$2,000\.00\. Invoice 12/)).toBeTruthy();
  expect(screen.getByText(/it would be \$2,100\.00, \$100\.00 more/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Open again" })).toBeNull();
  await click("Enter the certified amount");
  type("Certified before GST ($)", "1,800.50");
  await click("Save");
  expect(actions.moveMonth).toHaveBeenCalledWith({ id: ID, status: "Certified", amount: 1800.5, note: "" });
  unmount();
  show({ state: state({ status: "Certified", certified: 1800.5 }), kept: 2000 });
  expect(screen.getByText(/certified \$199\.50 less than was claimed/)).toBeTruthy();
});

it("leaves approving and taking back to a Super Admin", async () => {
  const pay = { kind: "pay", refId: null, name: "the own workers' pay" } as const;
  const { unmount } = show(pay);
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  unmount();
  show({ ...pay, kept: 2000, state: state({ kind: "pay", sheet_id: null, status: "Approved", amount: null, steps: [] }) }, true);
  await click("Open again");
  type("Reason", "A day was missing");
  await click("Open again");
  expect(actions.undoMonth).toHaveBeenCalledWith({ id: ID, status: "Approved", reason: "A day was missing" });
});

it("only shows the status to a Payroll admin of some companies", () => {
  show({ kind: "pay", refId: null, kept: 2000, state: state({ kind: "pay", sheet_id: null, status: "Approved", amount: null, steps: [] }) }, false, false);
  expect(screen.queryAllByRole("button")).toEqual([]);
  expect(screen.getByText("Approved")).toBeTruthy();
});
