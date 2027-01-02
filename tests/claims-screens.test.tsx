// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AccessProvider } from "@/components/admin/access";
import { ClaimRatesManager } from "@/components/admin/claim-rates-manager";
import { CostReport } from "@/components/admin/cost-report";
import type { ReportRow } from "@/lib/claims";
import type { ClaimSetup } from "@/lib/claims-excel";

const a = vi.hoisted(() => {
  const ok = () => vi.fn(async () => ({ ok: true }));
  return { saveClaims: ok(), deleteClaimRate: ok(), deleteClient: ok(), setClaimRole: ok() };
});
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/claims", useRouter: () => ({ refresh: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/app/admin/claim-actions", () => a);
vi.mock("@/app/admin/log-actions", () => ({ recordExport: vi.fn() }));
beforeEach(() => void vi.clearAllMocks());
afterEach(cleanup);

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const roles = [{ id: uuid(20), name: "Welder", is_active: true }, { id: uuid(21), name: "Rigger", is_active: true }];
const row = (n: number, more: Partial<ReportRow>): ReportRow => ({
  key: String(n), day: "2027-01-04", workerId: uuid(n), code: `W${n}`, worker: `Worker ${n}`, company: "Alpha", site: "North", package: "P-1", role: "Welder", client: "Big Build", off: null,
  hours: { nt: 8, ot: 0, bonus: 0, other: 0 }, claimed: 200, pay: 80, cost: 20, problems: [], logs: [uuid(100 + n)], ...more,
});
const rows = [row(1, {}), row(2, { site: "South", claimed: 60 }), row(3, { claimed: null, problems: ["rate"] })];
const tile = (name: string) => screen.getByText(name, { selector: "dt" }).nextElementSibling!.textContent;

it("adds up what is complete, says what is left out, and follows the filters and groups", () => {
  render(<CostReport rows={rows} month="2027-01" until="2027-01-04" roles={roles} search="" />);
  expect(tile("Claimed")).toContain("$260.00");
  expect(tile("Difference")).toContain("$60.00");
  expect(screen.getByText(/1 row of 3 is not in the money above/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "No claim rate: 1" }));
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

const setup: ClaimSetup = {
  clients: [{ id: uuid(1), name: "Big Build", created_at: "" }], roles,
  packages: [{ id: uuid(10), code: "P-1", name: "One", site: "North", is_active: true, client_id: null }],
  rates: [{ id: uuid(30), client_id: uuid(1), package_id: null, role_id: uuid(20), from_date: "2026-12-01", nt: 22.5, ot: 30, bonus: null, sunday: null, holiday: null, saved_by_name: null, saved_at: "" }],
};
const access = (allCompanies: boolean) => render(<AccessProvider value={{ superAdmin: false, allCompanies, payroll: true } as never}><ClaimRatesManager setup={setup} today="2027-01-15" /></AccessProvider>);

it("bills a package to a client, and gives a rate a new start date", async () => {
  access(true);
  fireEvent.change(screen.getByLabelText("Client of P-1"), { target: { value: uuid(1) } });
  await waitFor(() => expect(a.saveClaims).toHaveBeenCalledWith({ packages: [{ package_id: uuid(10), client: "Big Build" }] }));
  fireEvent.click(await screen.findByRole("button", { name: /^Change Big Build, all packages, Welder/ }));
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("NT"), { target: { value: "25" } });
  fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
  await waitFor(() => expect(a.saveClaims).toHaveBeenLastCalledWith({ rates: [{ client: "Big Build", package_id: null, role_id: uuid(20), from_date: "2027-02-01", nt: 25, ot: 30, bonus: null, sunday: null, holiday: null }] }));
});

it("only lets admins of all companies change the rates", () => {
  access(false);
  expect(screen.getByText("$22.50")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^(Change|Delete|Add|Rename|Upload)/ })).toBeNull();
  expect((screen.getByLabelText("Client of P-1") as HTMLSelectElement).disabled).toBe(true);
});

it("can start from a package or a rate when there is no client yet", async () => {
  const page = (clients: ClaimSetup["clients"]) => <AccessProvider value={{ superAdmin: false, allCompanies: true, payroll: true } as never}><ClaimRatesManager setup={{ ...setup, clients, rates: [] }} today="2027-01-15" /></AccessProvider>;
  const name = (value: string) => {
    fireEvent.change(within(screen.getByRole("dialog")).getByLabelText("Name"), { target: { value } });
    fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
  };
  const { rerender } = render(page([]));
  fireEvent.change(screen.getByLabelText("Client of P-1"), { target: { value: "new" } });
  name("Big Build");
  await waitFor(() => expect(a.saveClaims).toHaveBeenCalledWith({ clients: [{ name: "Big Build" }], packages: [{ package_id: uuid(10), client: "Big Build" }] }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  fireEvent.click(screen.getByRole("button", { name: "Add a rate" }));
  name("Big Build");
  await waitFor(() => expect(a.saveClaims).toHaveBeenLastCalledWith({ clients: [{ name: "Big Build" }] }));
  rerender(page(setup.clients));
  expect(await screen.findByText("Add a claim rate")).toBeTruthy();
});
