import readExcelFile from "read-excel-file/node";
import { describe, expect, it } from "vitest";
import type { ReportRow } from "@/lib/claims";
import { claimChanges, type ClaimSetup, parseClaims, rateSheets, reportSheets } from "@/lib/claims-excel";
import type { Cell, Sheets } from "@/lib/pay-excel";
import { excelSheets } from "@/lib/table-file";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const setup: ClaimSetup = {
  clients: [{ id: uuid(1), name: "Big Build", created_at: "" }],
  packages: [{ id: uuid(10), code: "P-1", name: "One", site: "North", is_active: true, client_id: uuid(1) }, { id: uuid(11), code: "P-2", name: "Two", site: null, is_active: true, client_id: null }],
  roles: [{ id: uuid(20), name: "Welder", is_active: true }],
  rates: [{ id: uuid(30), client_id: uuid(1), package_id: null, role_id: uuid(20), from_date: "2026-12-01", nt: 22.5, ot: 30, bonus: null, sunday: 45, holiday: null, saved_by_name: null, saved_at: "" }],
};
const roundTrip = async (sheets: Sheets): Promise<Sheets> => readExcelFile(Buffer.from(await (await excelSheets(sheets)).arrayBuffer()));
const withRows = (sheet: string, ...rows: Cell[][]): Sheets => rateSheets(setup).map((s) => (s.sheet === sheet ? { ...s, data: [...s.data, ...rows] } : s));

describe("the file of claim rates", () => {
  it("comes back the same, and changes nothing", async () => {
    const parsed = parseClaims(await roundTrip(rateSheets(setup)), setup);
    expect(parsed).toMatchObject({ errors: [], clients: [], rates: [{ client: "Big Build", package_id: null, role_id: uuid(20), from_date: "2026-12-01", nt: 22.5, ot: 30, bonus: null, sunday: 45, holiday: null }] });
    expect(claimChanges(parsed, setup)).toEqual([]);
  });
  it("adds clients and rates, and says what changes", () => {
    const file = withRows("Claim rates", ["big build", "All", "welder", "2027-02-01", 25, 30, null, 45, null], ["New Co", "p-2", "All", "2027-01-01", "18", null, null, null, null])
      .map((s) => (s.sheet === "Packages" ? { ...s, data: s.data.map((r) => (r[0] === "P-2" ? [...r.slice(0, 3), "New Co"] : r)) } : s));
    const parsed = parseClaims(file, setup);
    expect(parsed.errors).toEqual([]);
    expect(parsed.clients).toEqual([{ name: "New Co" }]);
    expect(claimChanges(parsed, setup)).toEqual([
      { name: "New clients", changes: ["New Co"] },
      { name: "Clients of packages", changes: ["P-2: no client → New Co"] },
      { name: "New Co, P-2, all roles, from 1 Jan 2027", changes: ["NT: $18.00"] },
      { name: "Big Build, all packages, Welder, from 1 Feb 2027", changes: ["NT: $22.50 → $25.00"] },
    ]);
  });
  it("names the row of every mistake", () => {
    const parsed = parseClaims(withRows("Claim rates",
      ["", "All", "All", "2027-01-01", 20], ["Big Build", "P-9", "All", "2027-01-01", 20], ["Big Build", "All", "Diver", "2027-01-01", 20], ["Big Build", "All", "All", "2027-01-01", null], ["Big Build", "All", "All", "2027-01-01", -5], ["Big Build", "All", "Welder", "2026-12-01", 20]), setup);
    expect(parsed.errors.map((e) => e.match(/row (\d+)/)?.[1])).toEqual(["3", "4", "5", "6", "7", "8"]);
    expect(parseClaims([], setup).errors).not.toEqual([]);
  });
});

it("writes every day and the totals of each kind", () => {
  const row: ReportRow = { key: "1", day: "2027-01-04", workerId: "a", code: "W1", worker: "Test One", company: "Alpha", site: "North", package: "P-1", role: "Welder", client: "Big Build", off: null, hours: { nt: 8, ot: 2, bonus: 0, other: 0 }, claimed: 240, pay: 110, cost: 20, problems: [], logs: [] };
  const sheets = reportSheets([row, { ...row, key: "2", day: "2027-01-05", claimed: null, problems: ["rate"] }]);
  expect(sheets.map((s) => s.sheet)).toEqual(["Every day", "By worker", "By site", "By package", "By role", "By client", "By workers company"]);
  expect(sheets[0].data[1].slice(8)).toEqual([8, 2, 0, 0, 10, 240, 110, 20, 110, ""]);
  // Without a rate there is no difference, and the day is not in the totals of money.
  expect(sheets[0].data[2].slice(13)).toEqual([null, 110, 20, null, "No claim rate"]);
  expect(sheets[1].data.slice(1)).toEqual([["Test One (W1)", 1, 2, 20, 240, 110, 20, 110, 1], ["Total", 1, 2, 20, 240, 110, 20, 110, 1]]);
});
