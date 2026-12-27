import type { PublicHoliday, Timecard, TimecardDay } from "@/lib/database.types";

/** The first month that can be signed. The database holds the same one. */
export const FIRST_MONTH = "2027-01";
/** Most hours beyond 8 a day that the law allows in a month, and when to warn. */
export const EXTRA_LIMIT = 72;
export const EXTRA_NEAR = 60;

/** Hours beyond 8 a day. */
export const extraHours = (c: Pick<Timecard, "ot" | "bonus">) => c.ot + c.bonus;

/** What a person saw, to send along when they sign. */
export const seenDays = (days: Pick<TimecardDay, "day" | "content">[]): Record<string, string> =>
  Object.fromEntries(days.map((d) => [d.day, d.content]));

export const toSign = (days: TimecardDay[]) => days.filter((d) => d.state === "unsigned");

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
