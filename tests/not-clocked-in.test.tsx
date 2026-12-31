// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { NotClockedInList } from "@/components/admin/not-clocked-in-list";
import { missingDay, viewHref } from "@/lib/month-grid";
import { type MissingWorker, notClockedIn } from "@/lib/not-clocked-in";

afterEach(cleanup);
const DAY = "2027-01-05";
const worker = (id: string, full_name: string, packages: string[], more: Partial<MissingWorker> = {}): MissingWorker => ({
  id, worker_code: id.toUpperCase(), full_name, trade: "Rigger", packages, sub_packages: [], named_employer: null, payout_company: null, created_at: "2026-12-01T00:00:00Z", ...more,
});
const record = (worker_id: string, attendance_date: string, shift: "Day" | "Night" = "Day", clock_out_at: string | null = `${attendance_date}T12:00:00Z`) => ({
  worker_id, attendance_date, shift, package_code: "LIFT", clock_in_at: `${attendance_date}T0${shift === "Day" ? 0 : 9}:00:00Z`, clock_out_at, missed_clock_out: false,
});
const found = () =>
  notClockedIn(
    [
      worker("w1", "Ali In", ["LIFT"]), worker("w2", "Bo Day", ["LIFT", "SCAF"]), worker("w3", "Cy Night", ["LIFT"]), worker("w4", "Di Away", ["SCAF"]),
      worker("w5", "Ed Leave", ["LIFT"]), worker("w6", "Fu New", ["LIFT"], { created_at: "2027-01-05T17:00:00Z" }), // 1 am on 6 January in Singapore
    ],
    [record("w1", DAY, "Day", null), record("w3", "2027-01-04", "Night", null), record("w3", "2027-01-02"), record("w2", "2027-01-04")],
    [{ worker_id: "w5", kind: "MC", from_date: "2027-01-04", to_date: DAY }, { worker_id: "w4", kind: "MC", from_date: "2027-01-01", to_date: "2027-01-04" }],
    DAY,
  );

describe("who has not clocked in", () => {
  it("leaves out who has a record that day and who was added later", () => {
    expect(found().map((w) => [w.full_name, w.leave, w.last && `${w.last.attendance_date} ${w.last.shift}`])).toEqual([
      ["Bo Day", null, "2027-01-04 Day"], ["Cy Night", null, "2027-01-04 Night"], ["Di Away", null, null], ["Ed Leave", "MC", null],
    ]);
  });
  it("counts each kind and each package, and shows the chosen ones", () => {
    render(<NotClockedInList workers={found()} expected={5} />);
    const count = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });
    expect(["All not clocked in", "Day last time", "Night last time", "Not seen for 7 days", "On leave"].map((n) => count(n).textContent)).toEqual([
      "All not clocked in 3", "Day last time 1", "Night last time 1", "Not seen for 7 days 1", "On leave 1",
    ]);
    const names = () => screen.getAllByRole("link").map((l) => l.textContent);
    expect(names()).toEqual(["Bo Day", "Cy Night", "Di Away"]);
    expect(within(screen.getByRole("group", { name: "Package" })).getAllByRole("button").map((b) => b.textContent)).toEqual(["LIFT 2", "SCAF 2"]);
    fireEvent.click(count("SCAF"));
    expect(names()).toEqual(["Bo Day", "Di Away"]);
    fireEvent.click(count("Night last time")); // nobody of SCAF, so the package no longer limits it
    expect(names()).toEqual(["Cy Night"]);
    expect(screen.getByText(/still clocked in/)).toBeTruthy();
    fireEvent.click(count("On leave"));
    expect(names()).toEqual(["Ed Leave"]);
  });
});

describe("the day of the view", () => {
  it("is today, or a day before it, and is kept between views", () => {
    expect(missingDay({}, DAY)).toBe(DAY);
    expect(missingDay({ date: "2027-02-01" }, DAY)).toBe(DAY);
    expect(viewHref({ from: "2027-01-01", to: "2027-01-03", company: "Alpha" }, "missing", DAY)).toBe("/admin/attendance?view=missing&date=2027-01-03&company=Alpha");
    expect(viewHref({ view: "dashboard", month: "2026-12" }, "missing", DAY)).toBe("/admin/attendance?view=missing&date=2026-12-31");
    expect(viewHref({ view: "missing", date: "2027-01-03" }, "normal", DAY)).toBe("/admin/attendance?date=2027-01-03");
  });
});
