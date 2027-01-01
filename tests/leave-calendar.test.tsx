// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LeaveCalendar, LeaveFilters } from "@/components/admin/leave-calendar";
import type { LeaveRow } from "@/lib/database.types";
import { leaveCalendar } from "@/lib/leave";

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/leave", useRouter: () => ({ replace, refresh: () => {} }), useSearchParams: () => new URLSearchParams("view=calendar&month=2027-01") }));
vi.mock("@/app/admin/actions", () => ({ decideLeave: vi.fn(), getLeaveCheck: vi.fn(), getLeavePhotoViews: vi.fn() }));
afterEach(cleanup);

const row = (name: string, r: Partial<LeaveRow>): LeaveRow => ({
  id: name, worker_id: name, worker_code: name, worker_name: name, trade: null, named_employer: null, payout_company: null, packages: ["LIFT"], sub_packages: [], kind: "MC",
  from_date: "2027-01-05", to_date: "2027-01-05", note: null, photo_path: null, photo_deleted_at: null, status: "Approved",
  decided_at: null, decided_by: null, decided_by_name: null, decision_note: null, unpaid_days: 0, created_at: "2027-01-01T00:00:00Z", ...r,
});

it("says how many are away together, and lists them for the chosen day", () => {
  const leave = [row("Ali", {}), row("Bo", { kind: "Annual leave", status: "Pending" }), row("Cy", { kind: "Urgent leave", from_date: "2027-01-08", to_date: "2027-01-08" })];
  render(<LeaveCalendar days={leaveCalendar(leave, "2027-01", [])} today="2027-01-08" names={{ LIFT: "Lifting" }} />);
  const chosen = screen.getByRole("region", { name: "Chosen day" });
  expect(within(chosen).getByText("Cy (Cy)")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Tue 5 Jan: 2 away, 2 together in LIFT" }));
  expect(within(chosen).getByText("Lifting: 2 away together (1 AL, 1 MC)")).toBeTruthy();
  expect(within(chosen).getByRole("button", { name: /^Review the leave of Bo/ })).toBeTruthy();
});

it("keeps the month and the view when a package is ticked", async () => {
  render(<LeaveFilters packages={[{ id: "p1", name: "Lifting" }]} />);
  fireEvent.click(screen.getByRole("button", { name: /^Package/ }));
  fireEvent.click(await screen.findByRole("checkbox", { name: "Lifting" }));
  expect(replace).toHaveBeenCalledWith("/admin/leave?view=calendar&month=2027-01&package=p1", { scroll: false });
});
