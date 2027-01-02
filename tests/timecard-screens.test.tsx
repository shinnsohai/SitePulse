// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LateClockIns } from "@/components/admin/late-clock-ins";
import { TimecardDays } from "@/components/admin/timecard-days";
import { TimecardDetail, Times } from "@/components/admin/timecard-detail";
import { TimecardsManager } from "@/components/admin/timecards-manager";
import { MyTimecard } from "@/components/worker/my-timecard";
import type { LateClockIn, Timecard, TimecardDay, TimecardRecord, TimecardReview, WorkerDay } from "@/lib/database.types";
import { LanguageProvider } from "@/lib/i18n/client";
import { forWorker } from "@/lib/timecard";
import type { ListedTimecard } from "@/lib/timecards";
import { PHRASES } from "@/lib/i18n/phrases";

const worker = vi.hoisted(() => ({ signMyDays: vi.fn(), signMyMonth: vi.fn(), loadMySheet: vi.fn(), saveMySignature: vi.fn() }));
const admin = vi.hoisted(() => ({
  adjustTimecard: vi.fn(), approveTimecards: vi.fn(), correctTimes: vi.fn(), decideLate: vi.fn(), loadTimecardSheets: vi.fn(), reopenTimecard: vi.fn(), closeEarly: vi.fn(), cancelEarlyClosing: vi.fn(), signOnBehalf: vi.fn(),
  reviewDays: vi.fn(), reviewMonths: vi.fn(), undoReview: vi.fn(),
}));
vi.mock("@/app/worker/actions", () => worker);
vi.mock("@/app/admin/log-actions", () => ({ recordExport: vi.fn() }));
vi.mock("@/app/admin/timecard-actions", () => admin);
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
beforeEach(() => {
  window.scrollTo = vi.fn();
  for (const action of [...Object.values(worker), ...Object.values(admin)]) action.mockReset().mockResolvedValue({ ok: true });
});
afterEach(cleanup);

const record = (r: Partial<TimecardRecord> = {}): TimecardRecord => ({
  id: "log", shift: "Day", package: "P1", in: "2027-01-04T00:00:00Z", out: "2027-01-04T12:00:00Z", counts_from: "2027-01-04T00:00:00Z",
  late_minutes: null, late_accepted: null, late_reason: null, late_decided_by: null, ...r,
});
const day = (date: string, d: Partial<TimecardDay> = {}): TimecardDay => ({
  day: date, state: "unsigned", nt: 8, ot: 2, bonus: 1, other: null, other_reason: null, other_by: null, packages: "P1", records: [record()], leave_kind: null,
  content: `hours of ${date}`, signature_id: null, signed_at: null, on_behalf_name: null, on_behalf_reason: null, ...d,
});
const card = (c: Partial<Timecard> = {}): Timecard => ({
  id: "w1", worker_code: "W001", worker_name: "Ali Test", trade: "Rigger", fin: null, wp_company: null, payout_company: "Example Pte Ltd",
  nt: 16, ot: 4, bonus: 2, other: 0, days_recorded: 2, unsigned: 0, blocked: 0, late: 0, state: "days", content: "month", worker_signature_id: null, worker_signed_at: null,
  approval_id: null, admin_name: null, admin_signature_id: null, approved_at: null, days: [], early_last_day: null, early_kind: null, early_note: null, early_by: null, ...c,
});
const mine = (c: Partial<Timecard>, hasSignature = true, checked: string[] = []) => (
  <MyTimecard card={card(c)} checked={checked} month="2027-01" thisMonth="2027-02" signature={null} hasSignature={hasSignature} />
);
const button = (name: string | RegExp) => screen.getByRole("button", { name });

