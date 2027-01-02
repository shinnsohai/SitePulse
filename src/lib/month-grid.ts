import { parseFilters, type SearchParams, toQuery } from "@/lib/attendance-report";
import type { AttendanceReportRow, LeaveRow } from "@/lib/database.types";
import { addDays, formatDay, formatTime, isDate, sgDate } from "@/lib/dates";

export const MONTH_COLUMNS = [
  "worker_id", "worker_code", "worker_name", "trade", "package_code", "attendance_date", "shift",
  "clock_in_at", "clock_out_at", "total_hours", "status", "flag_reason", "missed_clock_out", "corrected_at",
] as const;
export type MonthRow = Pick<AttendanceReportRow, (typeof MONTH_COLUMNS)[number]>;

/** One worker's day. Two records in a day share a cell: first in, last out, hours added. */
export type Cell = {
  in: string;
  out: string | null;
  hours: number | null;
  /** "missed" is a missed clock-out; "open" is someone still on site. */
  state: "done" | "missed" | "open";
  /** Why an admin should look, if a record is flagged. */
  flag: string | null;
  night: boolean;
  /** An admin approved these times. */
  corrected: boolean;
  count: number;
};
export type GridWorker = {
  id: string;
  code: string;
  name: string;
  trade: string | null;
  packages: string[];
  hours: number;
  missed: number;
  flagged: number;
  /** One for each day of the month. */
  cells: (Cell | null)[];
  /** Approved leave, for each day of the month. */
  leave: (LeaveRow["kind"] | null)[];
};
export type MonthGrid = {
  workers: GridWorker[];
  records: number;
  missed: number;
  /** Different workers on each day of the month. */
  headcount: number[];
  /** Over the days that had anyone. */
  average: number;
};
export type GridMode = "times" | "claim" | "hours";

const hhmm = (hour: number) => `${String(hour % 24).padStart(2, "0")}00`;
const split = (time: string) => time.split(":").map(Number);

/** The start on a claim sheet: up to the next full hour. */
export function claimIn(time: string): string {
  const [hour, minute] = split(time);
  return hhmm(minute > 0 ? hour + 1 : hour);
}
/** The finish on a claim sheet: to the nearest hour, with the half hour going up. */
export function claimOut(time: string): string {
  const [hour, minute] = split(time);
  return hhmm(minute >= 30 ? hour + 1 : hour);
}

export function monthDays(month: string): string[] {
  const days = [`${month}-01`];
  for (let day = addDays(days[0], 1); day.startsWith(month); day = addDays(day, 1)) days.push(day);
  return days;
}

const one = (value: SearchParams[string]) => (typeof value === "string" ? value : "");

/** The chosen month as YYYY-MM, else that of the dates in the address, else this month. */
export function parseMonth(params: SearchParams, today = sgDate(new Date())): string {
  const month = one(params.month);
  if (/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) return month;
  const date = one(params.from) || one(params.date);
  return (isDate(date) ? date : today).slice(0, 7);
}

export type AttendanceView = "normal" | "dashboard" | "missing" | "changes";
/** The day of the "Not clocked in" view: never one that is still to come. */
export function missingDay(params: SearchParams, today = sgDate(new Date())): string {
  const { to } = parseFilters(params, today);
  return to < today ? to : today;
}

/** The same workers in another view of the attendance page. */
export function viewHref(params: SearchParams, view: AttendanceView, today = sgDate(new Date())): string {
  const month = parseMonth(params, today);
  const sameMonth = parseMonth({ ...params, month: undefined }, today) === month;
  const query = new URLSearchParams(view === "dashboard" ? { view, month } : {});
  if (view === "normal" && !sameMonth) {
    const last = monthDays(month).at(-1)!;
    query.set("from", `${month}-01`);
    query.set("to", month === today.slice(0, 7) ? today : last);
  }
  const kept = ["shift", "site", "package", "sub", "trade", "company"];
  if (view === "changes") return `/admin/attendance/changes?${new URLSearchParams({ from: `${month}-01`, to: monthDays(month).at(-1)! })}`;
  if (view === "missing") {
    const last = monthDays(month).at(-1)!;
    query.set("view", view);
    query.set("date", sameMonth || last > today ? missingDay(sameMonth ? params : {}, today) : last);
  } else if (view === "dashboard" || sameMonth) kept.unshift("date", "from", "to");
  for (const [key, value] of toQuery(params, kept)) query.append(key, value);
  return `/admin/attendance?${query}`;
}

const round = (hours: number) => Math.round(hours * 100) / 100;

const byName = (a: GridWorker, b: GridWorker) => a.name.localeCompare(b.name, "en", { numeric: true }) || a.code.localeCompare(b.code);

