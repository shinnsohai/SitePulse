import { describe, expect, it } from "vitest";
import { claimItems, claimOfDay, type ClaimFacts, fixedCharges, hoursWithin, lineFor, Tally, tallyOf, workingDays } from "@/lib/claim-sheets";
import type { ClaimLine } from "@/lib/database.types";

let n = 0;
const line = (more: Partial<ClaimLine>): ClaimLine => ({
  id: `l${++n}`, place: n, sheet_id: "s1", role_id: "rigger", name: null, basis: "day", price: 160, day_hours: 8, month_days: null, ot_price: 20, sunday_times: null, holiday_times: null, night_times: null, night_from: null, night_to: null,
  code: null, ot_code: null, ordered: null, ot_ordered: null, used_before: 0, ot_used_before: 0, from_date: "2026-12-01", to_date: null, saved_by_name: null, saved_at: "", ...more,
});
const JAN = Array.from({ length: 31 }, (_, i) => `2027-01-${String(i + 1).padStart(2, "0")}`);
const holidays = new Set(["2027-01-01"]);
const roles = [{ id: "rigger", name: "Rigger" }, { id: "cleaner", name: "Cleaner" }];
const facts = (...lines: ClaimLine[]): ClaimFacts => ({ sheets: [], lines, sheetOf: new Map([["p1", "s1"], ["p2", "s2"]]), roles: new Map(roles.map((r) => [r.name, r.id])), holidays, workingDays: workingDays(JAN, holidays) });
/** On site from a time for so many hours, of which one is the meal break when over 8. */
const day = (date: string, from: string, hours: number, role = "Rigger", paid = hours > 8 ? hours - 1 : hours) => {
  const start = Date.parse(`${date}T${from}:00+08:00`);
  return { day: date, nt: Math.min(8, paid), ot: Math.max(0, Math.min(2, paid - 8)), bonus: Math.max(0, paid - 10), other: null, records: [{ package_id: "p1", role, night: false, hours, from: new Date(start).toISOString(), until: new Date(start + hours * 3_600_000).toISOString() }] };
};
const partsOf = (l: ClaimLine, d: ReturnType<typeof day>) => claimOfDay(d, facts(l))[0].parts.map((p) => [p.kind, p.why, Number(p.qty.toFixed(4)), Number(p.price.toFixed(4)), Number(p.amount.toFixed(2))]);

describe("what a day is claimed at", () => {
  it("is man-days and overtime after the hours of the sheet", () => {
    // 8 am to 9 pm is 12 paid hours.
    expect(partsOf(line({}), day("2027-01-04", "08:00", 13))).toEqual([["normal", "", 1, 160, 160], ["ot", "", 4, 20, 80]]);
    // A 9-hour man-day at $100: the ninth hour is not overtime.
    expect(partsOf(line({ price: 100, day_hours: 9, ot_price: 11.67 }), day("2027-01-04", "07:00", 11))).toEqual([["normal", "", 1, 100, 100], ["ot", "", 1, 11.67, 11.67]]);
    expect(partsOf(line({}), day("2027-01-04", "08:00", 4))).toEqual([["normal", "", 0.5, 160, 80]]);
  });
  it("is a monthly price by the days worked", () => {
    const monthly = { basis: "month" as const, price: 2730, ot_price: null };
    expect(partsOf(line({ ...monthly, month_days: 26 }), day("2027-01-04", "08:00", 9))).toEqual([["normal", "", 0.0385, 2730, 105]]);
    // January 2027 has 25 Mondays to Saturdays that are no holiday. Working all of them is the whole price.
    const l = line(monthly);
    const use = JAN.filter((d) => d !== "2027-01-01" && new Date(d).getUTCDay() !== 0).map((d) => ({ workers: 1, day: day(d, "08:00", 9) }));
    expect(use).toHaveLength(25);
    expect([...tallyOf(use, facts(l), JAN, "2027-01-31").parts.values()][0]).toMatchObject({ qty: expect.closeTo(1), amount: expect.closeTo(2730) });
  });
  it("costs more on a Sunday, a public holiday and at night, and only the highest counts", () => {
    const l = line({ basis: "hour", price: 10, ot_price: 14, sunday_times: 1.5, holiday_times: 2, night_times: 1.5, night_from: "00:00", night_to: "07:30" });
    expect(partsOf(l, day("2027-01-03", "08:00", 11))).toEqual([["normal", "Sunday", 8, 15, 120], ["ot", "Sunday", 2, 15, 30]]);
    expect(partsOf(l, day("2027-01-01", "08:00", 8))).toEqual([["normal", "Public holiday", 8, 20, 160]]);
    // 10 pm to 7 am on a weekday: 2 hours before midnight and 7 after it, of which 8 are paid.
    expect(partsOf(l, day("2027-01-04", "22:00", 9))).toEqual([["normal", "", 1.7778, 10, 17.78], ["normal", "Night", 6.2222, 15, 93.33]]);
    expect(partsOf(l, day("2027-01-03", "00:00", 4))).toEqual([["normal", "Sunday", 4, 15, 60]]);
    // Overtime is never charged below its own price.
    expect(partsOf(line({ sunday_times: 1.1, ot_price: 30 }), day("2027-01-03", "08:00", 10))[1]).toEqual(["ot", "Sunday", 1, 30, 30]);
  });
  it("gives the normal hours to the first place of the day", () => {
    const d = day("2027-01-04", "08:00", 5);
    const two = { ...d, nt: 8, ot: 2, records: [...d.records, { ...d.records[0], role: "Cleaner" }] };
    const places = claimOfDay(two, facts(line({}), line({ role_id: "cleaner", price: 80, ot_price: null })));
    expect(places.map((p) => p.parts.map((x) => [x.kind, x.hours, x.amount]))).toEqual([[["normal", 5, 100]], [["normal", 3, 30], ["ot", 2, 20]]]);
  });
  it("is nothing without a sheet, a price or settled hours", () => {
    const d = day("2027-01-04", "08:00", 8);
    expect(claimOfDay({ ...d, nt: null }, facts(line({})))[0]).toMatchObject({ unsettled: true, parts: [] });
    expect(claimOfDay(day("2027-01-04", "08:00", 8, "Painter"), facts(line({})))[0]).toMatchObject({ sheetId: "s1", line: undefined });
    expect(claimOfDay(day("2026-11-30", "08:00", 8), facts(line({})))[0].line).toBeUndefined();
  });
});

