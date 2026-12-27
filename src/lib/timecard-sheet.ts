import type { TimecardDay } from "@/lib/database.types";
import { monthDays } from "@/lib/month-grid";
import { type SheetCard, sheetMonth } from "@/lib/timecard";

// The company's own Monthly Timesheet, described once. Excel, the PDF and the screen are all
// drawn from this, so they cannot differ. Do not change how it looks: the layout is the company's.

export type Side = "left" | "right" | "top" | "bottom";
export type Style = {
  fill?: string;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  /** In points. */
  size?: number;
  align?: "left" | "center" | "right";
  valign?: "top" | "center" | "bottom";
  /** Sides with a line, and its colour. */
  sides?: "all" | Side | Side[];
  line?: string;
};
export type SheetCell = {
  row: number;
  column: number;
  rows?: number;
  columns?: number;
  value?: string | number;
  /** For Excel, which then keeps its own totals. `value` is the result. */
  formula?: string;
  format?: string;
  style?: Style;
};
/** A picture inside a box, in pixels from the top left of the sheet. */
export type SheetImage = { url: string; x: number; y: number; width: number; height: number; onWhite?: boolean };
export type Sheet = { name: string; columns: number[]; rows: number[]; cells: SheetCell[]; images: SheetImage[] };

const NAVY = "#1F497D";
const PALE = "#E8EEF5";
const LABEL = "#D9E2EC";
const GRID = "#D5DEE8";
const INK = "#1F2A3C";
const SATURDAY = { fill: "#FFEB9C", color: "#9C6500" };
const SUNDAY = { fill: "#FFC7CE", color: "#9C0006" };

const SCALE = 1.35;
const px = (n: number) => Math.round(n * SCALE);
const HALF = [61, 52, 51, 73, 53, 52, 68];
const COLUMNS = [...HALF, 11, 60, 59, 51, 56, 53, 54, 67].map(px);
const FIRST_DAY_ROW = 6;
const DAY_ROWS = 16;
const SUBTOTAL = FIRST_DAY_ROW + DAY_ROWS;
const ROWS = [68, 68, 8, 44, 9, 30, ...Array<number>(DAY_ROWS).fill(20.75), 22, 11, 11, 11, 22, 28, 11, 13, 13, 57].map(px);
const sum = (list: number[]) => list.reduce((total, n) => total + n, 0);
const left = (column: number) => sum(COLUMNS.slice(0, column));
const top = (row: number) => sum(ROWS.slice(0, row));
/** 0 is A. */
const letter = (column: number) => String.fromCharCode(65 + column);

const HEADINGS = ["日期\nDate", "普通工时\nNT", "加班\nOT", "奖金\nBonus", "其他\nOther", "包\nPackage", "签名\nSign"];
const FORMATS = ["0.0", "0.0", "0.00", "0.00"];
const KEYS = ["nt", "ot", "bonus", "other"] as const;

/** The Package cell: the codes worked, or why there are none. */
const packageOf = (d: TimecardDay | undefined) => d?.packages ?? (d?.leave_kind ? (d.leave_kind === "MC" ? "MC" : "Leave") : "");

