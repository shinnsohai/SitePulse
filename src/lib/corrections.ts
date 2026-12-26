import type { Shift } from "@/lib/database.types";
import { addDays } from "@/lib/dates";

/** How far back a worker can ask. The database holds the same limit. */
export const CORRECTION_DAYS = 14;
const NIGHT_ROLLOVER = "06:00";
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const at = (date: string, time: string, original?: string | null) => {
  const iso = new Date(`${date}T${time}:00+08:00`).toISOString();
  // The form shows no seconds, so a time left as it was keeps the ones it had.
  return original && Math.floor(Date.parse(original) / 60_000) === Date.parse(iso) / 60_000 ? original : iso;
};

/**
 * Typed Singapore times as moments. A finish at or before the start is on the
 * next day, and a night shift that starts before 06:00 began the day after its date.
 */
export function correctionTimes(p: {
  date: string;
  shift: Shift;
  from: string;
  to: string;
  originalIn?: string | null;
  originalOut?: string | null;
}): { inAt: string; outAt: string; outDate: string; hours: number } | null {
  if (!TIME.test(p.from) || !TIME.test(p.to)) return null;
  const inDate = p.shift === "Night" && p.from < NIGHT_ROLLOVER ? addDays(p.date, 1) : p.date;
  const outDate = p.to <= p.from ? addDays(inDate, 1) : inDate;
  const inAt = at(inDate, p.from, p.originalIn);
  const outAt = at(outDate, p.to, p.originalOut);
  return { inAt, outAt, outDate, hours: (Date.parse(outAt) - Date.parse(inAt)) / 3_600_000 };
}
