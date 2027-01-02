import readExcelFile from "read-excel-file/node";
import { describe, expect, it } from "vitest";
import type { ReportRow } from "@/lib/claims";
import type { ClaimLine } from "@/lib/database.types";
import { claimChanges, claimSheets, type ClaimSetup, parseClaims, reportSheets, setupSheets } from "@/lib/claims-excel";
import type { Cell, Sheets } from "@/lib/pay-excel";
import { excelSheets } from "@/lib/table-file";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const line = (more: Partial<ClaimLine>): ClaimLine => ({
  id: uuid(30), place: 1, sheet_id: uuid(5), role_id: uuid(20), name: null, basis: "day", price: 160, day_hours: 8, month_days: null, ot_price: 20, sunday_times: 1.5, holiday_times: 1.5, night_times: 1.5, night_from: "22:00", night_to: "07:30",
  code: "3085280", ot_code: null, ordered: 1410, ot_ordered: 4230, used_before: 12.5, ot_used_before: 0, from_date: "2026-08-07", to_date: null, saved_by_name: null, saved_at: "", ...more,
});
const setup: ClaimSetup = {
  clients: [{ id: uuid(1), name: "Big Build", created_at: "" }],
  packages: [{ id: uuid(10), code: "P-1", name: "One", site: "North", is_active: true, sheet_id: uuid(5) }, { id: uuid(11), code: "P-2", name: "Two", site: null, is_active: true, sheet_id: null }],
  roles: [{ id: uuid(20), name: "Welder", is_active: true }],
  sheets: [{ id: uuid(5), client_id: uuid(1), name: "BB-01", created_at: "" }],
  lines: [
    line({}), line({ id: uuid(31), role_id: null, name: "General worker", basis: "month", price: 2730, month_days: 26, ot_price: null, sunday_times: null, holiday_times: null, night_times: null, night_from: null, night_to: null, code: null }),
    line({ id: uuid(32), role_id: null, name: "Bins", basis: "fixed", price: 300, ot_price: null, sunday_times: null, holiday_times: null, night_times: null, night_from: null, night_to: null, ot_ordered: null, to_date: "2027-02-28" }),
  ],
};
const roundTrip = async (sheets: Sheets): Promise<Sheets> => readExcelFile(Buffer.from(await (await excelSheets(sheets)).arrayBuffer()));
const withRows = (sheet: string, ...rows: Cell[][]): Sheets => setupSheets(setup).map((s) => (s.sheet === sheet ? { ...s, data: [...s.data, ...rows] } : s));
/** The cells up to "Hours a day", then the rest empty until the first day. */
const price = (sheet: string, role: string, name: string, basis: string, amount: Cell, ot: Cell, hours: Cell, from: Cell): Cell[] => [sheet, role, name, basis, amount, ot, hours, ...Array(12).fill(null), from, null];

