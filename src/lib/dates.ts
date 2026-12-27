import type { Shift } from "@/lib/database.types";

const TZ = "Asia/Singapore";
const SGT_OFFSET_MS = 8 * 60 * 60 * 1000; // Singapore has no daylight saving

/** A night shift clocked in before this hour belongs to the previous day. */
const NIGHT_ROLLOVER_HOUR = 6;

/** YYYY-MM-DD in Singapore. */
export const sgDate = (at: Date) => new Date(at.getTime() + SGT_OFFSET_MS).toISOString().slice(0, 10);

export const isDate = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function attendanceDate(at: Date, shift: Shift): string {
  const today = sgDate(at);
  const hour = new Date(at.getTime() + SGT_OFFSET_MS).getUTCHours();
  return shift === "Night" && hour < NIGHT_ROLLOVER_HOUR ? addDays(today, -1) : today;
}

const timeFormat = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const dateTimeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ,
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const dayFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });

const dateFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

export const formatTime = (iso: string) => timeFormat.format(new Date(iso));
export const formatDateTime = (iso: string) => dateTimeFormat.format(new Date(iso));
export const formatDay = (date: string) => dayFormat.format(new Date(`${date}T00:00:00Z`));

/** "5 Mar 2026" */
export const formatDate = (date: string) => dateFormat.format(new Date(`${date}T00:00:00Z`));

const monthFormat = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
/** "March 2026", from "2026-03" */
export const monthName = (month: string) => monthFormat.format(new Date(`${month}-01T00:00:00Z`));

/** "2026-01-31 19:05:00" in Singapore time, which spreadsheets parse as a date. */
export const sgTimestamp = (iso: string) =>
  new Date(Date.parse(iso) + SGT_OFFSET_MS).toISOString().slice(0, 19).replace("T", " ");
