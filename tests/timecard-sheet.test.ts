import { describe, expect, it } from "vitest";
import writeExcelFile from "write-excel-file/node";
import type { TimecardDay } from "@/lib/database.types";
import type { SheetCard } from "@/lib/timecard";
import { excelRows, picturesToPdf } from "@/lib/timecard-files";
import { type Sheet, tabNames, timecardSheet } from "@/lib/timecard-sheet";

const day = (date: string, more: Partial<TimecardDay> = {}): TimecardDay => ({
  day: date, state: "signed", nt: 8, ot: 2, bonus: 1, other: null, other_reason: null, other_by: null, packages: "P1", records: [], leave_kind: null,
  content: "x", signature_id: "mine", signed_at: null, on_behalf_name: null, on_behalf_reason: null, ...more,
});
const card = (days: TimecardDay[], more: Partial<SheetCard> = {}): SheetCard => ({
  id: "1", worker_code: "W001", worker_name: "Ali Test", trade: null, fin: "G0000001X", wp_company: "Example Pte Ltd", payout_company: "Other Pte Ltd",
  nt: 0, ot: 0, bonus: 0, other: 0, days_recorded: days.filter((d) => d.nt !== null).length, unsigned: 0, blocked: 0, late: 0, state: "approved", content: "x",
  worker_signature_id: "mine", worker_signed_at: null, approval_id: null, admin_name: "Ben Admin", admin_signature_id: "boss", approved_at: null, early_last_day: null, early_kind: null, early_note: null, early_by: null, days,
  month: "2027-01", holidays: ["2027-01-01"], logo: "logo.png", signatures: { mine: "mine.png", boss: "boss.png" }, ...more,
});
const at = (sheet: Sheet, address: string) => {
  const [, letters, row] = /^([A-O])(\d+)$/.exec(address)!;
  return sheet.cells.find((c) => c.row === Number(row) - 1 && c.column === letters.charCodeAt(0) - 65);
};
const values = (sheet: Sheet, ...addresses: string[]) => addresses.map((a) => at(sheet, a)?.value);

describe("the Monthly Timesheet", () => {
  const sheet = timecardSheet(card([
    day("2027-01-04"),
    day("2027-01-15", { other: -1.5 }),
    day("2027-01-16", { nt: 5.5, ot: 0, bonus: 0, packages: "P1 / P2", on_behalf_name: "Ben Admin", signature_id: "boss" }),
    day("2027-01-20", { nt: null, ot: null, bonus: null, packages: null, leave_kind: "MC", signature_id: null }),
    day("2027-01-21", { nt: null, ot: null, bonus: null, packages: null, leave_kind: "Other", signature_id: null }),
  ]));
  it("has the names and companies in the company's places", () => {
    expect(values(sheet, "A1", "B4", "E4", "J4", "M4")).toEqual(["Monthly Timesheet / 月度工时记录表", "Ali Test", "Jan-27", "G0000001X", "Example Pte Ltd"]);
  });
  it("puts days 1 to 15 on the left and the rest on the right", () => {
    expect(values(sheet, "A7", "A21", "A22", "I7", "I22")).toEqual([1, 15, undefined, 16, 31]);
    expect(values(sheet, "B10", "C10", "D10", "E10", "F10")).toEqual([8, 2, 1, undefined, "P1"]);
    expect(values(sheet, "E21", "J7", "N7", "O7")).toEqual([-1.5, 5.5, "P1 / P2", "on behalf: Ben Admin"]);
    expect(values(sheet, "J11", "N11", "N12")).toEqual([undefined, "MC", "Leave"]);
  });
  it("adds up each half and the month, as formulas too", () => {
    expect(values(sheet, "B23", "E23", "J23", "C28", "E28", "H28", "K28", "O28")).toEqual([16, -1.5, 5.5, 21.5, 4, 2, -1.5, 3]);
    expect([at(sheet, "B23")?.formula, at(sheet, "C28")?.formula, at(sheet, "O28")?.formula]).toEqual(["SUM(B7:B22)", "B23+J23", "COUNT(B7:B22,J7:J22)"]);
  });
  it("colours Saturdays, and Sundays with public holidays", () => {
    const fills = ["A7", "B8", "B9", "B10", "G8"].map((a) => at(sheet, a)?.style?.fill);
    expect(fills).toEqual(["#FFC7CE", "#FFEB9C", "#FFC7CE", undefined, undefined]);
  });
  it("shows the e-signs, the logo and both names", () => {
    expect(sheet.images.map((i) => i.url)).toEqual(["logo.png", "mine.png", "mine.png", "boss.png", "mine.png", "boss.png"]);
    expect(values(sheet, "A31", "I31")).toEqual(["Ali Test", "Ben Admin"]);
  });
  it("leaves the days that a short month does not have", () => {
    const february = timecardSheet(card([], { month: "2027-02", logo: null, admin_name: null, admin_signature_id: null, worker_signature_id: null }));
    expect(values(february, "I19", "I20", "I31")).toEqual([28, undefined, ""]);
    expect(february.images).toEqual([]);
  });
  it("makes a readable Excel file", async () => {
    const file = await writeExcelFile(excelRows(sheet), { sheet: "Ali" }).toBuffer();
    expect(file.subarray(0, 2).toString()).toBe("PK");
  });
});

it("names each Excel tab once, without forbidden characters", () => {
  const name = (worker_name: string, worker_code: string) => ({ worker_name, worker_code });
  expect(tabNames([name("Ali/Abu", "W1"), name("ali abu", "W2"), name("[]", "W3"), name("A very long name that does not fit a tab", "W4"), name("A very long name that does not fit a card", "W5")]))
    .toEqual(["Ali Abu", "ali abu (W2)", "W3", "A very long name that does not", "A very long name that does (W5)"]);
});

it("writes a PDF whose index points at its objects", async () => {
  const blob = await picturesToPdf([{ jpeg: new Uint8Array([255, 216, 1, 2]), width: 200, height: 100 }, { jpeg: new Uint8Array([255, 216]), width: 1, height: 1 }]);
  const text = Buffer.from(await blob.arrayBuffer()).toString("latin1");
  const start = Number(/startxref\n(\d+)/.exec(text)![1]);
  expect(text.slice(start, start + 4)).toBe("xref");
  const offsets = [...text.slice(start).matchAll(/^(\d{10}) 00000 n/gm)].map((m) => Number(m[1]));
  offsets.forEach((offset, i) => expect(text.slice(offset).startsWith(`${i + 1} 0 obj`)).toBe(true));
  expect(offsets).toHaveLength(8);
});
