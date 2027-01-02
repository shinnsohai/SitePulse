import type { SupabaseClient } from "@supabase/supabase-js";
import type { SearchParams } from "@/lib/attendance-report";
import { companyCondition } from "@/lib/companies";
import type { AttendanceChangeRow, Clocked, Database } from "@/lib/database.types";
import { formatDateTime, formatDay, formatTime, isDate, sgDate, sgTimestamp } from "@/lib/dates";
import { fetchAll } from "@/lib/fetch-all";
import { monthDays } from "@/lib/month-grid";

export const KINDS = ["Added", "Changed", "Deleted", "Brought back"] as const;
export type ChangeFilters = { from: string; to: string; kinds: AttendanceChangeRow["kind"][]; admins: string[]; companies: string[]; /** Leaves out what workers asked for. */ own: boolean; search?: string };

/** By the day that was clocked. This month when nothing is chosen. */
export function parseChangeFilters(params: SearchParams, today = sgDate(new Date())): ChangeFilters {
  const all = (key: string) => [...new Set([params[key] ?? []].flat())].slice(0, 100);
  const day = (key: string) => all(key).find(isDate);
  const month = (day("from") ?? day("to") ?? today).slice(0, 7);
  const [a, b] = [day("from") ?? `${month}-01`, day("to") ?? monthDays(month).at(-1)!];
  return {
    from: a < b ? a : b,
    to: a < b ? b : a,
    kinds: KINDS.filter((k) => all("kind").includes(k)),
    admins: all("admin").filter((v) => v.length > 0 && v.length <= 120),
    companies: all("company").filter((c) => c && c.length <= 120),
    own: all("own").includes("yes"),
    // These characters are syntax or wildcards in a PostgREST filter.
    search: all("q")[0]?.replace(/[,()"\\%*_:]/g, " ").trim().slice(0, 60) || undefined,
  };
}

/** Newest first. */
export async function fetchChanges(supabase: SupabaseClient<Database>, f: ChangeFilters): Promise<AttendanceChangeRow[]> {
  const rows = await fetchAll<AttendanceChangeRow>((afterId, limit) => {
    // A record that was moved shows under both days.
    let query = supabase
      .from("attendance_changes_report").select("*")
      .or(`and(day.gte.${f.from},day.lte.${f.to}),and(old_day.gte.${f.from},old_day.lte.${f.to})`);
    if (f.kinds.length) query = query.in("kind", f.kinds);
    if (f.companies.length) query = query.or(companyCondition(f.companies));
    if (f.own) query = query.eq("asked", false);
    if (f.search) query = query.or(["worker_name", "worker_code"].map((c) => `${c}.ilike.*${f.search}*`).join(","));
    return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
  });
  return rows.sort((a, b) => b.at.localeCompare(a.at));
}

const place = (c: Clocked) => `${c.package} > ${c.sub_package}`;
const clock = (iso: string | null, day: string, none: string) => (!iso ? none : sgDate(new Date(iso)) === day ? formatTime(iso) : formatDateTime(iso));
/** "Tue, 8 Dec, Day, 08:00 to 17:00 (9.00 h), Package > Area" */
export const clockedWords = (c: Clocked) =>
  `${formatDay(c.day)}, ${c.shift}, ${clock(c.clock_in, c.day, "no clock in")} to ${clock(c.clock_out, c.day, "no clock out")}${c.hours === null ? "" : ` (${Number(c.hours).toFixed(2)} h)`}, ${place(c)}`;

/** Only what differs, as [what, before, after]. */
export function differences(before: Clocked, after: Clocked): [string, string, string][] {
  const both: [string, string, string][] = [
    ["Day", formatDay(before.day), formatDay(after.day)],
    ["Shift", before.shift, after.shift],
    ["Package", place(before), place(after)],
    ["Clock in", clock(before.clock_in, before.day, "none"), clock(after.clock_in, after.day, "none")],
    ["Clock out", clock(before.clock_out, before.day, "none"), clock(after.clock_out, after.day, "none")],
  ];
  return both.filter(([, a, b]) => a !== b);
}

/** Hours that the change added to, or took off, what was clocked. */
export const hoursMoved = (c: Pick<AttendanceChangeRow, "before" | "after">) => Math.round((Number(c.after?.hours ?? 0) - Number(c.before?.hours ?? 0)) * 100) / 100;

export function changesTable(rows: AttendanceChangeRow[]): (string | number)[][] {
  const time = (iso: string | null | undefined) => (iso ? sgTimestamp(iso) : "");
  const side = (c: Clocked | null) => [c?.day ?? "", c?.shift ?? "", c?.package ?? "", c?.sub_package ?? "", time(c?.clock_in), time(c?.clock_out), c?.hours === null || c === null ? "" : Number(c.hours)];
  const names = ["Day", "Shift", "Package", "Sub-package", "Clock in", "Clock out", "Hours"];
  return [
    ["Changed at (SGT)", "Admin", "What", "Asked by the worker", "Worker ID", "Worker", "Work Permit company", "Payout company", ...names.map((n) => `${n} before`), ...names.map((n) => `${n} after`), "Hours added or taken off", "Reason", "Brought back"],
    ...rows.map((c) => [
      sgTimestamp(c.at), c.admin_name, c.kind, c.asked ? "Yes" : "No", c.worker_code, c.worker_name, c.named_employer ?? "", c.payout_company ?? "",
      ...side(c.before), ...side(c.after), hoursMoved(c), c.reason ?? "", time(c.undone_at),
    ]),
  ];
}
