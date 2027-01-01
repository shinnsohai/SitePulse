import type { SupabaseClient } from "@supabase/supabase-js";
import { companyCondition } from "@/lib/companies";
import { addDays, isDate, sgDate } from "@/lib/dates";
import { fetchAll } from "@/lib/fetch-all";
import type { AttendanceReportRow, AttendanceStatus, Database, Shift } from "@/lib/database.types";

export const SHIFTS: Shift[] = ["Day", "Night"];
export const STATUSES: AttendanceStatus[] = ["Clocked In", "Completed", "Flagged"];

/** Records from before trades were required have none. */
export const NO_TRADE = "No trade";

/** Why a record is flagged, by the words the flag reason uses for it. */
export const FLAGS = {
  outside: { label: "Outside the site", words: ["Outside Geofence"] },
  uncertain: { label: "Location uncertain", words: ["Location Uncertain"] },
  face: { label: "Face not matched", words: ["Low Face Match", "No Face Detected"] },
  missed: { label: "Missed clock-out", words: ["Missed Clock Out"] },
  clock: { label: "Phone clock changed", words: ["Phone Clock Changed"] },
  late: { label: "Sent late", words: ["Sent Late"] },
  roster: { label: "Not as rostered", words: ["Not as Rostered"] },
} as const;
export type FlagKey = keyof typeof FLAGS;
const FLAG_KEYS = Object.keys(FLAGS) as FlagKey[];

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
  sites: string[];
  packageIds: string[];
  subPackageIds: string[];
  statuses: AttendanceStatus[];
  trades: string[];
  /** Either company of the worker, as it is now. */
  companies: string[];
  flags: FlagKey[];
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
    sites: all("site").filter((s) => s && s.length <= 80),
    packageIds: uuids("package"),
    subPackageIds: uuids("sub"),
    statuses: STATUSES.filter((s) => all("status").includes(s)),
    trades: all("trade").filter((t) => t && t.length <= 80),
    companies: all("company").filter((c) => c && c.length <= 120),
    flags: FLAG_KEYS.filter((key) => all("flag").includes(key)),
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
  /** Fewer columns load faster. The type still lists them all, so narrow the result. */
  columns = "*",
) {
  let query = supabase
    .from("attendance_report")
    .select(columns as "*", options)
    .gte("attendance_date", f.from)
    .lte("attendance_date", f.to);
  if (f.shifts.length) query = query.in("shift", f.shifts);
  if (f.sites.length) query = query.in("site", f.sites);
  if (f.packageIds.length) query = query.in("package_id", f.packageIds);
  if (f.subPackageIds.length) query = query.in("sub_package_id", f.subPackageIds);
  if (f.statuses.length) query = query.in("status", f.statuses);
  if (f.trades.length) query = query.or(tradeCondition(f.trades));
  if (f.companies.length) query = query.or(companyCondition(f.companies));
  if (f.flags.length) {
    query = query.or(f.flags.flatMap((key) => FLAGS[key].words.map((w) => `flag_reason.ilike.*${w}*`)).join(","));
  }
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

/** The month's records with only the given columns. Read in slices at once, since a month can be thousands. */
export async function fetchColumns<K extends keyof AttendanceReportRow>(
  supabase: SupabaseClient<Database>,
  f: ReportFilters,
  columns: readonly K[],
  daysPerSlice = 6,
): Promise<Pick<AttendanceReportRow, K>[]> {
  const slices: ReportFilters[] = [];
  for (let from = f.from; from <= f.to; from = addDays(from, daysPerSlice)) {
    const to = addDays(from, daysPerSlice - 1);
    slices.push({ ...f, from, to: to < f.to ? to : f.to });
  }
  const parts = await Promise.all(
    slices.map((slice) =>
      fetchAll<AttendanceReportRow>((afterId, limit) => {
        const query = reportQuery(supabase, slice, undefined, ["id", ...columns].join(","));
        return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
      }),
    ),
  );
  return parts.flat();
}

/** Distinct workers per shift under one heading, such as a package or a trade. */
export type Headcount = {
  name: string;
  /** What to filter by to see these records: a package ID or a trade. */
  value: string;
  Day: number;
  Night: number;
};

export type DaySummary = {
  headcount: number;
  completed: number;
  flagged: number;
  /** A record can count under several. */
  flags: Record<FlagKey, number>;
  byPackage: Headcount[];
  /** Largest first. */
  byTrade: Headcount[];
  byStatus: { name: AttendanceStatus; value: number }[];
};

type SummaryRow = Pick<
  AttendanceReportRow,
  "worker_id" | "trade" | "shift" | "package_id" | "package_code" | "status" | "flag_reason"
>;

function headcounts(rows: SummaryRow[], groupOf: (row: SummaryRow) => { name: string; value: string }): Headcount[] {
  const groups = new Map<string, { name: string } & Record<Shift, Set<string>>>();
  for (const row of rows) {
    const { name, value } = groupOf(row);
    let group = groups.get(value);
    if (!group) groups.set(value, (group = { name, Day: new Set(), Night: new Set() }));
    group[row.shift].add(row.worker_id);
  }
  return [...groups]
    .map(([value, s]) => ({ name: s.name, value, Day: s.Day.size, Night: s.Night.size }))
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
    flags: Object.fromEntries(
      FLAG_KEYS.map((key) => [key, count((r) => FLAGS[key].words.some((w) => r.flag_reason?.includes(w)))]),
    ) as DaySummary["flags"],
    byPackage: headcounts(rows, (r) => ({ name: r.package_code, value: r.package_id })),
    byTrade: headcounts(rows, (r) => ({ name: r.trade ?? NO_TRADE, value: r.trade ?? NO_TRADE })).sort((a, b) => b.Day + b.Night - (a.Day + a.Night)),
    byStatus: STATUSES.map((name) => ({ name, value: count((r) => r.status === name) })),
  };
}

/** For .or(). Trades may hold commas and spaces, and "No trade" is an empty column. */
export const tradeCondition = (trades: string[]) =>
  trades.map((t) => (t === NO_TRADE ? "trade.is.null" : `trade.eq."${t.replace(/["\\]/g, "\\$&")}"`)).join(",");

/** The attendance table for the same filters with these ones replaced. */
export function recordsHref(query: string, changes: Record<string, string>): string {
  const params = new URLSearchParams(query);
  for (const [key, value] of Object.entries(changes)) params.set(key, value);
  return `/admin/attendance?${params}`;
}
