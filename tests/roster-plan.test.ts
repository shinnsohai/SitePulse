import { describe, expect, it } from "vitest";
import type { GridDay, ShiftTime } from "@/lib/database.types";
import { addDays } from "@/lib/dates";
import { comparePlan, dayCode, moveDay, planTable, planWarnings, type PlanLists, patternDays, patternLength, patternWords, readPlan, shiftHours, swapWorkers, warningRange, withChanges, type WorkerDays } from "@/lib/roster-plan";

const shift = (code: string, kind: "Day" | "Night", starts: string, ends: string, break_minutes = 60): ShiftTime =>
  ({ id: code, code, name: code, kind, starts: `${starts}:00`, ends: `${ends}:00`, break_minutes, is_active: true, created_at: "" });
const lists: PlanLists = {
  shifts: [shift("D1", "Day", "08:00", "17:00"), shift("N1", "Night", "20:00", "08:00"), shift("X", "Day", "06:00", "20:00", 30)],
  packages: [{ id: "a", code: "PKG-A", name: "A", is_active: true }, { id: "b", code: "B/2", name: "B", is_active: true }, { id: "old", code: "OLD", name: "Old", is_active: false }],
  subPackages: [{ id: "l2", code: "L2", name: "Level 2", package_id: "a", is_active: true }],
};
const w1 = { id: "w1", worker_code: "W001", full_name: "Ravi Test", trade: "Rigger" };
const w2 = { id: "w2", worker_code: "W002", full_name: "Kumar Test", trade: "Welder" };
const [TODAY, LAST] = ["2027-01-04", "2027-04-06"];
const d1: GridDay = { places: [{ shift: "Day", shift_id: "D1", package_id: "a", role_id: "signal", note: "Helmet" }] };
const grid: Record<string, WorkerDays> = { w1: { "2027-01-04": d1, "2027-01-05": { off: "Rest" } } };
const head = ["Worker ID", "Worker", "Trade", "2027-01-04", "2027-01-05"];
const compare = (...rows: (string | Date | null)[][]) => {
  const file = readPlan(rows, [w1, w2], TODAY, LAST);
  const { changes, errors } = comparePlan(file, grid, lists);
  return { errors: [...file.errors, ...errors], changes: changes.map((c) => `${c.worker.worker_code} ${c.day} ${c.from || "nothing"} > ${c.to || "nothing"}`), saves: changes.map((c) => c.save) };
};

describe("the Excel roster", () => {
  it("comes back unchanged", () => {
    const table = planTable([w1, w2], grid, ["2027-01-04", "2027-01-05"], lists);
    expect(table).toEqual([head, ["W001", "Ravi Test", "Rigger", "D1 / PKG-A", "REST"], ["W002", "Kumar Test", "Welder", "", ""]]);
    expect(compare(...table)).toEqual({ errors: [], changes: [], saves: [] });
  });
  it("changes only what differs, keeps role and note, and leaves empty cells alone", () => {
    const { changes, errors, saves } = compare(head, ["w001", "", "", " n1/pkg-a / l2", "-"], ["W002", "", "", "D1 / B/2; NIGHT / PKG-A", null]);
    expect(errors).toEqual([]);
    expect(changes).toEqual(["W001 2027-01-04 D1 / PKG-A > N1 / PKG-A / L2", "W001 2027-01-05 REST > nothing", "W002 2027-01-04 nothing > D1 / B/2; NIGHT / PKG-A"]);
    expect(saves[0]).toEqual({ worker: "w1", day: "2027-01-04", places: [{ shift: "Night", shift_id: "N1", package_id: "a", sub_package_id: "l2", role_id: "signal", note: "Helmet" }] });
    expect(saves[1]).toEqual({ worker: "w1", day: "2027-01-05" });
  });
  it("says what is wrong and where", () => {
    expect(compare(head, ["W001", "", "", "D9 / PKG-A", "D1 / OLD"], ["W999", "", "", "OFF", ""], ["W002", "", "", "D1", "D1/PKG-A;D1/PKG-A"], ["W002", "", "", "", ""]).errors).toEqual([
      "Row 3: no active worker W999 in your list.", "Row 5: W002 is there twice.",
      "W001, 2027-01-04: no shift with the code D9.", "W001, 2027-01-05: no package or area with the code OLD.",
      'W002, 2027-01-04: "D1" needs a shift and a package, such as D1 / PKG-A.', "W002, 2027-01-05: the same place twice.",
    ]);
    expect(compare(["Name", "2027-01-04"]).errors).toEqual(['The first row needs a column "Worker ID".']);
    expect(compare(["Worker ID", "Monday"]).errors[0]).toMatch(/needs days/);
  });
  it("reads dates as Excel writes them, and leaves out days that are over", () => {
    const { changes } = compare(["Worker ID", new Date("2027-01-04T00:00:00Z"), "5/1/2027", "2027-01-03"], ["W002", "OFF", "REST", "nonsense"]);
    expect(changes).toEqual(["W002 2027-01-04 nothing > OFF", "W002 2027-01-05 nothing > REST"]);
    expect(compare(["Worker ID", "2027-05-01"], ["W002", "OFF"]).errors).toEqual(["2027-05-01: the roster goes up to 3 months ahead."]);
  });
});

