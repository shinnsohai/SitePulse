import { readFileSync } from "node:fs";
import readExcelFile from "read-excel-file/node";
import { describe, expect, it } from "vitest";
import type { PayItem, WorkerPay } from "@/lib/database.types";
import { NEW_LINES, NEW_SETTINGS } from "@/lib/pay";
import { type Cell, parseRules, parseWorkersPay, payChanges, type PaySet, type PayWorker, rulesChanges, rulesSheets, type Sheets, workerLowPay, workersSheets } from "@/lib/pay-excel";
import { excelSheets } from "@/lib/table-file";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const TODAY = "2027-01-15";
const version = { id: uuid(90), set_id: uuid(1), from_date: "2026-12-01", settings: NEW_SETTINGS, lines: NEW_LINES, saved_by_name: null, saved_at: "" };
const sets: PaySet[] = [{ id: uuid(1), name: "Hourly workers", note: null, basis: "hour", is_active: true, created_at: "", versions: [version] }];
const items: PayItem[] = [{ id: uuid(5), name: "Dormitory", kind: "deduction", unit: "month", reduces: false, is_active: true, created_at: "" }];
const pay: WorkerPay = { id: uuid(70), worker_id: uuid(20), from_date: "2027-01-01", set_id: uuid(1), rate: 12.5, own: { OT: "1.5x" }, items: { [uuid(5)]: 150 }, min_hours: null, rest_day: null, cpf: false, group_id: null, saved_by_name: null, saved_at: "" };
const workers: PayWorker[] = [
  { id: uuid(20), worker_code: "W001", full_name: "Test One", pays: [pay], leave: { worker_id: uuid(20), joined_on: "2025-03-01", annual_days: null, opening_year: 2027, carried: 2, annual_used: 0, sick_used: 0, hospital_used: 0 } },
  { id: uuid(21), worker_code: "W002", full_name: "Test Two", pays: [], leave: null },
];
/** Through a real Excel file, as an admin would. */
const roundTrip = async (sheets: Sheets): Promise<Sheets> => {
  const blob = await excelSheets(sheets);
  return readExcelFile(Buffer.from(await blob.arrayBuffer()));
};
const edit = (sheets: Sheets, sheet: string, row: number, column: string, value: Cell): Sheets =>
  sheets.map((s) => (s.sheet === sheet ? { ...s, data: s.data.map((r, i) => (i === row ? r.map((c, j) => (s.data[0][j] === column ? value : c)) : r)) } : s));
const readPay = (s: Sheets) => parseWorkersPay(s, workers, sets, items, 2027);

describe("the file of pay rules", () => {
  it("comes back the same, and changes nothing", async () => {
    const parsed = parseRules(await roundTrip(rulesSheets(sets, items, TODAY)), sets, TODAY);
    expect(parsed.errors).toEqual([]);
    expect(parsed.sets).toEqual([{ id: uuid(1), name: "Hourly workers", note: null, basis: "hour", settings: NEW_SETTINGS, lines: NEW_LINES }]);
    expect(rulesChanges(parsed, sets, items, TODAY)).toEqual([]);
  });
  it("says what will change, and adds sets and pay items", () => {
    let file = edit(rulesSheets(sets, items, TODAY), "Rules", 2, "Amount", 2);
    file = edit(file, "Settings", 1, "Minimum hours a month", 200);
    const settings = file.find((s) => s.sheet === "Settings")!.data[1];
    file = file.map((s) =>
      s.sheet === "Rules" ? { ...s, data: [...s.data, ["Night crew", "Night time", "night shift", null, null, "$ a day", "30", null, null]] }
      : s.sheet === "Settings" ? { ...s, data: [...s.data, ["Night crew", ...settings.slice(1)]] }
      : s.sheet === "Pay items" ? { ...s, data: [...s.data, ["Transport", "allowance", "DAY WORKED", "no", "yes"]] } : s);
    const parsed = parseRules(file, sets, TODAY);
    expect(parsed.errors).toEqual([]);
    expect(rulesChanges(parsed, sets, items, TODAY)).toEqual([
      { name: "Pay items", changes: ["Add Transport: Allowance, Day worked"] },
      { name: "Hourly workers", changes: ["Minimum hours a month: none → 200", "Overtime: Normal day, over 8 hours, 1.5x rate, own OT → Normal day, over 8 hours, 2x rate, own OT"] },
      { name: "Night crew", changes: ["New rule set with 1 rule"] },
    ]);
  });
  it("names the place of each mistake", () => {
    const start = rulesSheets(sets, items, TODAY);
    const errors = (s: Sheets) => parseRules(s, sets, TODAY).errors;
    expect(errors(edit(start, "Rules", 2, "After hours", 7))).toEqual(["Hourly workers, Overtime: Normal time and Overtime both pay for some of the same hours."]);
    expect(errors(edit(start, "Rules", 1, "Amount", "a lot"))).toEqual(["Hourly workers, Normal time: Enter a number for what the rule pays."]);
    expect(errors(edit(start, "Rules", 1, "When", "Sometimes"))).toEqual(["Hourly workers, Normal time: Choose when the rule applies."]);
    expect(errors(edit(start, "Settings", 1, "Leave paid", "maybe"))).toEqual(["Hourly workers, Leave paid: Write Yes or No."]);
    expect(errors(edit(start, "Rules", 1, "Rule set", "Other"))[0]).toBe("Other is new, so it needs a row in the sheet Settings.");
    expect(errors([{ sheet: "Sheet1", data: [["a"]] }])[0]).toMatch(/has no pay rules/);
  });
});

