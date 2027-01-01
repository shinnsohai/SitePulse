// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { MyLeaveRequest } from "@/app/worker/(portal)/leave/page";
import { MyAttendance } from "@/components/worker/my-attendance";
import { MyLeave } from "@/components/worker/my-leave";

const { askForLeave } = vi.hoisted(() => ({ askForLeave: vi.fn() }));
vi.mock("@/app/worker/actions", () => ({ askForLeave, withdrawLeave: vi.fn(), requestCorrection: vi.fn(), withdrawCorrection: vi.fn() }));
afterEach(cleanup);
const request = (r: Partial<MyLeaveRequest>): MyLeaveRequest => ({
  id: "1", kind: "MC", from_date: "2026-12-28", to_date: "2026-12-28", note: null, status: "Pending", decision_note: null, unpaid_days: 0, photo_deleted_at: null, hasPhoto: false, ...r,
});

it("asks for one day unless a later last day is chosen, and keeps the form when the server says no", async () => {
  window.scrollTo = vi.fn();
  askForLeave.mockResolvedValueOnce({ ok: false, error: "You already asked for leave on some of these days." }).mockResolvedValueOnce({ ok: true });
  render(<MyLeave balance={null} requests={[]} earliest="2026-11-26" latest="2027-12-26" />);
  fireEvent.click(screen.getByRole("button", { name: "Ask for leave" }));
  fireEvent.change(screen.getByLabelText("Type of leave"), { target: { value: "MC" } });
  fireEvent.change(screen.getByLabelText("First day"), { target: { value: "2026-12-28" } });
  expect(screen.getByText("1 day")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Last day"), { target: { value: "2026-12-30" } });
  expect(screen.getByText("3 days")).toBeTruthy();
  fireEvent.submit(screen.getByRole("form"));
  expect((await screen.findByRole("alert")).textContent).toContain("already asked");
  expect(Object.fromEntries(askForLeave.mock.calls[0][0])).toEqual({ kind: "MC", from_date: "2026-12-28", to_date: "2026-12-30", note: "" });
  fireEvent.submit(screen.getByRole("form"));
  expect(await screen.findByText("Request sent. Look here for the answer.")).toBeTruthy();
});

it("shows the answer, and lets a worker cancel only what is still waiting", () => {
  render(<MyLeave balance={null} earliest="2026-11-26" latest="2027-12-26" requests={[request({ hasPhoto: true }), request({ id: "2", status: "Rejected", decision_note: "Send the MC" })]} />);
  expect(screen.getAllByRole("button", { name: "Cancel this request" })).toHaveLength(1);
  expect(screen.getByText("Send the MC", { exact: false })).toBeTruthy();
  expect(screen.getByRole("link", { name: "See the photo" }).getAttribute("href")).toBe("/worker/leave/1/photo");
});

it("puts leave on the worker's calendar, and opens later months that have some", () => {
  render(
    <MyAttendance
      month="2026-12" today="2026-12-26" lastMonth="2027-01" records={[]} requests={[]} scope={{ packages: [], subPackages: [] }}
      leave={[
        { kind: "Leave", from_date: "2026-12-30", to_date: "2027-01-03", status: "Approved" },
        { kind: "MC", from_date: "2026-12-26", to_date: "2026-12-26", status: "Pending" },
      ]}
    />,
  );
  expect(screen.getByRole("button", { name: "Sat 26 Dec: MC, waiting for an answer" })).toBeTruthy();
  expect(screen.getByText("MC: Waiting for an answer")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Thu 31 Dec: Leave" }));
  expect(screen.getByText("Wed 30 Dec to Sun 3 Jan")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Month after" }).getAttribute("href")).toBe("/worker/attendance?month=2027-01");
});