describe("swapping and moving", () => {
  const trades = [{ id: "rig", name: "Rigger" }, { id: "weld", name: "Welder" }];
  it("gives each the work of the other, in their own trade unless the job needs another", () => {
    const both = { w1: { "2027-01-04": { places: [{ shift: "Day" as const, package_id: "a", role_id: "rig" }] } }, w2: { "2027-01-04": { places: [{ shift: "Night" as const, package_id: "b", role_id: "signal" }] }, "2027-01-05": { off: "Off" as const } } };
    expect(swapWorkers(w1, w2, ["2027-01-04", "2027-01-05", "2027-01-06"], both, trades)).toEqual([
      { worker: "w2", day: "2027-01-04", places: [{ shift: "Day", package_id: "a" }] }, { worker: "w1", day: "2027-01-04", places: [{ shift: "Night", package_id: "b", role_id: "signal" }] },
      { worker: "w2", day: "2027-01-05" }, { worker: "w1", day: "2027-01-05", off: "Off" },
    ]);
  });
  it("moves a day", () => {
    const after = withChanges(grid, moveDay("w1", "2027-01-04", "2027-01-05", grid));
    expect([dayCode(after.w1["2027-01-04"], lists), dayCode(after.w1["2027-01-05"], lists)]).toEqual(["REST", "D1 / PKG-A"]);
  });
});

describe("warnings about hours", () => {
  /** 2027-01-04 is a Monday. One letter a day: d 8 h, n 11 h, x 13.5 h, a dot for off. */
  const plan = (letters: string, from = "2027-01-04"): WorkerDays =>
    Object.fromEntries([...letters].flatMap((l, i): [string, GridDay][] => (l === "." ? [] : [[addDays(from, i), { places: [{ shift: "Day", shift_id: { d: "D1", n: "N1", x: "X" }[l], package_id: "a" }] }]])));
  const kinds = (letters: string, days = 14) => planWarnings(plan(letters), lists.shifts, "2027-01-04", addDays("2027-01-04", days - 1)).map((w) => w.kind);
  it("counts the hours of a shift without its break, also past midnight", () => {
    expect(lists.shifts.map(shiftHours)).toEqual([8, 11, 13.5]);
  });
  it("is silent for 5 days of 8 hours, and for 4334", () => {
    expect(kinds("ddddd..ddddd..ddddd..")).toEqual([]);
    expect(kinds("nnnn...nnn....nnnn...", 21)).toEqual([]);
  });
  it("warns above 12 hours a day", () => expect(kinds("x")).toEqual(["day"]));
  it("warns after 12 days in a row, also when they begin before the screen", () => {
    expect(kinds("dddddddddddd.")).toEqual([]);
    expect(kinds("ddddddddddddd.")).toEqual(["rest"]);
    expect(planWarnings(plan("ddddddddddddd."), lists.shifts, "2027-01-15", "2027-01-16").map((w) => w.kind)).toEqual(["rest"]);
  });
  it("warns above 44 hours on average over 3 weeks, and above 72 hours of overtime in a month", () => {
    expect(kinds("dddddd.dddddd.dddddd.", 21)).toEqual(["week"]);
    expect(kinds("nnnnnn.nnnnnn.nnnnnn.nnnnnn.", 28)).toEqual(["week"]);
    expect(kinds("nnnnnn.nnnnnn.nnnnnn.nnnnnnn", 28)).toEqual(["week", "overtime"]);
  });
  it("loads enough days around the screen", () => {
    expect(warningRange("2027-01-25", "2027-02-07")).toEqual({ from: "2027-01-01", to: "2027-02-28" });
    expect(warningRange("2027-02-01", "2027-02-14")).toEqual({ from: "2027-01-12", to: "2027-02-28" });
  });
});

it("words a pattern", () => {
  const p = { steps: [{ days: 2, on: true }, { days: 2, on: true, shift_id: "N1" }, { days: 1, on: false }] };
  expect([patternWords(p, lists.shifts), patternLength(p), patternDays(p)[3]]).toEqual(["2 on, 2 on N1, 1 off", 5, "on 2 of 2"]);
});
