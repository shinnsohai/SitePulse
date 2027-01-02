// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AttendanceChangeRow, Clocked } from "@/lib/database.types";

const actions = vi.hoisted(() => ({ saveRecord: vi.fn(), deleteRecord: vi.fn(), bringBackRecord: vi.fn(), findWorkers: vi.fn() }));
vi.mock("@/app/admin/attendance-actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

import { DeleteRecordDialog, type EditedRecord, RecordDialog } from "@/components/admin/record-dialogs";
import { changesTable, clockedWords, differences, hoursMoved, parseChangeFilters } from "@/lib/attendance-changes";

const at = (time: string, day = "2026-12-08") => new Date(`${day}T${time}:00+08:00`).toISOString();
const places = {
  packages: [{ id: "p1", name: "Piping", site: "North", is_active: true }, { id: "p2", name: "Old work", site: "North", is_active: false }],
  subPackages: [{ id: "s1", name: "Area 1", package_id: "p1", is_active: true }],
};
const record: EditedRecord = {
  id: "l1", worker_id: "w1", worker_name: "Ravi Test", worker_code: "W001", attendance_date: "2026-12-08", shift: "Day",
  package_id: "p1", sub_package_id: "s1", clock_in_at: at("08:00"), clock_out_at: at("17:00"), missed_clock_out: false,
};
const before: Clocked = { day: "2026-12-08", shift: "Day", package: "Piping", sub_package: "Area 1", clock_in: at("08:00"), clock_out: at("17:00"), hours: 9, flag: null };
const change = (c: Partial<AttendanceChangeRow>): AttendanceChangeRow => ({
  id: "c1", at: at("18:00"), admin_id: null, admin_name: "Ana Alpha", kind: "Changed", asked: false, worker_id: "w1", log_id: "l1", day: "2026-12-08", old_day: null,
  before, after: { ...before, clock_out: at("19:30"), hours: 11.5 }, reason: "Stayed late", undone_at: null,
  worker_code: "W001", worker_name: "Ravi Test", trade: null, photo_in: null, photo_out: null, named_employer: "Alpha", payout_company: null, ...c,
});

beforeEach(() => Object.values(actions).forEach((a) => a.mockReset().mockResolvedValue({ ok: true })));
afterEach(cleanup);

it("changes a clocking with the times it had when the form was opened", async () => {
  const onClose = vi.fn();
  render(<RecordDialog {...places} record={record} day="2026-12-08" today="2027-01-02" onClose={onClose} />);
  fireEvent.change(screen.getByLabelText("Clock out"), { target: { value: "19:30" } });
  expect(screen.getByText("11.50 hours.")).toBeTruthy();
  expect(screen.queryByText(/Old work/)).toBeNull();
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Stayed late" } });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(actions.saveRecord).toHaveBeenCalledWith({
    log: "l1", worker: "w1", day: "2026-12-08", shift: "Day", package_id: "p1", sub_package_id: "s1", from: "08:00", to: "19:30",
    reason: "Stayed late", seen: { in: record.clock_in_at, out: record.clock_out_at },
  });
});

it("adds a clocking for a worker that is looked up", async () => {
  actions.findWorkers.mockResolvedValue([{ id: "w2", worker_code: "W002", full_name: "Kumar Test", trade: "Welder" }]);
  render(<RecordDialog {...places} record={null} day="2026-12-08" today="2027-01-02" onClose={vi.fn()} />);
  expect((screen.getByRole("button", { name: "Add" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Worker"), { target: { value: "kum" } });
  fireEvent.click(await screen.findByRole("button", { name: /Kumar Test/ }));
  fireEvent.change(screen.getByLabelText("Package"), { target: { value: "p1" } });
  fireEvent.change(screen.getByLabelText("Sub-package"), { target: { value: "s1" } });
  fireEvent.change(screen.getByLabelText("Clock in"), { target: { value: "08:00" } });
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Phone was flat" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  await waitFor(() => expect(actions.saveRecord).toHaveBeenCalledWith(expect.objectContaining({ log: null, worker: "w2", from: "08:00", to: "", seen: null })));
});

it("deletes only with a reason", async () => {
  render(<DeleteRecordDialog record={record} onClose={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Clocked twice" } });
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(actions.deleteRecord).toHaveBeenCalledWith(expect.objectContaining({ log: "l1", reason: "Clocked twice" })));
});

it("words what was there and what differs", () => {
  expect(clockedWords(before)).toContain("08:00 to 17:00 (9.00 h), Piping > Area 1");
  expect(differences(before, change({}).after!)).toEqual([["Clock out", "17:00", "19:30"]]);
  expect(hoursMoved(change({}))).toBe(2.5);
  expect(hoursMoved(change({ kind: "Deleted", after: null }))).toBe(-9);
});

it("exports one line per change under as many headers", () => {
  const [head, changed, deleted] = changesTable([change({}), change({ kind: "Deleted", after: null })]);
  expect(changed).toHaveLength(head.length);
  expect(deleted).toHaveLength(head.length);
  expect(changed[head.indexOf("Hours before")]).toBe(9);
  expect(changed[head.indexOf("Hours after")]).toBe(11.5);
  expect(deleted[head.indexOf("Hours after")]).toBe("");
  expect(deleted[head.indexOf("Hours added or taken off")]).toBe(-9);
});

it("shows this month unless days are chosen, in the right order", () => {
  expect(parseChangeFilters({}, "2027-01-02")).toMatchObject({ from: "2027-01-01", to: "2027-01-31", kinds: [], own: false });
  expect(parseChangeFilters({ from: "2026-12-09", to: "2026-12-01", kind: ["Deleted", "x"], q: "a,b(" }, "2027-01-02")).toMatchObject({ from: "2026-12-01", to: "2026-12-09", kinds: ["Deleted"], search: "a b" });
});
