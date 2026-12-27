// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ExpiryWarnings } from "@/components/worker/expiry-warnings";
import { MyDetails } from "@/components/worker/my-details";
import { MyNotices } from "@/components/worker/notices";

const { markNoticeRead, reportWrongDetails } = vi.hoisted(() => ({ markNoticeRead: vi.fn(), reportWrongDetails: vi.fn() }));
vi.mock("@/app/worker/actions", () => ({ markNoticeRead, reportWrongDetails }));
afterEach(cleanup);

const today = "2026-12-26";
const details = {
  full_name: "Test Worker", worker_code: "W1", trade: "Rigger", sites: ["North Yard"], packages: ["Lifting, L2"],
  permits: [{ name: "Hot Work", expires_on: "2027-01-10" }, { name: "Work at Height", expires_on: null }],
  work_permit: "•••••4567", wp_expires_on: "2026-12-20",
};

it("warns a worker of what has expired or soon will, and says they can still clock in", () => {
  const { container } = render(
    <ExpiryWarnings today={today} documents={[{ permit: null, expires_on: "2026-12-25" }, { permit: "Hot Work", expires_on: "2026-12-27" }, { permit: "Rigging", expires_on: "2027-01-25" }]} />,
  );
  expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
    "Work permitExpired on 25 Dec 2026",
    "Hot WorkExpires tomorrow",
    "RiggingExpires on 25 Jan 2027, 30 days left",
  ]);
  expect(container.textContent).toContain("You can still clock in.");
});

it("lists notices, marks one as read, and says so when that fails", async () => {
  const notice = { id: "n1", body: "Gate 2 is closed", language: "en" as const, photos: ["/gate.jpg"], created_at: "2026-12-26T01:00:00Z", edited_at: "2026-12-26T02:00:00Z", read_at: null };
  render(
    <MyNotices
      shown={[notice, { ...notice, id: "n2", body: "Wear gloves", read_at: "2026-12-26T03:00:00Z" }]}
      past={[{ ...notice, id: "n3", body: "Drill today" }]}
    />,
  );
  // Only the one that still counts asks to be read, and it says that it has changed.
  expect(screen.getByRole("article").textContent).toContain("Changed 26 Dec 2026, 10:00");
  expect(screen.getAllByRole("img")).toHaveLength(3);
  expect(screen.getAllByRole("listitem").map((li) => li.querySelector("[lang]")?.textContent)).toEqual(["Wear gloves", "Drill today"]);
  markNoticeRead.mockResolvedValue({ ok: false, error: "Could not save. Check your connection and try again." });
  fireEvent.click(screen.getByRole("button", { name: "I have read this" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Could not save.");
  expect(markNoticeRead).toHaveBeenCalledWith("n1", "2026-12-26T02:00:00Z");
});

it("shows a worker their details, and sends a report that something is wrong", async () => {
  const { container, rerender } = render(<MyDetails details={details} report={null} today={today} />);
  for (const text of ["Rigger", "Expires on 10 Jan 2027, 15 days left", "•••••4567", "Expired on 20 Dec 2026", "Lifting, L2"]) expect(container.textContent).toContain(text);
  fireEvent.click(screen.getByRole("button", { name: "Something is wrong" }));
  fireEvent.change(screen.getByLabelText("What is wrong?"), { target: { value: "I am a welder" } });
  reportWrongDetails.mockResolvedValue({ ok: true });
  fireEvent.submit(container.querySelector("form")!);
  await screen.findByRole("button", { name: "Something is wrong" });
  expect(reportWrongDetails.mock.calls[0][0].get("note")).toBe("I am a welder");

  const report = { note: "I am a welder", created_at: "2026-12-26T01:00:00Z", resolved_at: null, reply: null };
  rerender(<MyDetails details={details} report={report} today={today} />);
  expect(screen.queryByRole("button", { name: "Something is wrong" })).toBeNull(); // one open report at a time
  rerender(<MyDetails details={details} report={{ ...report, resolved_at: "2026-12-26T02:00:00Z", reply: "Fixed" }} today={today} />);
  expect(screen.getByRole("status").textContent).toContain("Answer: Fixed");
  expect(screen.getByRole("button", { name: "Something is wrong" })).toBeTruthy();
});
