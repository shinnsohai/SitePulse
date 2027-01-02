// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MoneyDashboard } from "@/components/admin/money-dashboard";
import { SubMonth } from "@/components/admin/sub-month";
import { SubPrices } from "@/components/admin/sub-prices";
import { sheetClaims, subOfDay } from "@/lib/claim-sheets";
import { lineChanges, monthSheets } from "@/lib/claims-excel";
import type { Total } from "@/lib/claims";
import type { ClaimLine, ClaimMonth } from "@/lib/database.types";
import { parseSubs, subSheets, type SubSetup, withWorkers } from "@/lib/subs-excel";

const a = vi.hoisted(() => {
  const ok = () => vi.fn(async () => ({ ok: true }));
  return { setSubcontractor: ok(), saveSubLines: ok(), deleteSubLine: ok(), saveSubBill: ok() };
});
vi.mock("@/app/admin/month-actions", () => ({ keepMonth: vi.fn(), moveMonth: vi.fn(), undoMonth: vi.fn(), officeFile: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/pay/subcontractors", useRouter: () => ({ refresh: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/app/admin/sub-actions", () => a);
vi.mock("@/app/admin/claim-actions", () => ({ setClaimRole: vi.fn() }));
vi.mock("@/app/admin/log-actions", () => ({ recordExport: vi.fn() }));
vi.mock("@/components/admin/money-chart", () => ({ MoneyChart: () => null }));
beforeEach(() => void vi.clearAllMocks());
afterEach(cleanup);

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [DELTA, WELDER, ANN] = [uuid(1), uuid(20), uuid(40)];
const line = (more: Partial<ClaimLine>): ClaimLine => ({
  id: uuid(30), place: 1, sheet_id: DELTA, role_id: null, name: null, basis: "hour", price: 12, day_hours: 8, month_days: null, ot_price: 15, sunday_times: null, holiday_times: null, night_times: null, night_from: null, night_to: null,
  code: null, ot_code: null, ordered: null, ot_ordered: null, used_before: 0, ot_used_before: 0, from_date: "2026-12-01", to_date: null, saved_by_name: null, saved_at: "", ...more,
});
const setup: SubSetup = {
  subs: [{ id: DELTA, name: "Delta Works" }], others: [{ id: uuid(2), name: "Alpha" }], roles: [{ id: WELDER, name: "Welder", is_active: true }],
  workers: [{ id: ANN, code: "W040", name: "Ann Tester", is_active: true, sub_id: DELTA }], lines: [line({}), line({ id: uuid(31), role_id: ANN, basis: "month", price: 2600, month_days: 26, ot_price: null })],
};
const save = () => fireEvent.submit(document.querySelector("form")!);
const type = (label: string, value: string) => fireEvent.change(within(screen.getByRole("dialog")).getByLabelText(label), { target: { value } });

describe("the file of prices", () => {
  it("comes back the same, and adds prices for a role or a worker", () => {
    const file = subSheets(setup);
    const same = parseSubs(file, setup);
    expect(same.errors).toEqual([]);
    expect(lineChanges(same.lines, setup.lines, withWorkers(setup))).toEqual([]);
    const head = file[0].data[0].map(String);
    const row = (v: Record<string, string | number>) => parseSubs([{ sheet: "Prices", data: [file[0].data[0], head.map((h) => v[h] ?? null)] }], setup);
    const good = row({ Subcontractor: "delta works", Role: "welder", "Price for a": "Hour", Price: 18, From: "2027-01-01" });
    expect(lineChanges(good.lines, setup.lines, withWorkers(setup))).toEqual([{ name: "Delta Works, Welder, from 1 Jan 2027", changes: ["Price for a: Hour", "Price: $18.00", "Hours a day: 8"] }]);
    expect(row({ Subcontractor: "Delta Works", "Worker ID": "W040", "Price for a": "Hour", Price: 18, From: "2027-01-01" }).lines[0].role_id).toBe(ANN);
    expect(row({ Subcontractor: "Delta Works", "Worker ID": "W999", "Price for a": "Hour", Price: 18, From: "2027-01-01" }).errors).toEqual(["Prices, row 2: W999 does not work for Delta Works."]);
    expect(row({ Subcontractor: "Alpha", Role: "Welder", "Price for a": "Hour", Price: 18, From: "2027-01-01" }).errors[0]).toMatch(/Alpha is not a subcontractor/);
  });
});

it("adds up a subcontractor's month from the timecards", () => {
  const rec = { id: "r", package_id: null, role: "Welder", night: false, hours: 10 };
  const day = (d: string, nt: number | null, ot: number): ClaimMonth["days"][number] => ({ day: d, state: "unsigned", nt, ot, bonus: 0, other: null, records: [rec] });
  const worker = (id: string, days: ClaimMonth["days"]): ClaimMonth => ({ id, worker_code: id, worker_name: id, company: "Delta Works", is_active: true, days });
  const facts = { lines: setup.lines, roles: new Map([["Welder", WELDER]]), holidays: new Set<string>(), workingDays: 26 };
  const [m] = sheetClaims({
    ids: [DELTA], lines: setup.lines, roles: withWorkers(setup), packages: new Map(), workers: [worker("x", [day("2027-01-04", 8, 2), day("2027-01-05", null, 0)]), worker(ANN, [day("2027-01-04", 8, 0)])], month: ["2027-01-04", "2027-01-05"], until: "2027-01-05", workingDays: 26, before: [],
    placesOf: (w, d) => subOfDay(d, DELTA, w.id, facts),
  });
  expect(m.items.filter((i) => i.qty > 0).map((i) => [i.name, i.unit, i.qty, i.amount])).toEqual([["Other roles", "Hour", 8, 96], ["Other roles, overtime", "Hour", 2, 30], ["Ann Tester (W040)", "Man-month", 0.0385, 100.1]]);
  expect(m.unsettled).toBe(1);
  const file = monthSheets("Subcontractor", [["Subcontractor", "Delta Works"]], "2027-01", "2027-01-05", m.items, m.days, false, [["On their bill", 300]]);
  expect(file[0].data.at(-1)).toEqual([null, "On their bill", null, null, null, 300]);
  expect(file[0].data[0]).not.toContain("Ordered");
});

it("adds a subcontractor, and a price for one worker", async () => {
  render(<SubPrices setup={{ ...setup, lines: [] }} today="2027-01-15" />);
  expect(screen.getByText(/1 subcontractor has/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Add a subcontractor" }));
  type("Company", uuid(2));
  save();
  await waitFor(() => expect(a.setSubcontractor).toHaveBeenCalledWith(uuid(2), true));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Add a price to Delta Works" }));
  expect(screen.queryByText("The order")).toBeNull();
  type("The price is for a", "hour");
  type("Role or worker", ANN);
  type("Price ($)", "20");
  save();
  await waitFor(() => expect(a.saveSubLines).toHaveBeenCalledWith([expect.objectContaining({ sheet: "Delta Works", role_id: ANN, basis: "hour", price: 20, from_date: "2027-01-01" })], [ANN]));
});

it("compares the bill with the timecards", async () => {
  const items = [{ key: "1", code: "", name: "Welder", unit: "Hour", qty: 100, price: 12, amount: 1200, ordered: null, used: null }];
  const props = { month: "2026-12", until: "2026-12-31", subs: setup.subs, months: [{ id: DELTA, items, days: [], unsettled: 0, unpriced: [] }], sub: "" };
  const { rerender } = render(<SubMonth {...props} bills={[]} />);
  expect(screen.getByText("Not entered")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Enter the bill of Delta Works" }));
  type("Amount before GST ($)", "1,250.50");
  type("Bill number", "INV-7");
  save();
  await waitFor(() => expect(a.saveSubBill).toHaveBeenCalledWith({ company: DELTA, month: "2026-12", number: "INV-7", amount: 1250.5, note: "" }));
  rerender(<SubMonth {...props} bills={[{ company_id: DELTA, month: "2026-12-01", number: "INV-7", amount: 1250.5, note: null, saved_by_name: "Sam", saved_at: "" }]} />);
  expect(screen.getByText("They ask for more")).toBeTruthy();
  expect(screen.getByText("+$50.50")).toBeTruthy();
});

it("shows the month at a glance, and says when the margin is not complete", () => {
  const total = (name: string, more: Partial<Total> = {}): Total => ({ name, workers: 2, days: 2, hours: 16, claimed: 1000, pay: 300, sub: 200, cost: 100, difference: 400, missing: 0, ...more });
  const by = { client: [total("Big Build & Co", { missing: 2 })], package: [], company: [total("Delta Works")], worker: [] };
  render(<MoneyDashboard month="2027-01" until="2027-01-14" now={{ total: total("Total", { missing: 2 }), by, days: [], missing: [{ problem: "sub", rows: 2 }] }} before={{ until: "2026-12-14", total: total("Total", { claimed: 900 }) }} noSheet={["P-2"]} noBill={[]} />);
  expect(screen.getByText("Margin, not complete").nextElementSibling!.textContent).toMatch(/\$400\.00.*40\.0% of the claim/);
  expect(screen.getByText("$900.00 last month")).toBeTruthy();
  expect(screen.getByRole("link", { name: "No subcontractor price: 2 rows" }).getAttribute("href")).toBe("/admin/money/days?month=2027-01&problem=sub");
  expect(screen.getByText(/P-2/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Big Build & Co" }).getAttribute("href")).toBe("/admin/money/days?month=2027-01&client=Big+Build+%26+Co");
  fireEvent.click(screen.getByRole("button", { name: "Worker's company" }));
  expect(screen.getByRole("link", { name: "Delta Works" })).toBeTruthy();
});
