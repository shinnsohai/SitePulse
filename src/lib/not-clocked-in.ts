import type { AttendanceReportRow, LeaveKind, LeaveRow, Worker } from "@/lib/database.types";
import { addDays, sgDate } from "@/lib/dates";
import { leaveOn } from "@/lib/leave";

/** How far back to look for someone's last clock-in. */
export const LOOK_BACK_DAYS = 7;

export type MissingWorker = Pick<Worker, "id" | "worker_code" | "full_name" | "trade" | "packages" | "sub_packages" | "named_employer" | "payout_company" | "created_at">;
export type LastRecord = Pick<AttendanceReportRow, "attendance_date" | "shift" | "package_code" | "clock_in_at" | "clock_out_at" | "missed_clock_out">;
export type NotClockedIn = Pick<Worker, "id" | "worker_code" | "full_name" | "trade" | "packages"> & {
  /** Approved leave on this day. */
  leave: LeaveKind | null;
  /** Their latest record of the days before, or null when there is none. */
  last: LastRecord | null;
};

/** The first day of the records that are needed. */
export const lookBackFrom = (day: string) => addDays(day, -LOOK_BACK_DAYS);

/** Workers without any record on a day, by name. `records` runs from lookBackFrom(day) to the day. */
export function notClockedIn(
  workers: MissingWorker[],
  records: (LastRecord & Pick<AttendanceReportRow, "worker_id">)[],
  leave: Pick<LeaveRow, "worker_id" | "kind" | "from_date" | "to_date">[],
  day: string,
): NotClockedIn[] {
  const here = new Set<string>();
  const last = new Map<string, LastRecord>();
  for (const { worker_id, ...r } of records) {
    if (r.attendance_date === day) here.add(worker_id);
    const before = last.get(worker_id);
    if (!before || before.clock_in_at < r.clock_in_at) last.set(worker_id, r);
  }
  return workers
    // Someone added later was not expected yet.
    .filter((w) => !here.has(w.id) && sgDate(new Date(w.created_at)) <= day)
    .map(({ id, worker_code, full_name, trade, packages }) => ({
      id, worker_code, full_name, trade, packages,
      leave: leaveOn(leave.filter((l) => l.worker_id === id), day)?.kind ?? null,
      last: last.get(id) ?? null,
    }))
    .sort((a, b) => a.full_name.localeCompare(b.full_name, "en", { numeric: true }) || a.worker_code.localeCompare(b.worker_code));
}

/** The groups that say what to do about someone. Everyone is in "yet" or in "leave". */
export const GROUPS = {
  yet: { label: "All not clocked in", has: (w: NotClockedIn) => w.leave === null },
  day: { label: "Day last time", has: (w: NotClockedIn) => w.leave === null && w.last?.shift === "Day" },
  night: { label: "Night last time", has: (w: NotClockedIn) => w.leave === null && w.last?.shift === "Night" },
  away: { label: `Not seen for ${LOOK_BACK_DAYS} days`, has: (w: NotClockedIn) => w.leave === null && w.last === null },
  leave: { label: "On leave", has: (w: NotClockedIn) => w.leave !== null },
} as const;
export type GroupKey = keyof typeof GROUPS;
