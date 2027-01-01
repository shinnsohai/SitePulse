import { monthDays } from "@/lib/month-grid";
import { NO_TRADE, type ReportFilters } from "@/lib/attendance-report";
import { ofCompanies } from "@/lib/companies";
import type { LeaveKind, LeaveRequest, LeaveRow, Package } from "@/lib/database.types";

export const LEAVE_KINDS = ["Annual leave", "Urgent leave", "MC", "Hospital leave", "Leave", "Other"] as const satisfies LeaveKind[];
/** What a worker can choose from now on. */
export const ASK_KINDS = LEAVE_KINDS.filter((kind) => kind !== "Leave");
export const LEAVE_SHORT: Record<LeaveKind, string> = { "Annual leave": "AL", "Urgent leave": "UL", MC: "MC", "Hospital leave": "HL", Leave: "Leave", Other: "Other" };
/** How long the photo is kept after the last day. The dates, the type and the answer stay. */
export const PHOTO_MONTHS = 12;

type Dates = Pick<LeaveRequest, "from_date" | "to_date">;

/** Every calendar day counts, Sundays too. */
export const leaveDays = (l: Dates) => (Date.parse(l.to_date) - Date.parse(l.from_date)) / 86_400_000 + 1;

/** The request that covers this day, if any. */
export const leaveOn = <T extends Dates>(requests: T[], date: string) => requests.find((l) => l.from_date <= date && date <= l.to_date);

/**
 * Whether someone with no records belongs in a filtered list, going by the work they are
 * assigned to. Leave has no shift, so choosing one leaves them out.
 */
export function leaveMatches(
  l: Pick<LeaveRow, "trade" | "packages" | "sub_packages" | "named_employer" | "payout_company">,
  f: Pick<ReportFilters, "shifts" | "trades" | "companies" | "sites" | "packageIds" | "subPackageIds">,
  packages: Pick<Package, "id" | "code" | "site">[],
): boolean {
  if (f.shifts.length > 0) return false;
  if (f.trades.length > 0 && !f.trades.includes(l.trade ?? NO_TRADE)) return false;
  if (!ofCompanies(l, f.companies)) return false;
  if (f.subPackageIds.length > 0 && !f.subPackageIds.some((id) => l.sub_packages.includes(id))) return false;
  if (f.sites.length === 0 && f.packageIds.length === 0) return true;
  return packages.some(
    (p) =>
      l.packages.includes(p.code) &&
      (f.sites.length === 0 || (p.site !== null && f.sites.includes(p.site))) &&
      (f.packageIds.length === 0 || f.packageIds.includes(p.id)),
  );
}

export type LeaveDay<L> = {
  date: string;
  away: L[];
  /** Packages with two or more workers away, the most first. */
  overlaps: { code: string; people: L[] }[];
};
/** Who is away on each day of a month. `shown` limits it to workers of these packages; empty means all. */
export function leaveCalendar<L extends Dates & Pick<LeaveRow, "worker_id" | "worker_name" | "packages">>(leave: L[], month: string, shown: string[]): LeaveDay<L>[] {
  const counts = (code: string) => shown.length === 0 || shown.includes(code);
  const inOrder = leave
    .filter((l) => shown.length === 0 || l.packages.some(counts))
    .sort((a, b) => a.worker_name.localeCompare(b.worker_name, "en", { numeric: true }));
  return monthDays(month).map((date) => {
    const away = inOrder.filter((l) => l.from_date <= date && date <= l.to_date);
    const codes = [...new Set(away.flatMap((l) => l.packages))].filter(counts).sort();
    const overlaps = codes
      .map((code) => ({ code, people: away.filter((l) => l.packages.includes(code)) }))
      .filter((o) => o.people.length > 1)
      .sort((a, b) => b.people.length - a.people.length);
    return { date, away, overlaps };
  });
}

/** Photos of leave that ended before this date are deleted. */
export function photoCutoff(today: string): string {
  const [year, month, day] = today.split("-").map(Number);
  // The last day of the month, when that month is shorter.
  const last = new Date(Date.UTC(year, month - PHOTO_MONTHS, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 - PHOTO_MONTHS, Math.min(day, last))).toISOString().slice(0, 10);
}
