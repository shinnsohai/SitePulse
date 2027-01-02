import type { Metadata } from "next";
import { MyAttendance } from "@/components/worker/my-attendance";
import { flagMissedClockOuts } from "@/lib/attendance";
import type { SearchParams } from "@/lib/attendance-report";
import type { AttendanceChange, AttendanceReportRow, Correction, LeaveRequest } from "@/lib/database.types";
import { sgDate } from "@/lib/dates";
import { MONTH_COLUMNS, monthDays, parseMonth } from "@/lib/month-grid";
import { loadPackages } from "@/lib/reference-data";
import { createServiceClient } from "@/lib/supabase/service";
import { FIRST_MONTH } from "@/lib/timecard";
import { clockScope } from "@/lib/work-scope";
import { requireWorker } from "@/lib/worker-session";

export const metadata: Metadata = { title: "My attendance" };

const COLUMNS = ["id", "package_name", "sub_package_name", ...MONTH_COLUMNS] as const;
export type MyRecord = Pick<AttendanceReportRow, (typeof COLUMNS)[number]>;
const REQUEST_COLUMNS = [
  "id", "log_id", "adds_day", "attendance_date", "status", "reason", "decision_note",
  "asked_in_at", "asked_out_at", "original_in_at", "original_out_at",
] as const;
export type MyRequest = Pick<Correction, (typeof REQUEST_COLUMNS)[number]>;
const CHANGE_COLUMNS = ["id", "kind", "log_id", "day", "old_day", "before", "after", "reason"] as const;
/** What an admin changed without being asked. */
export type MyChange = Pick<AttendanceChange, (typeof CHANGE_COLUMNS)[number]>;
export type LeaveDays = Pick<LeaveRequest, "kind" | "from_date" | "to_date" | "status">;

export default async function MyAttendancePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const worker = await requireWorker();
  await flagMissedClockOuts(worker.id);
  const today = sgDate(new Date());
  const params = await searchParams;
  const asked = parseMonth(params, today);
  // This client skips row level security, so the worker's own ID is what limits it to their records.
  const db = createServiceClient();
  const leave = await db
    .from("leave_requests")
    .select("kind, from_date, to_date, status")
    .eq("worker_id", worker.id)
    .in("status", ["Pending", "Approved"])
    .order("to_date", { ascending: false });
  if (leave.error) throw new Error(`Could not load the worker's leave: ${leave.error.message}`);
  // The calendar goes on past this month only to show leave.
  const lastMonth = [today, leave.data[0]?.to_date ?? today].sort()[1].slice(0, 7);
  const month = asked > lastMonth ? today.slice(0, 7) : asked;
  const days = monthDays(month);
  const [records, requests, changes, { packages, subPackages }] = await Promise.all([
    db
      .from("attendance_report")
      .select(COLUMNS.join(",") as "*")
      .eq("worker_id", worker.id)
      .gte("attendance_date", days[0])
      .lte("attendance_date", days[days.length - 1])
      .order("clock_in_at"),
    db
      .from("attendance_corrections")
      .select(REQUEST_COLUMNS.join(",") as "*")
      .eq("worker_id", worker.id)
      .gte("attendance_date", days[0])
      .lte("attendance_date", days[days.length - 1])
      .eq("by_admin", false)
      .order("created_at", { ascending: false }),
    db
      .from("attendance_changes_report")
      .select(CHANGE_COLUMNS.join(",") as "*")
      .eq("worker_id", worker.id)
      .eq("asked", false)
      .is("undone_at", null)
      .or(`and(day.gte.${days[0]},day.lte.${days[days.length - 1]}),and(old_day.gte.${days[0]},old_day.lte.${days[days.length - 1]})`)
      .order("at", { ascending: false }),
    loadPackages(),
  ]);
  const error = records.error ?? requests.error ?? changes.error;
  if (error) throw new Error(`Could not load the worker's attendance: ${error.message}`);
  return (
    <MyAttendance
      key={`${month} ${params.date}`}
      month={month}
      today={today}
      chosen={days.find((d) => d === params.date)}
      hasTimecard={today.slice(0, 7) >= FIRST_MONTH}
      lastMonth={lastMonth}
      leave={leave.data}
      records={(records.data ?? []) satisfies MyRecord[]}
      requests={(requests.data ?? []) satisfies MyRequest[]}
      changes={(changes.data ?? []) satisfies MyChange[]}
      scope={clockScope(worker, packages, subPackages)}
    />
  );
}