describe("the file of workers' pay", () => {
  it("has a column for every pay item, comes back the same, and leaves empty rows alone", async () => {
    const file = await roundTrip(workersSheets(workers, sets, items, TODAY));
    expect(file[0].data[0]).toContain("Dormitory");
    const parsed = readPay(file);
    expect([parsed.errors, parsed.skipped]).toEqual([[], 1]);
    expect(parsed.rows).toHaveLength(1);
    expect(payChanges(parsed.rows[0], workers[0], sets, items)).toEqual([]);
  });
  it("reads dates and rates as people type them, and says what changes", () => {
    let file = workersSheets(workers, sets, items, TODAY);
    for (const [column, value] of [["Rule set", "hourly WORKERS"], ["Pay from", "1/2/2027"], ["Rate", "$13.00"], ["Rest day", "2 X"], ["Started work on", "15/06/2026"], ["CPF applies", "yes"], ["Dormitory", 120]] as const) file = edit(file, "Workers' pay", 2, column, value);
    const parsed = readPay(file);
    expect(parsed.errors).toEqual([]);
    expect(payChanges(parsed.rows[1], workers[1], sets, items)).toEqual([
      "From 1 Feb 2027", "Rule set: none → Hourly workers", "Rate: none → $13.00", "Own Rest day: none → 2x", "Dormitory: none → 120", "CPF applies: No → Yes", "Started work on: none → 15 Jun 2026",
    ]);
  });
  it("keeps what a missing column held, and empties what was emptied", () => {
    const [sheet] = workersSheets(workers, sets, items, TODAY);
    const without = sheet.data.map((r) => r.filter((_, i) => sheet.data[0][i] !== "Dormitory"));
    expect(readPay([{ sheet: "Workers' pay", data: without }]).rows[0].pay?.items).toEqual({ [uuid(5)]: 150 });
    expect(readPay(edit([sheet], "Workers' pay", 1, "Dormitory", null)).rows[0].pay?.items).toEqual({});
  });
  it("names the row of each mistake, and a column that it does not know", () => {
    const file = workersSheets(workers, sets, items, TODAY);
    const errors = (column: string, value: Cell) => readPay(edit(file, "Workers' pay", 1, column, value)).errors;
    expect(errors("Worker ID", "W999")).toEqual(["Row 2 (W999): there is no such worker in your list."]);
    expect(errors("Rule set", "Nobody")).toEqual(["Row 2 (W001): there is no rule set Nobody."]);
    expect(errors("Rate", null)).toEqual(["Row 2 (W001): Enter a number for the rate."]);
    expect(errors("OT", "double")).toEqual(["Row 2 (W001): Write a worker's own rate as 1.5x or as dollars, such as 24.50."]);
    expect(errors("Dormitory", "free")).toEqual(["Row 2 (W001): Dormitory: write an amount from 0."]);
    expect(errors("Pay from", "31/02/2027")).toEqual(["Row 2 (W001): Choose a start date from 1 December 2026."]);
    expect(readPay([{ sheet: "Workers' pay", data: [[...file[0].data[0], "Bicycle"], ...file[0].data.slice(1)] }]).errors).toEqual(["These columns are not known: Bicycle. Add them as pay items first."]);
  });
  it("puts workers in a cost group by its name, and keeps the group when the column is missing", () => {
    const groups = [{ id: uuid(40), name: "R1, dormitory", saved_by_name: null, saved_at: "", created_at: "" }];
    const member = workers.map((w) => ({ ...w, pays: w.pays.map((p) => ({ ...p, group_id: uuid(40) })) }));
    const read = (list: PayWorker[], change: (s: Sheets) => Sheets) => parseWorkersPay(change(workersSheets(list, sets, items, TODAY, groups)), list, sets, items, 2027, groups);
    expect(read(workers, (s) => edit(s, "Workers' pay", 1, "Cost group", "r1, Dormitory")).rows[0].pay).toMatchObject({ group_id: uuid(40) });
    expect(read(workers, (s) => edit(s, "Workers' pay", 1, "Cost group", "R9")).errors).toEqual([expect.stringMatching(/there is no cost group R9/)]);
    expect(read(member, (s) => edit(s, "Workers' pay", 1, "Cost group", null)).rows[0].pay).toMatchObject({ group_id: null });
    const without = (s: Sheets) => s.map((x) => (x.sheet === "Workers' pay" ? { ...x, data: x.data.map((row) => row.filter((_, i) => x.data[0][i] !== "Cost group")) } : x));
    expect(read(member, without).rows[0].pay).toMatchObject({ group_id: uuid(40) });
  });
  it("finds an own rate below MOM's minimum", () => {
    const row = readPay(edit(workersSheets(workers, sets, items, TODAY), "Workers' pay", 1, "OT", "1.2x")).rows[0].pay!;
    expect(workerLowPay(row, sets).some((w) => w.startsWith("Normal day"))).toBe(true);
  });
});

it("keeps the Excel reader out of pages that do not need it", () => {
  expect(readFileSync("src/lib/table-file.ts", "utf8")).not.toMatch(/^import .*excel-file/m);
});