it("finds the price of the role that has started and not ended, or the one for other roles", () => {
  const lines = [line({ id: "old" }), line({ id: "new", from_date: "2027-02-01", to_date: "2027-02-28" }), line({ id: "rest", role_id: null }), line({ id: "bins", role_id: null, basis: "fixed", name: "Bins" })];
  expect([lineFor(lines, "rigger", "2027-01-31"), lineFor(lines, "rigger", "2027-02-01"), lineFor(lines, "rigger", "2027-03-01"), lineFor(lines, "cleaner", "2027-01-01")].map((l) => l?.id)).toEqual(["old", "new", "old", "rest"]);
});

it("counts the hours between two times, also over midnight", () => {
  const at = (s: string) => Date.parse(`${s}:00+08:00`);
  expect(hoursWithin(at("2027-01-04T20:00"), at("2027-01-05T08:00"), "22:00", "07:00")).toBe(9);
  expect(hoursWithin(at("2027-01-05T01:00"), at("2027-01-05T23:00"), "22:00", "07:00")).toBe(7);
  expect(hoursWithin(at("2027-01-04T08:00"), at("2027-01-04T17:00"), "22:00", "07:00")).toBe(0);
});

it("charges a fixed price for the part of the month that it runs", () => {
  const bins = line({ basis: "fixed", name: "Bins", role_id: null, price: 310, to_date: "2027-01-10" });
  expect(fixedCharges([bins], JAN, "2027-01-31")).toMatchObject([{ amount: expect.closeTo(100), last: "2027-01-10" }]);
  // A new price takes over from its day.
  expect(fixedCharges([{ ...bins, to_date: null }, line({ basis: "fixed", name: "bins", role_id: null, price: 620, from_date: "2027-01-31" })], JAN, "2027-01-31").map((c) => Math.round(c.amount))).toEqual([300, 20]);
});

it("makes the items of a claim, with what was ordered and used", () => {
  const old = line({ id: "a", code: "3001", ot_code: "3002", ordered: 100, ot_ordered: 40, used_before: 10 });
  const now = { ...old, id: "b", place: 99, price: 170, from_date: "2027-01-01" };
  const other = line({ id: "c", role_id: null, name: "General worker", sunday_times: 1.5 });
  const bins = line({ id: "d", basis: "fixed", name: "Bins", role_id: null, price: 300, ordered: 17 });
  const f = facts(old, now, other, bins);
  const december = tallyOf([{ workers: 5, day: day("2026-12-07", "08:00", 9) }], f, ["2026-12-07"], "2026-12-07");
  const january = tallyOf([{ workers: 3, day: day("2027-01-04", "08:00", 11) }, { workers: 2, day: day("2027-01-03", "08:00", 9, "Painter") }, { workers: 9, day: day("2027-01-20", "08:00", 9) }], f, JAN, "2027-01-19");
  const items = claimItems("s1", f.lines, roles, january, [december], JAN, 25).map((i) => [i.code, i.name, i.unit, i.qty, i.price, i.amount, i.ordered, i.used]);
  expect(items).toEqual([
    ["3001", "Rigger", "Man-day", 3, 170, 510, 100, 18],
    ["3002", "Rigger, overtime", "Hour", 6, 20, 120, 40, 6],
    ["", "General worker", "Man-day", 0, 160, 0, null, 2],
    ["", "General worker, Sunday (x 1.5)", "Man-day", 2, 240, 480, null, null],
    ["", "General worker, overtime", "Hour", 0, 20, 0, null, 0],
    ["", "Bins", "Month", 0.6129, 300, 183.87, 17, 1.61],
  ]);
  expect(claimItems("s2", f.lines, roles, new Tally(), [], JAN, 25)).toEqual([]);
});
