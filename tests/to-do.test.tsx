// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DetailReports } from "@/components/admin/detail-reports";
import { StillClockedInList } from "@/components/admin/still-clocked-in";
import { ToDo } from "@/components/admin/to-do";
import type { DetailReportRow } from "@/lib/database.types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/admin/actions", () => ({ resolveDetailReport: vi.fn() }));
afterEach(cleanup);

const report = { id: "r", worker_code: "W001", worker_name: "Ali Test", note: "My name is wrong", created_at: "2027-01-04T00:20:00Z" } as DetailReportRow;

it("shows one line with the count, and the list once it is clicked", () => {
  render(<ToDo><DetailReports reports={[report]} total={7} /></ToDo>);
  const line = screen.getByText("Workers who say their details are wrong").closest("summary")!;
  const list = line.closest("details")!;
  expect(line.textContent).toBe("Workers who say their details are wrong7");
  expect(list.open).toBe(false);
  fireEvent.click(line);
  expect(list.open).toBe(true);
  expect(screen.getByRole("button", { name: "Close the report of Ali Test" })).toBeTruthy();
});

it("has no line for a list with nothing in it", () => {
  render(<ToDo><DetailReports reports={[]} total={0} /></ToDo>);
  expect(screen.getByRole("region", { name: "To do" }).childNodes.length).toBe(0);
});

it("says on the closed line that reminders are not running", () => {
  render(<StillClockedInList people={[]} total={0} jobRanAt={null} jobIsLate />);
  expect(screen.getByText("Reminders to workers' phones are not running").closest("summary")).toBeTruthy();
});