export function monthGrid(rows: MonthRow[], month: string): MonthGrid {
  const days = monthDays(month).length;
  const workers = new Map<string, GridWorker>();
  const headcount = Array<number>(days).fill(0);
  let missed = 0;
  const inOrder = rows.map((r) => ({ r, at: Date.parse(r.clock_in_at) })).sort((a, b) => a.at - b.at);
  for (const { r } of inOrder) {
    const index = Number(r.attendance_date.slice(8)) - 1;
    let worker = workers.get(r.worker_id);
    if (!worker) {
      worker = {
        id: r.worker_id, code: r.worker_code, name: r.worker_name, trade: r.trade,
        packages: [], hours: 0, missed: 0, flagged: 0, cells: Array<Cell | null>(days).fill(null), leave: Array<null>(days).fill(null),
      };
      workers.set(r.worker_id, worker);
    }
    worker.trade = r.trade; // the latest one
    if (!worker.packages.includes(r.package_code)) worker.packages.push(r.package_code);
    worker.hours = round(worker.hours + (r.total_hours ?? 0));
    const state = r.clock_out_at ? "done" : r.missed_clock_out ? "missed" : "open";
    if (state === "missed") {
      missed++;
      worker.missed++;
    }
    const flag = r.status === "Flagged" ? (r.flag_reason ?? "Flagged") : null;
    if (flag) worker.flagged++;

    const before = worker.cells[index];
    if (!before) headcount[index]++;
    worker.cells[index] = {
      in: before?.in ?? formatTime(r.clock_in_at),
      out: r.clock_out_at && formatTime(r.clock_out_at),
      hours: before?.hours == null ? r.total_hours : round(before.hours + (r.total_hours ?? 0)),
      state: before?.state === "missed" ? "missed" : state,
      flag: [before?.flag, flag].filter(Boolean).join("; ") || null,
      night: before?.night || r.shift === "Night",
      corrected: before?.corrected || r.corrected_at !== null,
      count: (before?.count ?? 0) + 1,
    };
  }
  const worked = headcount.filter((n) => n > 0);
  return {
    workers: [...workers.values()].sort(byName),
    records: rows.length,
    missed,
    headcount,
    average: worked.length ? worked.reduce((sum, n) => sum + n, 0) / worked.length : 0,
  };
}

/** Marks approved leave. A worker with leave but no records is added if `include` says so. */
export function withLeave<L extends Pick<LeaveRow, "worker_id" | "worker_code" | "worker_name" | "trade" | "packages" | "kind" | "from_date" | "to_date">>(
  workers: GridWorker[],
  leave: L[],
  month: string,
  include: (leave: L) => boolean,
): GridWorker[] {
  const days = monthDays(month);
  const all = new Map(workers.map((w) => [w.id, { ...w, leave: [...w.leave] }]));
  for (const l of leave) {
    let worker = all.get(l.worker_id);
    if (!worker) {
      if (!include(l)) continue;
      worker = {
        id: l.worker_id, code: l.worker_code, name: l.worker_name, trade: l.trade, packages: l.packages,
        hours: 0, missed: 0, flagged: 0, cells: days.map(() => null), leave: days.map(() => null),
      };
      all.set(l.worker_id, worker);
    }
    for (const [i, day] of days.entries()) if (l.from_date <= day && day <= l.to_date) worker.leave[i] = l.kind;
  }
  return [...all.values()].sort(byName);
}

const LEAVE = "Leave Days";
const leaveDays = (w: GridWorker) => w.leave.flatMap((kind, i) => (kind ? [`${i + 1} ${kind}`] : [])).join("; ");
const CORRECTED = "Corrected Days";
const corrected = (w: GridWorker) => w.cells.flatMap((c, i) => (c?.corrected ? [i + 1] : [])).join("; ");

/** The grid as a table with its header row, for Excel, CSV and copying. */
export function gridTable(workers: GridWorker[], month: string, mode: GridMode): (string | number)[][] {
  const days = monthDays(month).map((date, i) => `${i + 1} ${formatDay(date).slice(0, 3)}`);
  const about = ["Worker ID", "Worker Name", "Trade", "Packages"];
  const start = (w: GridWorker) => [w.code, w.name, w.trade ?? "", w.packages.join("; ")];
  if (mode === "hours") {
    return [
      [...about, ...days, "Total", CORRECTED, LEAVE],
      ...workers.map((w) => [...start(w), ...w.cells.map((c) => c?.hours ?? ""), w.hours, corrected(w), leaveDays(w)]),
    ];
  }
  const [first, last] = mode === "claim" ? [claimIn, claimOut] : [String, String];
  return [
    [...about, ...days.flatMap((day) => [`${day} In`, `${day} Out`]), CORRECTED, LEAVE],
    ...workers.map((w) => [...start(w), ...w.cells.flatMap((c) => (c ? [first(c.in), c.out ? last(c.out) : ""] : ["", ""])), corrected(w), leaveDays(w)]),
  ];
}