it("lets a worker sign one day or all waiting days, with the hours as shown", async () => {
  render(mine({ days: [day("2027-01-04"), day("2027-01-05"), day("2027-01-06", { state: "missed", nt: null }), day("2027-01-07", { state: "signed" })] }));
  fireEvent.click(button("Sign this day: Mon 4 Jan"));
  await waitFor(() => expect(worker.signMyDays).toHaveBeenCalledWith({ "2027-01-04": "hours of 2027-01-04" }));
  await screen.findByText("Signed. Thank you.");
  await waitFor(() => expect((button("Sign all 2 days") as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button("Sign all 2 days"));
  await waitFor(() => expect(worker.signMyDays).toHaveBeenLastCalledWith({ "2027-01-04": "hours of 2027-01-04", "2027-01-05": "hours of 2027-01-05" }));
  expect(screen.getByRole("link", { name: "Correct the times" }).getAttribute("href")).toBe("/worker/attendance?date=2027-01-06");
});

it("says so when the hours changed in the meantime", async () => {
  worker.signMyDays.mockResolvedValue({ ok: false, error: "The hours have changed. Look at them again before you sign." });
  render(mine({ days: [day("2027-01-04")] }));
  fireEvent.click(button("Sign this day: Mon 4 Jan"));
  expect((await screen.findByRole("alert")).textContent).toContain("The hours have changed");
});

it("shows the reason for other hours and for a late clock-in before signing", () => {
  render(mine({ days: [day("2027-01-04", { other: -1.5, other_reason: "Left the site", other_by: "Ben", records: [record({ late_minutes: 20, late_accepted: true, late_reason: "Queue at the gate" })] })] }));
  expect(screen.getByText(/Left the site/)).toBeTruthy();
  expect(screen.getByText("Late, but accepted: Queue at the gate")).toBeTruthy();
});

it("says what an early clock-out counts as, to the worker and to the admin", () => {
  const early = record({ out: "2027-01-04T13:50:20Z", counts_until: "2027-01-04T14:00:00Z" });
  render(mine({ days: [day("2027-01-04", { records: [early] }), day("2027-01-05", { records: [record({ counts_until: "2027-01-04T12:00:00Z" })] })] }));
  expect(screen.getByText("08:00 to 21:50", { exact: false })).toBeTruthy();
  expect(screen.getAllByText(/Your clock-out counts as/).map((p) => p.textContent)).toEqual(["Your clock-out counts as 22:00."]);
  cleanup();
  render(<Times record={early} />);
  expect(screen.getByText("Clock-out counts as 22:00")).toBeTruthy();
});

it("asks for an e-sign first", () => {
  render(mine({ days: [day("2027-01-04")] }, false));
  expect(screen.queryByRole("button", { name: /Sign this day/ })).toBeNull();
  expect(button("Draw my e-sign")).toBeTruthy();
});

it("signs the month once every day is signed", async () => {
  render(mine({ state: "worker", days: [day("2027-01-04", { state: "signed" })] }));
  fireEvent.click(button("Sign the month"));
  await waitFor(() => expect(worker.signMyMonth).toHaveBeenCalledWith("2027-01", "month"));
});

it("shows what is signed in English too, while a language is on trial", () => {
  const phrases = Object.fromEntries(Object.entries(PHRASES).map(([english, p]) => [english, p.bn]));
  render(<LanguageProvider language="bn" phrases={phrases}>{mine({ days: [day("2027-01-04")] })}</LanguageProvider>);
  expect(screen.getByText("By signing I confirm that these hours are right.")).toBeTruthy();
  expect(screen.getAllByText("NT").length).toBeGreaterThan(0);
});

it("approves only what is ready among the ticked workers, after its warnings", async () => {
  const summary: ListedTimecard = { ...card(), to_review: 0 };
  render(
    <TimecardsManager
      month="2027-01" today="2027-02-02"
      cards={[
        { ...summary, state: "ready", content: "a" },
        { ...summary, id: "w2", worker_name: "Bo Test", worker_code: "W002", state: "worker", content: "b", late: 1, to_review: 2 },
        { ...summary, id: "w3", worker_name: "Cy Test", worker_code: "W003", state: "days", unsigned: 3, ot: 44, bonus: 30 },
        { ...summary, id: "w4", worker_name: "Di Test", worker_code: "W004", state: "ready", content: "d" },
      ]}
    />,
  );
  expect(screen.getByText("Over 72")).toBeTruthy();
  for (const name of ["Ali", "Bo", "Cy"]) fireEvent.click(screen.getByRole("checkbox", { name: `Tick ${name} Test` }));
  fireEvent.click(button("Approve 2"));
  const dialog = await screen.findByRole("dialog");
  expect(dialog.textContent).toMatch(/1 worker in your choice cannot be approved yet/);
  expect(dialog.textContent).toMatch(/signed every day but not the month/);
  expect(dialog.textContent).toMatch(/2 days were not reviewed/);
  expect(dialog.textContent).toMatch(/1 late clock-in is not decided/);
  fireEvent.click(within(dialog).getByRole("button", { name: "Approve and sign" }));
  await waitFor(() => expect(admin.approveTimecards).toHaveBeenCalledWith("2027-01", { w1: "a", w2: "b" }));
});

const detail = (c: Partial<Timecard>, isSuper = false, today = "2027-02-02", reviews: TimecardReview[] = []) => (
  <TimecardDetail card={card(c)} month="2027-01" today={today} holidays={[{ day: "2027-01-01", name: "New Year's Day" }]} isSuper={isSuper} hasSignature signs={[]} reviews={reviews} approvals={[]} closings={[]} />
);

it("signs on behalf only for the ticked days, with a warning and a reason", async () => {
  render(detail({ unsigned: 2, days: [day("2027-01-04"), day("2027-01-05")] }));
  fireEvent.click(button("Sign for the worker"));
  const dialog = await screen.findByRole("dialog");
  expect(dialog.textContent).toContain("has not confirmed these hours");
  fireEvent.click(within(dialog).getByRole("checkbox", { name: /Tue 5 Jan|Tue, 5 Jan/ }));
  fireEvent.change(within(dialog).getByLabelText("Reason"), { target: { value: "Has left" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Sign with my e-sign" }));
  await waitFor(() => expect(admin.signOnBehalf).toHaveBeenCalledWith("w1", { "2027-01-04": "hours of 2027-01-04" }, "Has left"));
});

it("changes nothing in an approved month, and lets only a Super Admin open it", () => {
  const approved = { state: "approved" as const, approved_at: "2027-02-01T00:00:00Z", admin_name: "Ben", days: [day("2027-01-04", { state: "signed", signed_at: "2027-01-05T00:00:00Z" })] };
  const { unmount } = render(detail(approved));
  expect(screen.queryByRole("button", { name: /Times|Other of|Open again|Approve/ })).toBeNull();
  unmount();
  render(detail(approved, true));
  expect(button("Open again")).toBeTruthy();
});

it("lets an admin accept a late clock-in with a reason, or none of them", async () => {
  const late = (id: string): LateClockIn => ({
    id, worker_id: "w1", worker_code: "W001", worker_name: "Ali Test", attendance_date: "2027-01-04", shift: "Day", package_code: "P1",
    clock_in_at: "2027-01-04T00:20:00Z", starts_at: "2027-01-04T00:00:00Z", late_minutes: 20,
  });
  render(<LateClockIns late={[late("a"), late("b")]} total={2} />);
  fireEvent.click(screen.getAllByRole("button", { name: /Decide the late clock-in/ })[0]);
  let dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText("Reason"), { target: { value: "Queue" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Accept" }));
  await waitFor(() => expect(admin.decideLate).toHaveBeenCalledWith(["a"], true, "Queue"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(button("Accept none of these 2"));
  dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Accept none" }));
  await waitFor(() => expect(admin.decideLate).toHaveBeenLastCalledWith(["a", "b"], false, ""));
});

it("closes the month early for the ticked workers, with a last day and why", async () => {
  const summary: ListedTimecard = { ...card({ state: "running" }), to_review: 0 };
  render(<TimecardsManager month="2027-01" today="2027-01-12" cards={[summary, { ...summary, id: "w2", worker_name: "Bo Test" }, { ...summary, id: "w3", worker_name: "Cy Test" }]} />);
  expect((button("Close early") as HTMLButtonElement).disabled).toBe(true);
  for (const name of ["Ali", "Bo"]) fireEvent.click(screen.getByRole("checkbox", { name: `Tick ${name} Test` }));
  fireEvent.click(button("Close early 2"));
  const dialog = await screen.findByRole("dialog");
  expect((within(dialog).getByLabelText("Last working day") as HTMLInputElement).value).toBe("2027-01-12");
  fireEvent.change(within(dialog).getByLabelText("Why"), { target: { value: "Resigned" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Close early" }));
  await waitFor(() => expect(admin.closeEarly).toHaveBeenCalledWith(["w1", "w2"], { last_day: "2027-01-12", kind: "Resigned", note: "" }));
});

it("says why nothing can be closed or approved before the first month", () => {
  const { unmount } = render(<TimecardsManager month="2026-11" today="2026-12-27" cards={[{ ...card({ state: "before" }), to_review: 1 }]} />);
  expect(screen.getByText(/Timecards start with December 2026/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Close early/ })).toBeNull();
  unmount();
  render(<TimecardsManager month="2026-12" today="2026-12-27" cards={[{ ...card({ state: "running" }), to_review: 0 }]} />);
  expect(screen.getByText(/To mark days as reviewed, close early or enter a course or downtime, tick workers first/)).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: "Tick Ali Test" }));
  expect((button("Close early 1") as HTMLButtonElement).disabled).toBe(false);
});

it("offers early closing only while the month runs, and can undo it", async () => {
  const { unmount } = render(detail({}));
  expect(screen.queryByRole("button", { name: "Close early" })).toBeNull();
  unmount();
  render(detail({ early_last_day: "2027-01-11", early_kind: "Leave", early_by: "Ben" }, false, "2027-01-12"));
  expect(screen.getByText(/Last day 11 Jan 2027, going on leave/)).toBeTruthy();
  fireEvent.click(button("Undo early closing"));
  await waitFor(() => expect(admin.cancelEarlyClosing).toHaveBeenCalledWith("w1", "2027-01"));
});

it("tells the worker that the month closes early, but not why", () => {
  const closed = forWorker(card({ days: [day("2027-01-04")], early_last_day: "2027-01-11", early_kind: "Resigned", early_note: "Private" }));
  expect(JSON.stringify(closed)).not.toMatch(/Resigned|Private/);
  render(mine(closed));
  expect(screen.getByText(/closes early for you. Last day: Mon 11 Jan/)).toBeTruthy();
});

const late = record({ late_minutes: 20 });
const reviewed = (date: string, r: Partial<TimecardReview> = {}): TimecardReview => ({
  id: `${date} ${r.content ?? ""}`, worker_id: "w1", day: date, nt: 8, ot: 2, bonus: 1, other: 0, packages: "P1", content: `hours of ${date}`,
  reviewed_by_name: "Ben", reviewed_at: "2027-01-08T00:00:00Z", undone_at: null, undone_by_name: null, ...r,
});

it("reviews one day or all finished days of a worker while the month runs", async () => {
  const days = [day("2027-01-04"), day("2027-01-05", { state: "signed", signed_at: "2027-01-06T00:00:00Z" }), day("2027-01-06"), day("2027-01-07", { state: "missed", nt: null }), day("2027-01-08", { state: "open", nt: null })];
  // The hours of 6 January changed after its review.
  render(detail({ state: "running", days }, false, "2027-01-08", [reviewed("2027-01-04"), reviewed("2027-01-06", { content: "old" })]));
  expect(screen.getByText(/The hours changed after that/)).toBeTruthy();
  expect(screen.getAllByRole("button", { name: /^Mark reviewed/ })).toHaveLength(2);
  fireEvent.click(screen.getAllByRole("button", { name: /^Mark reviewed/ })[0]);
  await waitFor(() => expect(admin.reviewDays).toHaveBeenCalledWith({ w1: { "2027-01-05": "hours of 2027-01-05" } }));
  await waitFor(() => expect((button("Mark all reviewed 2") as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button("Mark all reviewed 2"));
  await waitFor(() => expect(admin.reviewDays).toHaveBeenLastCalledWith({ w1: { "2027-01-05": "hours of 2027-01-05", "2027-01-06": "hours of 2027-01-06" } }));
  fireEvent.click(button(/Undo the review/));
  await waitFor(() => expect(admin.undoReview).toHaveBeenCalledWith("w1", "2027-01-04"));
});

it("reviews the months of the ticked workers in one press", async () => {
  const row = (id: string, name: string, c: Partial<ListedTimecard>): ListedTimecard => ({ ...card({ state: "running", id, worker_name: name }), content: `month ${id}`, to_review: 0, ...c });
  render(<TimecardsManager month="2027-01" today="2027-01-12" cards={[row("w1", "Ali Test", { to_review: 3 }), row("w2", "Bo Test", {}), row("w3", "Cy Test", { to_review: 1 })]} />);
  expect((button("Mark reviewed") as HTMLButtonElement).disabled).toBe(true);
  for (const name of ["Ali", "Bo"]) fireEvent.click(screen.getByRole("checkbox", { name: `Tick ${name} Test` }));
  fireEvent.click(button("Mark reviewed 1"));
  await waitFor(() => expect(admin.reviewMonths).toHaveBeenCalledWith("2027-01", { w1: "month w1" }));
});

it("reviews one day of everyone who is shown, after a warning about late clock-ins", async () => {
  const of = (id: string, name: string, d: Partial<TimecardDay> = {}, w: Partial<WorkerDay> = {}): WorkerDay => ({
    id, worker_code: id, worker_name: name, trade: "Rigger", approved: false, day: day("2027-01-04", d), reviewed_by_name: null, reviewed_at: null, ...w,
  });
  render(
    <TimecardDays
      date="2027-01-04" today="2027-01-05"
      workers={[of("w1", "Ali Test", { records: [late] }), of("w2", "Bo Test"), of("w3", "Cy Test", { state: "missed", nt: null }), of("w4", "Di Test", {}, { approved: true }), of("w5", "Ed Test", {}, { reviewed_by_name: "Ben", reviewed_at: "2027-01-05T00:00:00Z" })]}
    />,
  );
  expect(screen.getByText(/1 cannot be reviewed yet/)).toBeTruthy();
  fireEvent.click(button("Mark all reviewed 2"));
  const dialog = await screen.findByRole("dialog");
  expect(admin.reviewDays).not.toHaveBeenCalled();
  expect(dialog.textContent).toMatch(/1 day has a late clock-in that is not decided/);
  fireEvent.click(within(dialog).getByRole("button", { name: "Mark as reviewed" }));
  const seen = { "2027-01-04": "hours of 2027-01-04" };
  await waitFor(() => expect(admin.reviewDays).toHaveBeenCalledWith({ w1: seen, w2: seen }));
});

it("tells the worker which days were checked, without a name", () => {
  render(mine({ days: [day("2027-01-04"), day("2027-01-05", { state: "signed" })] }, true, ["2027-01-05"]));
  expect(screen.getAllByText("Checked by your supervisor")).toHaveLength(1);
});