describe("the file of claim sheets", () => {
  it("comes back the same, and changes nothing", async () => {
    const parsed = parseClaims(await roundTrip(setupSheets(setup)), setup);
    expect(parsed.errors).toEqual([]);
    expect(parsed.lines.map((l) => l.id)).toEqual([uuid(30), uuid(31), uuid(32)]);
    expect(parsed.lines[0]).toMatchObject({ sheet: "BB-01", role_id: uuid(20), price: 160, sunday_times: 1.5, night_from: "22:00", code: "3085280", used_before: 12.5, from_date: "2026-08-07", to_date: null });
    expect(claimChanges(parsed, setup)).toEqual([]);
  });
  it("adds clients, sheets and prices, and says what changes", () => {
    const file = [...withRows("Prices", price("new-01", "other roles", "", "man day", "100", 11.67, 9, "2027-01-01"), price("BB-01", "welder", "", "Man-day", 170, 20, null, "01/02/2027"))]
      .map((s) => (s.sheet === "Claim sheets" ? { ...s, data: [...s.data, ["NEW-01", "New Co"]] } : s.sheet === "Packages" ? { ...s, data: s.data.map((r) => (r[0] === "P-2" ? [...r.slice(0, 3), "NEW-01"] : r)) } : s));
    const parsed = parseClaims(file, setup);
    expect(parsed.errors).toEqual([]);
    expect(claimChanges(parsed, setup)).toEqual([
      { name: "New clients", changes: ["New Co"] },
      { name: "Claim sheets", changes: ["NEW-01: new, for New Co"] },
      { name: "Claim sheets of packages", changes: ["P-2: none → NEW-01"] },
      { name: "NEW-01, Other roles, from 1 Jan 2027", changes: ["Price for a: Man-day", "Price: $100.00", "Overtime an hour: $11.67", "Hours a day: 9"] },
      { name: "BB-01, Welder, from 1 Feb 2027", changes: ["Price for a: Man-day", "Price: $170.00", "Overtime an hour: $20.00", "Hours a day: 8"] },
    ]);
  });
  it("names the row of every mistake", () => {
    const parsed = parseClaims(withRows("Prices",
      price("", "Welder", "", "Hour", 20, null, null, "2027-01-01"), price("BB-09", "Welder", "", "Hour", 20, null, null, "2027-01-01"), price("BB-01", "Diver", "", "Hour", 20, null, null, "2027-01-01"), price("BB-01", "Welder", "", "Week", 20, null, null, "2027-01-01"),
      price("BB-01", "Welder", "", "Hour", null, null, null, "2027-01-01"), price("BB-01", "Welder", "", "Hour", 20, null, null, null), price("BB-01", "", "", "Fixed charge", 20, null, null, "2027-01-01"), price("BB-01", "Welder", "", "Man-day", 20, null, null, "2026-08-07")), setup);
    expect(parsed.errors.map((e) => e.match(/row (\d+)/)?.[1])).toEqual(["5", "6", "7", "8", "9", "10", "11", "12"]);
    expect(parseClaims([], setup).errors).not.toEqual([]);
  });
});

it("writes a claim with its total, and no pay", async () => {
  const item = { key: "1", code: "3085280", name: "Welder", unit: "Man-day", qty: 2, price: 160, amount: 320, ordered: 1410, used: 14.5 };
  const sheets = claimSheets("BB-01", "Big Build", "2027-01", "2027-01-04", [item], [{ day: "2027-01-04", code: "W1", worker: "Test One", role: "Welder", package: "P-1", qty: 2, unit: "Man-day", ot: 0, amount: 320 }]);
  const back = await roundTrip(sheets);
  expect(back[0].data[0].slice(0, 2)).toEqual(["Claim sheet", "BB-01"]);
  expect(back[0].data.slice(-2)).toEqual([[1, "3085280", "Welder", "Man-day", 2, 160, 320, 1410, 14.5, 1395.5], [null, null, "Total before GST", null, null, null, 320, null, null, null]]);
  expect(JSON.stringify(back)).not.toMatch(/\bpay\b|cost/i);
});

it("writes every day and the totals of each kind", () => {
  const row: ReportRow = { key: "1", day: "2027-01-04", workerId: "a", code: "W1", worker: "Test One", company: "Alpha", site: "North", package: "P-1", role: "Welder", client: "Big Build", sheet: "BB-01", parts: [], off: null, hours: { nt: 8, ot: 2, bonus: 0, other: 0 }, claimed: 240, pay: 110, sub: 0, cost: 20, problems: [], logs: [] };
  const sheets = reportSheets([row, { ...row, key: "2", day: "2027-01-05", claimed: null, problems: ["price"] }]);
  expect(sheets.map((s) => s.sheet)).toEqual(["Every day", "By worker", "By site", "By package", "By role", "By client", "By claim sheet", "By workers company"]);
  expect(sheets[0].data[1].slice(9)).toEqual([8, 2, 0, 0, 10, 240, 110, 0, 20, 110, ""]);
  // Without a price there is no difference, and the day is not in the totals of money.
  expect(sheets[0].data[2].slice(14)).toEqual([null, 110, 0, 20, null, "Role has no price"]);
  expect(sheets[1].data.slice(1)).toEqual([["Test One (W1)", 1, 2, 20, 240, 110, 0, 20, 110, 1], ["Total", 1, 2, 20, 240, 110, 0, 20, 110, 1]]);
});
