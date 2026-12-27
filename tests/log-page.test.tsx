// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LogList } from "@/components/admin/log-list";
import { actionWords, daysWords, logLine, logsCsv, parseLogFilters } from "@/lib/admin-logs";
import type { AdminLog } from "@/lib/database.types";

afterEach(cleanup);
const ID = "00000000-0000-4000-8000-000000000001";
const entry = (more: Partial<AdminLog>): AdminLog => ({ id: 1, at: "2026-12-28T01:05:00Z", admin_name: "Ana Admin", automatic: false, action: "worker.edited", items: [], times: 1, ...more });
const worker = { worker_id: ID, code: "W001", who: "Example Worker" };

describe("the words of an entry", () => {
  it("shows old and new values, and never the hidden ones", () => {
    const line = logLine("worker.edited", {
      ...worker,
      changes: [
        { field: "trade", from: "Rigger", to: "Welder" },
        { field: "passport_no", hidden: true },
        { field: "wp_expires_on", from: null, to: "2027-03-05" },
        { field: "permit_expiry", from: { Forklift: "2026-01-01", BOSS: "none" }, to: { Forklift: "2027-01-01", BOSS: "none" } },
      ],
    });
    expect(line.who).toBe("W001 Example Worker");
    expect(line.facts).toEqual(["Trade: Rigger → Welder", "Passport number changed", "Work permit expiry: empty → 5 Mar 2027", "Forklift expiry: 1 Jan 2026 → 1 Jan 2027"]);
  });
  it("shows times in Singapore, and days next to each other as one stretch", () => {
    expect(logLine("times.corrected", { ...worker, days: ["2026-12-02"], changes: [{ field: "clock_in", from: "2026-12-02T00:20:00+00:00", to: "2026-12-02T00:00:00+00:00" }] }).facts)
      .toEqual(["2 Dec 2026", "Clock-in: 02 Dec 2026, 08:20 → 02 Dec 2026, 08:00"]);
    expect(daysWords(["2026-12-03", "2026-12-01", "2026-12-02", "2026-12-12"])).toBe("1 Dec 2026 to 3 Dec 2026, 12 Dec 2026");
    expect(logLine("leave.approved", { ...worker, about: "MC", days: ["2026-12-01"], until: "2026-12-02" }).facts).toEqual(["MC", "1 Dec 2026 to 2 Dec 2026"]);
    expect(logLine("leave.approved", { ...worker, about: "MC", days: ["2026-12-01"], until: "2026-12-05" }).facts).toEqual(["MC", "1 Dec 2026 to 5 Dec 2026"]);
    expect(logLine("leave.approved", { ...worker, about: "MC", days: ["2026-12-01"], until: "2026-12-01" }).facts).toEqual(["MC", "1 Dec 2026"]);
  });
  it("only shows the value of something new", () => {
    expect(logLine("admin.added", { about: "Ben Admin", changes: [{ field: "role", from: null, to: "Admin" }] }).facts).toEqual(["Role: Admin"]);
  });
  it("links to what it is about", () => {
    const href = (action: string, item: object) => logLine(action, item).href;
    expect(href("timecard.reviewed", { ...worker, days: ["2026-12-26"] })).toBe(`/admin/timecards/${ID}?month=2026-12`);
    expect(href("location.seen", { ...worker, days: ["2026-10-02"] })).toBe("/admin/attendance?from=2026-10-02&to=2026-10-02&q=W001");
    expect(href("worker.edited", worker)).toBe("/admin/workers?q=W001");
    expect(href("package.edited", { about: "PKG1 Lifting" })).toBe("/admin/packages");
    expect(href("export.made", { about: "workers.csv, 3 workers" })).toBeNull();
  });
  it("has words for everything that the database writes down", () => {
    const sql = readFileSync(path.join(import.meta.dirname, "../supabase/migrations/021_admin_logs.sql"), "utf8");
    const written = [...sql.matchAll(/'([a-z_]+\.[a-z_]+)'/g)].map((m) => m[1]).filter((a) => !/^(site_pulse|request)\./.test(a));
    expect(written.length).toBeGreaterThan(20);
    expect(written.filter((a) => actionWords(a) === a)).toEqual([]);
  });
});

it("reads the filters, and turns a wrong order of days around", () => {
  expect(parseLogFilters({ from: "2026-12-05", to: "2026-12-01", type: ["leave", "bogus"], admin: [ID, "x"], q: " W0%01 ", auto: "hide" }))
    .toEqual({ from: "2026-12-01", to: "2026-12-05", admins: [ID], types: ["leave"], people: "W0 01", hideAutomatic: true });
  expect(parseLogFilters({})).toEqual({ from: undefined, to: undefined, admins: [], types: [], people: undefined, hideAutomatic: false });
});

it("shows one worker at once, and many workers behind their number", () => {
  render(
    <LogList
      entries={[
        entry({ id: 3, action: "timecard.reviewed", items: [{ ...worker, days: ["2026-12-26"] }, { worker_id: "2", code: "W002", who: "Second Worker", days: ["2026-12-26"] }] }),
        entry({ id: 2, action: "late.accepted", items: [{ ...worker, days: ["2026-12-26"], reason: "Lorry broke down" }] }),
        entry({ id: 1, action: "sign_in.failed", admin_name: "Not signed in", times: 4 }),
      ]}
    />,
  );
  const [many, one, failed] = screen.getAllByRole("listitem").filter((li) => li.querySelector("time"));
  expect(within(many).getByText("2 workers").closest("details")?.open).toBe(false);
  expect(within(many).getByRole("link", { name: "W002 Second Worker", hidden: true })).toBeTruthy();
  expect(one.textContent).toContain("Reason: Lorry broke down");
  expect(one.textContent).toContain("28 Dec 2026, 09:05");
  expect(failed.textContent).toContain("Failed sign-in (4 times)");
});

it("puts every worker of an entry on a line of the CSV, and runs no formula", () => {
  const csv = logsCsv([entry({ action: "leave.rejected", items: [{ ...worker, about: "MC", days: ["2026-12-01"], until: "2026-12-01", reason: "=1+1" }, { worker_id: "2", code: "W002", who: "Second Worker" }] })]);
  const lines = csv.replace("\uFEFF", "").split("\r\n");
  expect(lines[0]).toBe("Time (SGT),Admin,Action,For,Details,Reason");
  expect(lines[1]).toBe("2026-12-28 09:05:00,Ana Admin,Rejected leave,W001 Example Worker,MC; 1 Dec 2026,\"'=1+1\"");
  expect(lines[2]).toContain("W002 Second Worker");
});
