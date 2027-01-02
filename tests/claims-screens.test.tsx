// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AccessProvider } from "@/components/admin/access";
import { ClaimSheetsManager } from "@/components/admin/claim-sheets-manager";
import { CostReport } from "@/components/admin/cost-report";
import { MonthlyClaim } from "@/components/admin/monthly-claim";
import type { ReportRow } from "@/lib/claims";
import type { ClaimSetup } from "@/lib/claims-excel";

const a = vi.hoisted(() => {
  const ok = () => vi.fn(async () => ({ ok: true }));
  return { saveClaims: ok(), deleteClaimLine: ok(), deleteClaimSheet: ok(), deleteClient: ok(), setClaimRole: ok() };
});
vi.mock("@/app/admin/month-actions", () => ({ keepMonth: vi.fn(), moveMonth: vi.fn(), undoMonth: vi.fn(), officeFile: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/claims", useRouter: () => ({ refresh: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/app/admin/claim-actions", () => a);
vi.mock("@/app/admin/log-actions", () => ({ recordExport: vi.fn() }));
beforeEach(() => void vi.clearAllMocks());
afterEach(cleanup);

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const roles = [{ id: uuid(20), name: "Welder", is_active: true }, { id: uuid(21), name: "Rigger", is_active: true }];
const row = (n: number, more: Partial<ReportRow>): ReportRow => ({
  key: String(n), day: "2027-01-04", workerId: uuid(n), code: `W${n}`, worker: `Worker ${n}`, company: "Alpha", site: "North", package: "P-1", role: "Welder", client: "Big Build", sheet: "BB-01", parts: [], off: null,
  hours: { nt: 8, ot: 0, bonus: 0, other: 0 }, claimed: 200, pay: 80, sub: 0, cost: 20, problems: [], logs: [uuid(100 + n)], ...more,
});
const rows = [row(1, {}), row(2, { site: "South", claimed: 60 }), row(3, { claimed: null, problems: ["price"] })];
const tile = (name: string) => screen.getByText(name, { selector: "dt" }).nextElementSibling!.textContent;

it("adds up what is complete, says what is left out, and follows the filters and groups", () => {
  render(<CostReport rows={rows} month="2027-01" until="2027-01-04" roles={roles} search="" />);
  expect(tile("Claimed")).toContain("$260.00");
  expect(tile("Margin")).toContain("$60.00");
  expect(screen.getByText(/1 row of 3 is not in the money above/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Role has no price: 1" }));
  expect(screen.getAllByRole("row")).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Site" }));
  // The loss comes first. Opening a site shows its days.
  expect(screen.getAllByRole("row").slice(1).map((r) => r.textContent)).toEqual([expect.stringMatching(/^South.*-\$40\.00$/), expect.stringMatching(/^North.*\$100\.00$/)]);
  fireEvent.click(screen.getByRole("button", { name: "South" }));
  expect(tile("Claimed")).toContain("$60.00");
  expect(screen.getAllByRole("row")).toHaveLength(2);
});

it("changes the role claimed for one day", async () => {
  render(<CostReport rows={rows} month="2027-01" until="2027-01-04" roles={roles} search="Worker 1" />);
  fireEvent.click(screen.getByRole("button", { name: /^Change the role of Worker 1/ }));
  fireEvent.change(within(screen.getByRole("dialog")).getByLabelText("Role"), { target: { value: uuid(21) } });
  fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
  await waitFor(() => expect(a.setClaimRole).toHaveBeenCalledWith([uuid(101)], uuid(21)));
});

const line: ClaimSetup["lines"][number] = {
  id: uuid(30), place: 1, sheet_id: uuid(5), role_id: uuid(20), name: null, basis: "day", price: 160, day_hours: 8, month_days: null, ot_price: 20, sunday_times: null, holiday_times: null, night_times: null, night_from: null, night_to: null,
  code: null, ot_code: null, ordered: 300, ot_ordered: null, used_before: 0, ot_used_before: 0, from_date: "2026-12-01", to_date: null, saved_by_name: null, saved_at: "",
};
const setup: ClaimSetup = {
  clients: [{ id: uuid(1), name: "Big Build", created_at: "" }], roles, sheets: [{ id: uuid(5), client_id: uuid(1), name: "BB-01", created_at: "" }],
  packages: [{ id: uuid(10), code: "P-1", name: "One", site: "North", is_active: true, sheet_id: null }], lines: [line],
};
const page = (more: Partial<ClaimSetup> = {}, allCompanies = true) =>
  render(<AccessProvider value={{ superAdmin: false, allCompanies, payroll: true } as never}><ClaimSheetsManager setup={{ ...setup, ...more }} today="2027-01-15" /></AccessProvider>);
const submit = () => fireEvent.submit(document.querySelector("form")!);
const type = (label: string, value: string) => fireEvent.change(within(screen.getByRole("dialog")).getByLabelText(label), { target: { value } });
const saved = { sheet: "BB-01", role_id: uuid(20), name: null, basis: "day", price: 170, day_hours: 8, month_days: null, ot_price: 20, sunday_times: null, holiday_times: null, night_times: null, night_from: null, night_to: null, code: null, ot_code: null, ordered: 300, ot_ordered: null, used_before: 0, ot_used_before: 0, to_date: null };

it("starts from nothing with a sheet, its client and its packages", async () => {
  page({ clients: [], sheets: [], lines: [] });
  expect(screen.getByText(/1 package is/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Add a claim sheet" }));
  type("Name of the claim sheet", "BB-01");
  type("Name of the new client", "Big Build");
  fireEvent.click(screen.getByRole("button", { name: /Packages claimed on this sheet/ }));
  fireEvent.click(await screen.findByLabelText("P-1, North"));
  submit();
  await waitFor(() => expect(a.saveClaims).toHaveBeenCalledWith({ clients: [{ name: "Big Build" }], sheets: [{ name: "BB-01", client: "Big Build" }], packages: [{ package_id: uuid(10), sheet: "BB-01" }] }));
});

it("corrects a price, or keeps the old one for the days before a new one", async () => {
  page();
  expect(screen.getByText("$160.00 a man-day of 8 hours")).toBeTruthy();
  const open = async () => { fireEvent.click(await screen.findByRole("button", { name: /^Change Welder on BB-01/ })); type("Price ($)", "170"); };
  await open();
  submit();
  await waitFor(() => expect(a.saveClaims).toHaveBeenLastCalledWith({ lines: [{ ...saved, id: uuid(30), from_date: "2026-12-01" }] }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await open();
  type("First day", "2027-02-01");
  submit();
  await waitFor(() => expect(a.saveClaims).toHaveBeenLastCalledWith({ lines: [{ ...saved, from_date: "2027-02-01" }] }));
});

it("takes a monthly price and a fixed charge", async () => {
  page();
  fireEvent.click(screen.getByRole("button", { name: "Add a price to BB-01" }));
  type("The price is for a", "month");
  type("Role", uuid(21));
  type("Price ($)", "2730");
  expect(screen.getByText(/\$105\.00 for each day worked/)).toBeTruthy();
  type("Sunday", "1.5");
  submit();
  await waitFor(() => expect(a.saveClaims).toHaveBeenLastCalledWith({ lines: [{ ...saved, role_id: uuid(21), basis: "month", price: 2730, month_days: 26, ot_price: null, sunday_times: 1.5, ordered: null, from_date: "2027-01-01" }] }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Add a price to BB-01" }));
  type("The price is for a", "fixed");
  type("What the charge is for", "Bins");
  type("Price ($)", "300");
  submit();
  await waitFor(() => expect(a.saveClaims).toHaveBeenLastCalledWith({ lines: [{ ...saved, role_id: null, name: "Bins", basis: "fixed", price: 300, ot_price: null, ordered: null, from_date: "2027-01-01" }] }));
});

it("only lets admins of all companies change the sheets", () => {
  page({}, false);
  expect(screen.getByText("$160.00 a man-day of 8 hours")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^(Change|Copy|Delete|Add|Rename|Upload)/ })).toBeNull();
});

it("shows the claim of a month, what is left of the order, and what is not in it", () => {
  const items = [{ key: "1", code: "3001", name: "Welder", unit: "Man-day", qty: 12.5, price: 160, amount: 2000, ordered: 10, used: 12.5 }];
  render(<MonthlyClaim month="2027-01" until="2027-01-14" sheet="" sheets={[{ id: uuid(5), name: "BB-01", client: "Big Build" }]} claims={[{ id: uuid(5), items, days: [], unsettled: 2, unpriced: [{ role: "Rigger", days: 3 }] }]} />);
  expect(screen.getAllByText("$2,000.00")).toHaveLength(3);
  expect(screen.getByText("-2.5")).toBeTruthy();
  expect(screen.getByText(/2 worked days are not in this amount/)).toBeTruthy();
  expect(screen.getByText(/Rigger has no price here/)).toBeTruthy();
});
