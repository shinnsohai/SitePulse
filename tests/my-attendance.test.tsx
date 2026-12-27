// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { MyRecord, MyRequest } from "@/app/worker/(portal)/attendance/page";
import { MyAttendance } from "@/components/worker/my-attendance";

const { requestCorrection } = vi.hoisted(() => ({ requestCorrection: vi.fn() }));
vi.mock("@/app/worker/actions", () => ({ requestCorrection, withdrawCorrection: vi.fn() }));
afterEach(cleanup);
const scope = {
  packages: [{ id: "p1", name: "Lifting", site: null, assigned: true }],
  subPackages: [{ id: "s1", name: "L2", package_id: "p1", assigned: true }],
};
const request = (q: Partial<MyRequest>): MyRequest => ({
  id: "q1", log_id: null, adds_day: true, attendance_date: "2026-12-20", status: "Pending", reason: "Phone was flat", decision_note: null, by_admin: false,
  asked_in_at: "2026-12-19T23:30:00Z", asked_out_at: "2026-12-20T11:00:00Z", original_in_at: null, original_out_at: null, ...q,
});

const record = (r: Partial<MyRecord>): MyRecord => ({
  id: "1", worker_id: "w1", worker_code: "W001", worker_name: "Tan Wei Ming", trade: "Rigger",
  package_code: "LIFT", package_name: "Lifting", sub_package_name: "L2", attendance_date: "2026-12-01", shift: "Day",
  clock_in_at: "2026-11-30T23:30:00Z", clock_out_at: "2026-12-01T11:00:00Z", total_hours: 11.5,
  status: "Completed", flag_reason: null, missed_clock_out: false, corrected_at: null, ...r,
});

it("shows a worker's month, and the details of the day they tap", () => {
  render(
    <MyAttendance
      month="2026-12" today="2026-12-26" requests={[]} scope={scope}
      records={[
        record({}),
        record({ id: "2", attendance_date: "2026-12-02", clock_in_at: "2026-12-02T11:30:00Z", clock_out_at: "2026-12-02T21:30:00Z", total_hours: 10, shift: "Night" }),
        record({ id: "3", attendance_date: "2026-12-03", clock_out_at: null, total_hours: null, status: "Flagged", flag_reason: "Missed Clock Out", missed_clock_out: true }),
      ]}
    />,
  );
  expect(screen.getByText("21.5")).toBeTruthy();
  expect(screen.getByText("No attendance on this day.")).toBeTruthy(); // today

  fireEvent.click(screen.getByRole("button", { name: "Wed 2 Dec: 10.0 hours" }));
  expect(screen.getByText("19:30")).toBeTruthy();
  expect(screen.getByText("05:30, Thu 3 Dec")).toBeTruthy(); // the night ends on the next day

  fireEvent.click(screen.getByRole("button", { name: "Thu 3 Dec: no clock out, to check" }));
  expect(screen.getByText("Not clocked out")).toBeTruthy();
  expect(screen.getByText("To check: missed clock-out")).toBeTruthy();
});

it("offers no month after this one", () => {
  render(<MyAttendance month="2026-12" today="2026-12-26" records={[]} requests={[]} scope={scope} />);
  expect(screen.getByRole("link", { name: "Month before" }).getAttribute("href")).toBe("/worker/attendance?month=2026-11");
  expect(screen.queryByRole("link", { name: "Month after" })).toBeNull();
});

it("lets a worker ask to correct a missed clock-out, and shows why a request failed", async () => {
  requestCorrection.mockResolvedValue({ ok: false, error: "These times overlap another record." });
  const missed = record({ id: "3", attendance_date: "2026-12-24", clock_in_at: "2026-12-23T23:30:00Z", clock_out_at: null, total_hours: null, status: "Flagged", flag_reason: "Missed Clock Out", missed_clock_out: true });
  render(<MyAttendance month="2026-12" today="2026-12-26" records={[missed]} requests={[]} scope={scope} />);
  fireEvent.click(screen.getByRole("button", { name: /^Thu 24 Dec/ }));
  fireEvent.click(screen.getByRole("button", { name: "Times are wrong" }));
  expect((screen.getByLabelText("I started") as HTMLInputElement).value).toBe("07:30");
  fireEvent.change(screen.getByLabelText("I left"), { target: { value: "06:00" } });
  expect(screen.getByRole("status").textContent).toBe("22.5 hours, leaving on Fri 25 Dec");
  fireEvent.change(screen.getByLabelText("I left"), { target: { value: "19:00" } });
  expect(screen.getByRole("status").textContent).toBe("11.5 hours");
  fireEvent.change(screen.getByLabelText("Why?"), { target: { value: "Phone was flat" } });
  fireEvent.submit(screen.getByLabelText("Why?").closest("form")!);
  expect((await screen.findByRole("alert")).textContent).toBe("These times overlap another record.");
  expect(Object.fromEntries(requestCorrection.mock.calls[0][0])).toEqual({ date: "2026-12-24", log_id: "3", from: "07:30", to: "19:00", reason: "Phone was flat" });
  expect((screen.getByLabelText("Why?") as HTMLTextAreaElement).value).toBe("Phone was flat");
});

it("shows what became of a request, and lets nobody ask twice or too late", () => {
  render(
    <MyAttendance month="2026-12" today="2026-12-26" records={[]} scope={scope}
      requests={[request({}), request({ id: "q2", attendance_date: "2026-12-19", status: "Rejected", decision_note: "The site was closed" })]} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Sun 20 Dec: no attendance, waiting for an answer" }));
  expect(screen.getByText("Waiting for an answer")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "I worked on this day" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^Sat 19 Dec/ }));
  expect(screen.getByText("The site was closed")).toBeTruthy();
  expect(screen.getByRole("button", { name: "I worked on this day" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /^Fri 11 Dec/ }));
  expect(screen.queryByRole("button", { name: "I worked on this day" })).toBeNull();
});
