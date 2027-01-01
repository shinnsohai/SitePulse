import type { LeaveFacts, LeaveKind, LeaveRequest } from "@/lib/database.types";
import { addDays } from "@/lib/dates";
import { WEEKDAYS } from "@/lib/pay";

// Leave years run from January to December. Everything here is in working days: rest days and public
// holidays inside the leave do not count.

export type TakenLeave = Pick<LeaveRequest, "kind" | "from_date" | "to_date" | "unpaid_days"> & { status?: LeaveRequest["status"] };
/** Both use the same days. */
export const isAnnual = (kind: LeaveKind) => kind === "Annual leave" || kind === "Urgent leave";

const DEFAULTS = { annual_first: 7, annual_step: 1, annual_max: 14, sick_days: 14, hospital_days: 60 };

/** The same day of a later month, or its last day. */
function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const last = new Date(Date.UTC(y, m + months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}

/** Whole months in the job on this day. */
export function monthsOfService(joined: string, day: string): number {
  if (day < joined) return 0;
  const [a, b] = [joined, day].map((x) => Number(x.slice(0, 4)) * 12 + Number(x.slice(5, 7)));
  const months = b - a;
  // A month is complete at the end of the day before the same date.
  return addMonths(joined, months) <= addDays(day, 1) ? months + (addMonths(joined, months + 1) <= addDays(day, 1) ? 1 : 0) : months - 1;
}

/** Days of annual leave for the whole calendar year, by completed months of service. Half a day or more counts as one. */
export function annualDays(f: Pick<LeaveFacts, "joined_on" | "annual_days" | "settings">, year: number): number {
  const s = f.settings ?? DEFAULTS;
  const [before, after] = [monthsOfService(f.joined_on, `${year - 1}-12-31`), monthsOfService(f.joined_on, `${year}-12-31`)];
  let twelfths = 0;
  for (let month = before; month < after; month += 1) {
    const service = Math.floor(month / 12);
    twelfths += f.annual_days === null ? Math.max(s.annual_first, Math.min(s.annual_max, s.annual_first + service * s.annual_step)) : Number(f.annual_days);
  }
  // Floating point must not turn 6.5 into 6.4999.
  return Math.floor(twelfths / 12 + 0.5 + 1e-9);
}

/** The working days of a leave, without rest days and public holidays. */
export function workingDaysOf(l: Pick<LeaveRequest, "from_date" | "to_date">, f: Pick<LeaveFacts, "rest_day" | "swaps">, holidays: ReadonlySet<string>): string[] {
  const days: string[] = [];
  for (let day = l.from_date; day <= l.to_date; day = addDays(day, 1)) {
    if (!isRestDay(day, f) && !holidays.has(day)) days.push(day);
  }
  return days;
}
export function isRestDay(day: string, f: Pick<LeaveFacts, "rest_day" | "swaps">): boolean {
  if (f.swaps.some((s) => s.to === day)) return true;
  return WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()] === f.rest_day && !f.swaps.some((s) => s.from === day);
}

export type LeaveBalance = {
  year: number;
  annual: { days: number; carried: number; taken: number; left: number; /** Not before this day. */ from: string | null };
  sick: { days: number; taken: number; left: number };
  hospital: { days: number; taken: number; left: number };
};

/** What a worker has left in a year, after everything that was approved for it. `onDay` decides how much MC a new worker has. */
export function leaveBalance(f: LeaveFacts, leave: TakenLeave[], holidays: ReadonlySet<string>, year: number, onDay: string): LeaveBalance {
  const s = f.settings ?? DEFAULTS;
  const taken = (kinds: (k: LeaveKind) => boolean, y: number) =>
    leave
      .filter((l) => (l.status ?? "Approved") === "Approved" && kinds(l.kind))
      .reduce((sum, l) => {
        const days = workingDaysOf(l, f, holidays);
        return sum + days.slice(0, Math.max(0, days.length - l.unpaid_days)).filter((d) => Number(d.slice(0, 4)) === y).length;
      }, 0);
  const annualTaken = (y: number) => taken(isAnnual, y) + (y === f.opening_year ? Number(f.annual_used) : 0);

  // Days kept from last year go first, and end with the year.
  let carried = year >= f.opening_year ? Number(f.carried) : 0;
  for (let y = f.opening_year; y < year; y += 1) carried = Math.max(0, annualDays(f, y) - Math.max(0, annualTaken(y) - carried));
  const days = annualDays(f, year);
  const used = annualTaken(year);

  const months = monthsOfService(f.joined_on, onDay);
  // The Ministry of Manpower's steps for a new worker: 5, 8, 11 and 14 days of MC after 3, 4, 5 and 6 months.
  const step = Math.min(3, months - 3);
  const some = (full: number, steps: number[]) => (step < 0 ? 0 : Math.round(full * steps[step]));
  const sickDays = some(s.sick_days, [5 / 14, 8 / 14, 11 / 14, 1]);
  const hospitalDays = some(s.hospital_days, [1 / 4, 1 / 2, 3 / 4, 1]);
  const opening = (n: number) => (year === f.opening_year ? Number(n) : 0);
  const sick = taken((k) => k === "MC", year) + opening(f.sick_used);
  // The days of hospital leave include the days of MC.
  const hospital = taken((k) => k === "Hospital leave", year) + opening(f.hospital_used) + sick;
  const from = addMonths(f.joined_on, 3);
  return {
    year,
    annual: { days, carried, taken: used, left: days + carried - used, from: onDay < from ? from : null },
    sick: { days: sickDays, taken: sick, left: Math.min(sickDays - sick, hospitalDays - hospital) },
    hospital: { days: hospitalDays, taken: hospital, left: hospitalDays - hospital },
  };
}

export type LeaveCheck = {
  /** Working days in this request. */
  days: number;
  /** Before this request. Null for a kind without a balance. */
  left: number | null;
  /** Days that go over the balance, which is what an admin is offered as unpaid. */
  over: number;
  from: string | null;
};
/** What approving a request would do. Leave over New Year is checked against the year it starts in. */
export function checkLeave(l: Pick<LeaveRequest, "kind" | "from_date" | "to_date">, f: LeaveFacts, approved: TakenLeave[], holidays: ReadonlySet<string>): LeaveCheck {
  const days = workingDaysOf(l, f, holidays).length;
  const b = leaveBalance(f, approved, holidays, Number(l.from_date.slice(0, 4)), l.from_date);
  const from = isAnnual(l.kind) ? b.annual.from : null;
  const left = isAnnual(l.kind) ? (from ? 0 : b.annual.left) : l.kind === "MC" ? b.sick.left : l.kind === "Hospital leave" ? b.hospital.left : null;
  return { days, left, over: left === null ? 0 : Math.min(days, Math.ceil(Math.max(0, days - Math.max(0, left)))), from };
}
