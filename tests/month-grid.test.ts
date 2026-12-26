import { describe, expect, it } from "vitest";
import { claimIn, claimOut, gridTable, monthDays, monthGrid, type MonthRow, parseMonth, viewHref, withLeave } from "@/lib/month-grid";

const row = (r: Partial<MonthRow>): MonthRow => ({
  worker_id: "w1", worker_code: "W001", worker_name: "Tan Wei Ming", trade: "Rigger", package_code: "LIFT",
  attendance_date: "2026-12-01", shift: "Day", clock_in_at: "2026-11-30T23:33:00Z", clock_out_at: "2026-12-01T13:09:00Z",
  total_hours: 13.6, status: "Completed", flag_reason: null, missed_clock_out: false, corrected_at: null, ...r,
});

describe("claim times", () => {
  it("rounds the start up to the hour", () => {
    expect(["06:55", "07:00", "07:04", "07:33", "10:56", "23:10"].map(claimIn)).toEqual(["0700", "0700", "0800", "0800", "1100", "0000"]);
  });
  it("rounds the finish to the nearest hour, with the half hour going up", () => {
    expect(["21:09", "21:43", "19:24", "19:30", "16:51", "23:45"].map(claimOut)).toEqual(["2100", "2200", "1900", "2000", "1700", "0000"]);
  });
});

describe("month", () => {
  it("takes the chosen month, else that of the dates being looked at, else this month", () => {
    expect(parseMonth({ month: "2026-02", from: "2026-11-03" }, "2026-12-26")).toBe("2026-02");
    expect(parseMonth({ from: "2026-11-03" }, "2026-12-26")).toBe("2026-11");
    expect(parseMonth({ month: "2026-13" }, "2026-12-26")).toBe("2026-12");
  });
  it("lists every day of a leap February", () => {
    const days = monthDays("2028-02");
    expect([days.length, days[0], days.at(-1)]).toEqual([29, "2028-02-01", "2028-02-29"]);
  });
});

describe("month grid", () => {
  it("places a record on its day in Singapore time", () => {
    const grid = monthGrid([row({})], "2026-12");
    expect(grid.workers[0].cells[0]).toMatchObject({ in: "07:33", out: "21:09", hours: 13.6, state: "done", count: 1 });
    expect(grid.workers[0].cells).toHaveLength(31);
    expect(grid.workers[0].cells[1]).toBeNull();
  });
  it("tells a missed clock-out from someone still on site", () => {
    const grid = monthGrid([
      row({ clock_out_at: null, total_hours: null, missed_clock_out: true, status: "Flagged", flag_reason: "Missed Clock Out" }),
      row({ attendance_date: "2026-12-02", clock_out_at: null, total_hours: null, status: "Clocked In" }),
    ], "2026-12");
    expect(grid.workers[0].cells.slice(0, 2).map((c) => c?.state)).toEqual(["missed", "open"]);
    expect(grid.missed).toBe(1);
  });
  it("shows first in and last out for two records in a day, and adds the hours", () => {
    const grid = monthGrid([
      row({ clock_in_at: "2026-12-01T05:00:00Z", clock_out_at: "2026-12-01T10:00:00Z", total_hours: 5, package_code: "SCAF" }),
      row({ clock_in_at: "2026-12-01T00:00:00Z", clock_out_at: "2026-12-01T04:00:00Z", total_hours: 4 }),
    ], "2026-12");
    expect(grid.workers[0].cells[0]).toMatchObject({ in: "08:00", out: "18:00", hours: 9, count: 2 });
    expect(grid.workers[0].packages).toEqual(["LIFT", "SCAF"]);
    expect([grid.records, grid.headcount[0]]).toEqual([2, 1]);
  });
  it("marks corrected days in every export", () => {
    const { workers } = monthGrid([row({}), row({ attendance_date: "2026-12-03", corrected_at: "2026-12-04T01:00:00Z" })], "2026-12");
    for (const mode of ["times", "claim", "hours"] as const) expect(gridTable(workers, "2026-12", mode)[1].at(-2)).toBe("3");
  });
  it("averages the headcount over days that had anyone", () => {
    const grid = monthGrid([row({}), row({ worker_id: "w2", worker_code: "W002" }), row({ attendance_date: "2026-12-03" })], "2026-12");
    expect(grid.average).toBe(1.5);
  });
  it("exports claim times as an in and an out column for each day, and hours as numbers", () => {
    const { workers } = monthGrid([row({})], "2026-12");
    const claim = gridTable(workers, "2026-12", "claim");
    expect(claim[0].slice(4, 8)).toEqual(["1 Tue In", "1 Tue Out", "2 Wed In", "2 Wed Out"]);
    expect(claim[1].slice(0, 7)).toEqual(["W001", "Tan Wei Ming", "Rigger", "LIFT", "0800", "2100", ""]);
    const hours = gridTable(workers, "2026-12", "hours");
    expect([hours[1][4], ...hours[1].slice(-3), ...hours[0].slice(-3)]).toEqual([13.6, 13.6, "", "", "Total", "Corrected Days", "Leave Days"]);
  });
});

describe("leave on the month grid", () => {
  const leave = (l: object) => ({ worker_id: "w1", worker_code: "W001", worker_name: "Tan Wei Ming", trade: "Rigger", packages: ["LIFT"], kind: "MC" as const, from_date: "2026-12-02", to_date: "2026-12-03", ...l });
  it("marks each day of it, cut off at the ends of the month, without changing the attendance", () => {
    const grid = monthGrid([row({})], "2026-12");
    const workers = withLeave(grid.workers, [leave({}), leave({ kind: "Leave", from_date: "2026-12-30", to_date: "2027-01-04" })], "2026-12", () => true);
    expect(workers[0].leave.flatMap((kind, i) => (kind ? [`${i + 1} ${kind}`] : []))).toEqual(["2 MC", "3 MC", "30 Leave", "31 Leave"]);
    expect(workers[0].cells).toEqual(grid.workers[0].cells);
    expect(gridTable(workers, "2026-12", "claim")[1].at(-1)).toBe("2 MC; 3 MC; 30 Leave; 31 Leave");
  });
  it("adds someone who was away all month, in name order, unless the filters leave them out", () => {
    const { workers } = monthGrid([row({})], "2026-12");
    const away = leave({ worker_id: "w2", worker_code: "W002", worker_name: "Ahmad Bin Ali" });
    expect(withLeave(workers, [away], "2026-12", () => true).map((w) => [w.name, w.hours, w.packages])).toEqual([["Ahmad Bin Ali", 0, ["LIFT"]], ["Tan Wei Ming", 13.6, ["LIFT"]]]);
    expect(withLeave(workers, [away], "2026-12", () => false)).toHaveLength(1);
  });
});

describe("switching views", () => {
  it("keeps the filters both views share", () => {
    const href = viewHref({ from: "2026-12-05", to: "2026-12-05", site: ["A", "B"], status: "Flagged", page: "3" }, "dashboard", "2026-12-26");
    expect(href).toBe("/admin/attendance?view=dashboard&month=2026-12&from=2026-12-05&to=2026-12-05&site=A&site=B");
  });
  it("goes back to the same dates, or to the other month chosen meanwhile", () => {
    const back = { view: "dashboard", from: "2026-12-05", to: "2026-12-05" };
    expect(viewHref({ ...back, month: "2026-12" }, "normal", "2026-12-26")).toBe("/admin/attendance?from=2026-12-05&to=2026-12-05");
    expect(viewHref({ ...back, month: "2026-11" }, "normal", "2026-12-26")).toBe("/admin/attendance?from=2026-11-01&to=2026-11-30");
  });
});