export function timecardSheet(card: SheetCard): Sheet {
  const cells: SheetCell[] = [];
  const images: SheetImage[] = [];
  const add = (row: number, column: number, value: SheetCell["value"], style: Style, more: Partial<SheetCell> = {}) =>
    cells.push({ row, column, value, style: { color: INK, size: 11, align: "center", valign: "center", ...style }, ...more });
  const sign = (id: string | null, box: Omit<SheetImage, "url">) => {
    const url = id && card.signatures[id];
    if (url) images.push({ url, ...box });
  };

  const banner: Style = { fill: NAVY, color: "#FFFFFF" };
  add(0, 0, "Monthly Timesheet / 月度工时记录表", { ...banner, bold: true, size: 16 }, { columns: 15 });
  add(1, 0, "Fill in NT, OT, Bonus, Other, and Sign for each day. Subtotals and Monthly Totals calculate automatically.", { ...banner, size: 9 }, { columns: 15 });
  if (card.logo) images.push({ url: card.logo, x: px(696), y: px(6), width: px(118), height: px(122), onWhite: true });

  const label: Style = { fill: PALE, bold: true, sides: "bottom", line: "#A9B7C6" };
  const text: Style = { align: "left", sides: "bottom", line: "#A9B7C6" };
  add(3, 0, "Name / 姓名", label);
  add(3, 1, card.worker_name, text, { columns: 2 });
  add(3, 3, "Month / 月份", label);
  add(3, 4, sheetMonth(card.month), text, { columns: 3 });
  add(3, 8, "工号\nFIN/NRIC", label);
  add(3, 9, card.fin ?? "", text, { columns: 2 });
  add(3, 11, "准证公司 WP\nCompany", label);
  add(3, 12, card.wp_company ?? "", text, { columns: 3 });

  const byDay = new Map(card.days.map((d) => [d.day, d]));
  const dates = monthDays(card.month);
  const totals = { nt: 0, ot: 0, bonus: 0, other: 0 };
  const subtotals: number[][] = [];
  for (const [start, from, upTo] of [[0, 0, 15], [8, 15, 31]]) {
    HEADINGS.forEach((heading, i) => add(5, start + i, heading, { fill: NAVY, color: "#FFFFFF", bold: true, sides: "all", line: "#3A6196" }));
    const sums = [0, 0, 0, 0];
    for (let i = 0; i < DAY_ROWS; i++) {
      const row = FIRST_DAY_ROW + i;
      const date = from + i < upTo ? dates[from + i] : undefined;
      const day = date ? byDay.get(date) : undefined;
      const weekday = date ? new Date(`${date}T00:00:00Z`).getUTCDay() : -1;
      const special = date && (weekday === 0 || card.holidays.includes(date)) ? SUNDAY : weekday === 6 ? SATURDAY : null;
      const line: Style = { sides: "all", line: GRID, ...(special && { fill: special.fill }) };
      add(row, start, date && Number(date.slice(8)), { fill: PALE, bold: true, ...line, ...special });
      KEYS.forEach((key, k) => {
        const hours = day?.[key];
        if (hours) sums[k] += hours;
        add(row, start + 1 + k, hours ?? undefined, line, { format: FORMATS[k] });
      });
      add(row, start + 5, packageOf(day), { ...line, size: 9 });
      const helped = day?.signature_id ? day.on_behalf_name : null;
      add(row, start + 6, helped ? `on behalf: ${helped}` : undefined, { sides: "all", line: GRID, size: 6, valign: "bottom" });
      sign(day?.signature_id ?? null, {
        x: left(start + 6) + 6, y: top(row) + 2, width: COLUMNS[start + 6] - 12, height: ROWS[row] - (helped ? 12 : 4),
      });
    }
    const total: Style = { fill: PALE, bold: true, align: "right", sides: ["top", "bottom"], line: "#A9B7C6" };
    add(SUBTOTAL, start, start ? "小计 (16-31)" : "小计 (1-15)", { ...total, align: "center" });
    KEYS.forEach((key, k) => {
      const column = letter(start + 1 + k);
      totals[key] += sums[k];
      add(SUBTOTAL, start + 1 + k, sums[k], total, {
        format: FORMATS[k], formula: `SUM(${column}${FIRST_DAY_ROW + 1}:${column}${FIRST_DAY_ROW + DAY_ROWS})`,
      });
    });
    add(SUBTOTAL, start + 5, undefined, total);
    add(SUBTOTAL, start + 6, undefined, total);
    subtotals.push(sums);
  }
  add(SUBTOTAL + 2, 0, "Saturday", { ...SATURDAY, align: "left", size: 8 });
  add(SUBTOTAL + 3, 0, "Sun/PH", { ...SUNDAY, align: "left", size: 8 });

  const band = SUBTOTAL + 4;
  add(band, 0, "Monthly Summary [Auto] / 月度合计 (自动计算)", { fill: NAVY, color: "#FFFFFF", bold: true }, { columns: 15 });
  const summary = band + 1;
  const edge: Style = { bold: true, sides: "all", line: "#A9B7C6" };
  const name: Style = { ...edge, fill: LABEL, size: 10 };
  const result: Style = { ...edge, align: "right" };
  const both = (column: number) => `${letter(column)}${SUBTOTAL + 1}+${letter(column + 8)}${SUBTOTAL + 1}`;
  add(summary, 0, "Total NT / 普通工时合计", name, { columns: 2 });
  add(summary, 2, totals.nt, result, { format: "0.0", formula: both(1) });
  add(summary, 3, "Total OT / 加班", name);
  add(summary, 4, totals.ot, result, { format: "0.0", formula: both(2) });
  add(summary, 5, undefined, edge);
  add(summary, 6, "Bonus / 奖金", name);
  add(summary, 7, totals.bonus, result, { columns: 2, format: "0.00", formula: both(3) });
  add(summary, 9, "Other / 其他", name);
  add(summary, 10, totals.other, result, { format: "0.00", formula: both(4) });
  add(summary, 11, "Days Recorded / 天数", name, { columns: 2 });
  add(summary, 13, undefined, name);
  const last = FIRST_DAY_ROW + DAY_ROWS;
  add(summary, 14, card.days_recorded, result, { format: "0", formula: `COUNT(B${FIRST_DAY_ROW + 1}:B${last},J${FIRST_DAY_ROW + 1}:J${last})` });

  const box = summary + 2;
  const signer: Style = { bold: true, italic: true, color: "#4A6484", size: 9 };
  for (const [start, title, who, id] of [
    [0, "Employee Signature / 员工签名:", card.worker_name, card.worker_signature_id],
    [8, "Supervisor Approval / 主管签核:", card.admin_name ?? "", card.admin_signature_id],
  ] as const) {
    // Each cell has its own part of the frame, because Excel frames a merged cell only at its first one.
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 7; c++) {
        if (r < 2 && c > 0 && c < 4) continue; // covered by the text
        const sides: Side[] = [
          ...(r === 0 ? (["top"] as const) : []), ...(r === 2 ? (["bottom"] as const) : []),
          ...(c === 0 ? (["left"] as const) : []), ...(c === 6 ? (["right"] as const) : []),
        ];
        const words = c === 0 && r < 2 ? { value: r === 0 ? title : who, columns: 4 } : {};
        add(box + r, start + c, undefined, { ...signer, sides, line: "#000000" }, words);
      }
    }
    sign(id, { x: left(start + 4), y: top(box) + 6, width: sum(COLUMNS.slice(start + 4, start + 7)) - 10, height: sum(ROWS.slice(box, box + 3)) - 12 });
  }
  return { name: card.worker_name, columns: COLUMNS, rows: ROWS, cells, images };
}

/** Names for the tabs of one Excel file: no forbidden characters, 31 at most, none twice. */
export function tabNames(cards: Pick<SheetCard, "worker_name" | "worker_code">[]): string[] {
  const used = new Set<string>();
  return cards.map((c) => {
    const clean = (text: string) => text.replace(/[\\/?*[\]:]/g, " ").replace(/^'+|'+$/g, "").replace(/\s+/g, " ").trim();
    const code = clean(c.worker_code);
    let name = clean(c.worker_name).slice(0, 31).trim() || code;
    if (used.has(name.toLowerCase())) name = `${name.slice(0, 28 - code.length).trim()} (${code})`;
    used.add(name.toLowerCase());
    return name;
  });
}
