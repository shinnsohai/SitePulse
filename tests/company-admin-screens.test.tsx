// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessProvider, CompanyFilter } from "@/components/admin/access";
import { type AdminAccount, AdminsManager } from "@/components/admin/admins-manager";
import { CompanyFields } from "@/components/admin/company-fields";
import { DeviceAlerts } from "@/components/admin/device-alerts";
import { TradesManager } from "@/components/admin/trades-manager";
import { companyCondition, NO_COMPANY, ofCompanies } from "@/lib/companies";

const { addAdmin, updateAdmin } = vi.hoisted(() => ({ addAdmin: vi.fn(async () => ({ ok: true })), updateAdmin: vi.fn(async () => ({ ok: true })) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/app/admin/account-actions", () => ({ addAdmin, updateAdmin, removeAdmin: vi.fn(), resetAdminPassword: vi.fn() }));
vi.mock("@/app/admin/actions", () => ({ markDeviceSeen: vi.fn(), deleteItem: vi.fn(), mergeTrades: vi.fn(), saveListItem: vi.fn(), setItemActive: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const [A, B] = ["Alpha", "Beta"].map((name) => ({ id: name.toLowerCase(), name, logo: null, is_subcontractor: false, legal_name: null, is_active: true, created_at: "2026-01-01T00:00:00Z" }));
const ana: AdminAccount = { id: "ana", name: "Ana", email: "ana@example.test", isSuper: false, companies: ["alpha"], payroll: false, mustChangePassword: false, hasSignature: true, lastSignIn: null };
const as = (companies: string[], ui: React.ReactNode, allCompanies = false) => render(<AccessProvider value={{ allCompanies, companies }}>{ui}</AccessProvider>);
const openCompanies = () => fireEvent.click(screen.getByRole("button", { name: /^Companies/ }));

describe("choosing the companies of an admin", () => {
  it("sends the ticked companies, or all of them", async () => {
    render(<AdminsManager admins={[ana]} myId="me" companies={[A, B]} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Ana" }));
    openCompanies();
    fireEvent.click(screen.getByRole("checkbox", { name: "Beta" }));
    fireEvent.click(screen.getByText("Save changes"));
    await waitFor(() => expect(updateAdmin).toHaveBeenLastCalledWith("ana", { full_name: "Ana", role: "admin", companies: ["alpha", "beta"], payroll: false }));
  });
  it("lets All companies replace single ones", async () => {
    render(<AdminsManager admins={[ana]} myId="me" companies={[A, B]} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Ana" }));
    openCompanies();
    fireEvent.click(screen.getByRole("checkbox", { name: /^All companies/ }));
    expect((screen.getByRole("checkbox", { name: "Alpha" }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByText("Save changes"));
    await waitFor(() => expect(updateAdmin).toHaveBeenLastCalledWith("ana", { full_name: "Ana", role: "admin", companies: "all", payroll: false }));
  });
});

describe("the worker form of a company admin", () => {
  const sent = (container: HTMLElement) => Object.fromEntries(new FormData(container.querySelector("form")!));
  it("starts with their only company, and locks a company of another admin", () => {
    const fresh = as(["Alpha"], <form><CompanyFields companies={[A, B]} permit="" payout="" isWorker={false} /></form>);
    expect(sent(fresh.container)).toEqual({ named_employer: "Alpha", payout_company: "Alpha" });
    cleanup();
    const shared = as(["Alpha"], <form><CompanyFields companies={[A, B]} permit="Alpha" payout="Beta" isWorker /></form>);
    expect((screen.getByLabelText("Payout company") as HTMLSelectElement).disabled).toBe(true);
    expect(sent(shared.container)).toEqual({ named_employer: "Alpha", payout_company: "Beta" });
  });
});

describe("what a company admin is offered", () => {
  it("has no company filter with one company, and No company only for all", () => {
    const { container } = as(["Alpha"], <CompanyFilter value={[]} onChange={() => {}} orNone />);
    expect(container.textContent).toBe("");
    cleanup();
    as(["Alpha", "Beta"], <CompanyFilter value={[]} onChange={() => {}} orNone />, true);
    fireEvent.click(screen.getByRole("button", { name: /^Company/ }));
    expect(screen.getByRole("checkbox", { name: NO_COMPANY })).toBeTruthy();
  });
  it("only reads the trades", () => {
    const trade = { id: "t", name: "Rigger", is_active: true, active: 1, inactive: 0, onSite: 0, expired: 0, expiring: 0, records: 0, firstDay: null, lastDay: null };
    as(["Alpha"], <TradesManager trades={[trade]} />);
    expect(screen.queryByRole("button", { name: /Add trade|Rename|Merge|Delete/ })).toBeNull();
    expect(screen.getByText(/All companies share this list/)).toBeTruthy();
  });
  it("does not name a worker of another company on a shared phone", () => {
    const alert = {
      id: "1", kind: "shared" as const, worker_id: "w", other_worker_id: null, device_id: "00000000-0000-4000-8000-000000000001", label: "Phone",
      at: "2026-12-07T00:00:00Z", seen_at: null, worker_code: "W001", worker_name: "Ali", other_worker_code: null, other_worker_name: null,
    };
    as(["Alpha"], <DeviceAlerts alerts={[alert]} total={1} />);
    expect(screen.getByText(/a worker from another company/)).toBeTruthy();
  });
});

describe("the company filter", () => {
  it("matches either company", () => {
    const w = { named_employer: "Alpha", payout_company: "Beta" };
    const none = { named_employer: null, payout_company: null };
    expect([[], ["Beta"], ["Alpha", "X"], ["X"], [NO_COMPANY]].map((c) => ofCompanies(w, c))).toEqual([true, true, true, false, false]);
    expect(ofCompanies(none, [NO_COMPANY])).toBe(true);
    expect(companyCondition(['A "B", (C)'])).toBe('named_employer.eq."A \\"B\\", (C)",payout_company.eq."A \\"B\\", (C)"');
  });
});
