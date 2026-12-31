import type { PublicHoliday, Timecard, TimecardDay, TimecardRecord } from "@/lib/database.types";

/** The first month that can be signed. The database holds the same one. */
export const FIRST_MONTH = "2026-12";
export const FIRST_MONTH_NAME = "December 2026";
/** Most hours beyond 8 a day that the law allows in a month, and when to warn. */
export const EXTRA_LIMIT = 72;
export const EXTRA_NEAR = 60;

/** Hours beyond 8 a day. */
export const extraHours = (c: Pick<Timecard, "ot" | "bonus">) => c.ot + c.bonus;

/** What a person saw, to send along when they sign. */
export const seenDays = (days: Pick<TimecardDay, "day" | "content">[]): Record<string, string> =>
  Object.fromEntries(days.map((d) => [d.day, d.content]));

/** Days with hours, which an admin can review: nobody is still clocked in, and no clock-out is missing. */
export const canReview = (d: Pick<TimecardDay, "state">) => d.state === "unsigned" || d.state === "signed";

export const toSign = (days: TimecardDay[]) => days.filter((d) => d.state === "unsigned");

/** The time an early clock-out counts as, or null when the real one counts. */
export const countedOut = (r: Pick<TimecardRecord, "out" | "counts_until">): string | null =>
  r.out && r.counts_until && Date.parse(r.counts_until) > Date.parse(r.out) ? r.counts_until : null;

/** Why a month was closed early is for admins only, so it is taken out before a worker's phone gets the timecard. */
export const forWorker = <T extends Timecard>(c: T): T => ({ ...c, early_kind: null, early_note: null, early_by: null });

/** "Jan-27", as on the company's sheet. */
export const sheetMonth = (month: string) =>
  `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(month.slice(5, 7)) - 1]}-${month.slice(2, 4)}`;

/** Everything on one sheet. Signatures and the logo are links that expire. */
export type SheetCard = Timecard & {
  /** YYYY-MM */
  month: string;
  holidays: PublicHoliday["day"][];
  logo: string | null;
  /** By signature ID. */
  signatures: Record<string, string>;
};
