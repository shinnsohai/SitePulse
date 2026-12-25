import type { SupabaseClient } from "@supabase/supabase-js";
import { isDate, sgDate } from "@/lib/dates";
import { fetchAll } from "@/lib/fetch-all";
import type { AttendanceReportRow, AttendanceStatus, Database, Shift } from "@/lib/database.types";

export const SHIFTS: Shift[] = ["Day", "Night"];
export const STATUSES: AttendanceStatus[] = ["Clocked In", "Completed", "Flagged"];

export const SORT_COLUMNS = {
  worker: "worker_name",
  date: "attendance_date",
  shift: "shift",
  package: "package_code",
  in: "clock_in_at",
  out: "clock_out_at",
  hours: "total_hours",
  status: "status",
} as const;
export type SortKey = keyof typeof SORT_COLUMNS;

export type ReportFilters = {
  from: string;
  to: string;
  /** An empty list means no limit. */
  shifts: Shift[];
  packageIds: string[];
  subPackageIds: string[];
  statuses: AttendanceStatus[];
  trades: string[];
  search?: string;
  sort: SortKey;
  ascending: boolean;
};

export type SearchParams = Record<string, string | string[] | undefined>;

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** Keeps every value of a repeated key, unlike Object.fromEntries. */
export const toParams = (query: URLSearchParams): SearchParams =>
  Object.fromEntries([...new Set(query.keys())].map((key) => {
    const values = query.getAll(key);
    return [key, values.length > 1 ? values : values[0]];
  }));

export function toQuery(params: SearchParams, keys = Object.keys(params)): URLSearchParams {
  const query = new URLSearchParams();
  for (const key of keys) for (const value of [params[key] ?? []].flat()) if (value) query.append(key, value);
  return query;
}

/** Turns untrusted URL parameters into filters, dropping anything invalid. */
export function parseFilters(params: SearchParams, today = sgDate(new Date())): ReportFilters {
  const get = (key: string) => {
    const value = params[key];
    return typeof value === "string" ? value : undefined;
  };
  const all = (key: string) => [...new Set([params[key] ?? []].flat())].slice(0, 200);
  const uuids = (key: string) => all(key).filter((value) => UUID.test(value));
  const date = (value: string | undefined) => (value && isDate(value) ? value : undefined);

  const from = date(get("from")) ?? date(get("date")) ?? today;
  const to = date(get("to")) ?? date(get("date")) ?? from;
  const sort = get("sort");
  return {
    from: from <= to ? from : to,
    to: from <= to ? to : from,
    shifts: SHIFTS.filter((s) => all("shift").includes(s)),
    packageIds: uuids("package"),
    subPackageIds: uuids("sub"),
    statuses: STATUSES.filter((s) => all("status").includes(s)),
    trades: all("trade").filter((t) => t && t.length <= 80),
    // These characters are syntax or wildcards in a PostgREST filter.
    search: get("q")?.replace(/[,()"\\%*_:]/g, " ").trim().slice(0, 60) || undefined,
    sort: sort && Object.hasOwn(SORT_COLUMNS, sort) ? (sort as SortKey) : "in",
    ascending: get("dir") === "asc",
  };
}

export function reportQuery(
  supabase: SupabaseClient<Database>,
  f: ReportFilters,
  options?: { count?: "exact"; head?: boolean },
) {
  let query = supabase
    .from("attendance_report")
    .select("*", options)
    .gte("attendance_date", f.from)
    .lte("attendance_date", f.to);
  if (f.shifts.length) query = query.in("shift", f.shifts);
  if (f.packageIds.length) query = query.in("package_id", f.packageIds);
  if (f.subPackageIds.length) query = query.in("sub_package_id", f.subPackageIds);
  if (f.statuses.length) query = query.in("status", f.statuses);
  if (f.trades.length) query = query.in("trade", f.trades);
  if (f.search) {
    query = query.or(["worker_name", "worker_code", "trade"].map((c) => `${c}.ilike.*${f.search}*`).join(","));
  }
  return query;
}

/** All matching records in the chosen order, with empty values last. */
export async function fetchReport(supabase: SupabaseClient<Database>, f: ReportFilters) {
  const rows = await fetchAll<AttendanceReportRow>((afterId, limit) => {
    const query = reportQuery(supabase, f);
    return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
  });
  const column = SORT_COLUMNS[f.sort];
  const direction = f.ascending ? 1 : -1;
  return rows.sort((x, y) => {
    const a = x[column];
    const b = y[column];
    if (a === b) return x.id < y.id ? -1 : 1;
    if (a === null) return 1;
    if (b === null) return -1;
    return (a < b ? -1 : 1) * direction;
  });
}

/** Distinct workers per shift under one heading, such as a package or a trade. */
export type Headcount = { name: string; Day: number; Night: number };

export type DaySummary = {
  headcount: number;
  completed: number;
  flagged: number;
  geofenceFlags: number;
  faceFlags: number;
  missedClockOuts: number;
  byPackage: Headcount[];
  /** Largest first. */
  byTrade: Headcount[];
  byStatus: { name: AttendanceStatus; value: number }[];
};

type SummaryRow = Pick<
  AttendanceReportRow,
  "worker_id" | "trade" | "shift" | "package_code" | "status" | "flag_reason" | "missed_clock_out"
>;

function headcounts(rows: SummaryRow[], nameOf: (row: SummaryRow) => string): Headcount[] {
  const groups = new Map<string, Record<Shift, Set<string>>>();
  for (const row of rows) {
    const name = nameOf(row);
    let group = groups.get(name);
    if (!group) groups.set(name, (group = { Day: new Set(), Night: new Set() }));
    group[row.shift].add(row.worker_id);
  }
  return [...groups]
    .map(([name, s]) => ({ name, Day: s.Day.size, Night: s.Night.size }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Completed means clocked out with nothing to check; a flagged record counts
 * only as flagged. Headcounts are distinct workers, so a worker with two shifts counts once.
 */
export function summarise(rows: SummaryRow[]): DaySummary {
  const count = (test: (row: SummaryRow) => boolean | undefined) => rows.filter(test).length;
  return {
    headcount: new Set(rows.map((r) => r.worker_id)).size,
    completed: count((r) => r.status === "Completed"),
    flagged: count((r) => r.status === "Flagged"),
    geofenceFlags: count((r) => r.flag_reason?.includes("Outside Geofence")),
    faceFlags: count((r) => /Low Face Match|No Face Detected/.test(r.flag_reason ?? "")),
    missedClockOuts: count((r) => r.missed_clock_out),
    byPackage: headcounts(rows, (r) => r.package_code),
    byTrade: headcounts(rows, (r) => r.trade ?? "No trade").sort((a, b) => b.Day + b.Night - (a.Day + a.Night)),
    byStatus: STATUSES.map((name) => ({ name, value: count((r) => r.status === name) })),
  };
}
