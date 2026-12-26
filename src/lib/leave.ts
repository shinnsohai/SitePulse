import { NO_TRADE, type ReportFilters } from "@/lib/attendance-report";
import type { LeaveRequest, LeaveRow, Package } from "@/lib/database.types";

export const LEAVE_KINDS = ["Leave", "MC", "Other"] as const;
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
  l: Pick<LeaveRow, "trade" | "packages" | "sub_packages">,
  f: Pick<ReportFilters, "shifts" | "trades" | "sites" | "packageIds" | "subPackageIds">,
  packages: Pick<Package, "id" | "code" | "site">[],
): boolean {
  if (f.shifts.length > 0) return false;
  if (f.trades.length > 0 && !f.trades.includes(l.trade ?? NO_TRADE)) return false;
  if (f.subPackageIds.length > 0 && !f.subPackageIds.some((id) => l.sub_packages.includes(id))) return false;
  if (f.sites.length === 0 && f.packageIds.length === 0) return true;
  return packages.some(
    (p) =>
      l.packages.includes(p.code) &&
      (f.sites.length === 0 || (p.site !== null && f.sites.includes(p.site))) &&
      (f.packageIds.length === 0 || f.packageIds.includes(p.id)),
  );
}

/** Photos of leave that ended before this date are deleted. */
export function photoCutoff(today: string): string {
  const [year, month, day] = today.split("-").map(Number);
  // The last day of the month, when that month is shorter.
  const last = new Date(Date.UTC(year, month - PHOTO_MONTHS, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 - PHOTO_MONTHS, Math.min(day, last))).toISOString().slice(0, 10);
}
