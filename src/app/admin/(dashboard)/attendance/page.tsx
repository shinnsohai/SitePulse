import { Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { AddRecord, AttendanceTable } from "@/components/admin/attendance-table";
import { MonthChart } from "@/components/admin/charts";
import { Filters } from "@/components/admin/filters";
import { NotClockedInList } from "@/components/admin/not-clocked-in-list";
import { MonthTable } from "@/components/admin/month-table";
import { ViewSwitch } from "@/components/admin/view-switch";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireAdmin } from "@/lib/admin-auth";
import { loadApprovedLeave, loadNotClockedIn } from "@/lib/admin-data";
import { flagMissedClockOuts } from "@/lib/attendance";
import {
  fetchColumns,
  parseFilters,
  recordsHref,
  reportQuery,
  type SearchParams,
  SORT_COLUMNS,
  toQuery,
} from "@/lib/attendance-report";
import { formatDay, sgDate } from "@/lib/dates";
import { leaveMatches } from "@/lib/leave";
import { missingDay, MONTH_COLUMNS, monthDays, monthGrid, parseMonth, withLeave } from "@/lib/month-grid";
import { signPhotos } from "@/lib/photos";
import { loadList, loadPackages } from "@/lib/reference-data";
import { FACE_BUCKET } from "@/lib/supabase/service";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Attendance" };

const PAGE_SIZE = 25;

export default async function AttendancePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { supabase } = await requireAdmin();
  await flagMissedClockOuts();
  const params = await searchParams;
  if (params.view === "dashboard") return <Dashboard supabase={supabase} params={params} />;
  if (params.view === "missing") return <Missing supabase={supabase} params={params} />;
  const filters = parseFilters(params);

  const load = (page: number) =>
    reportQuery(supabase, filters, { count: "exact" })
      .order(SORT_COLUMNS[filters.sort], { ascending: filters.ascending, nullsFirst: false })
      .order("id")
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  let page = Math.min(100_000, Math.max(1, Math.trunc(Number(params.page)) || 1));
  const lists = Promise.all([loadPackages(), loadList("trades")]);
  let result = await load(page);
  // A page past the last one, as when records have since dropped out of the filters.
  if (page > 1 && (result.error?.code === "PGRST103" || result.data?.length === 0)) result = await load((page = 1));
  const [{ packages, subPackages }, trades] = await lists;
  const { data: rows, error, count } = result;
  if (error) throw new Error(`Could not load attendance: ${error.message}`);
  const total = count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const photos = await signPhotos(
    supabase,
    FACE_BUCKET,
    rows.flatMap((r) => [r.clock_in_reference_url, r.clock_in_photo_url, r.clock_out_reference_url, r.clock_out_photo_url]),
  );
  const query = toQuery(params, Object.keys(params).filter((key) => key !== "page"));
  const today = sgDate(new Date());
  const places = {
    packages: packages.map(({ id, name, site, is_active }) => ({ id, name, site, is_active })),
    subPackages: subPackages.map(({ id, name, package_id, is_active }) => ({ id, name, package_id, is_active })),
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Attendance records</h1>
        <div className="flex flex-wrap items-center gap-3">
          <ViewSwitch current="normal" />
          <AddRecord {...places} day={filters.to} today={today} />
          <a href={`/admin/attendance/export?${query}`} className={cn(buttonVariants())}>
            <Download aria-hidden /> Export CSV
          </a>
        </div>
      </div>
      <Filters mode="range" packages={packages} subPackages={subPackages} trades={trades.map((t) => t.name)} />
      <AttendanceTable
        rows={rows}
        photos={photos}
        total={total}
        page={page}
        pages={pages}
        sort={filters.sort}
        ascending={filters.ascending}
        query={query.toString()}
        places={places}
        today={today}
      />
    </>
  );
}

/** Who has not clocked in on a day. */
async function Missing({ supabase, params }: { supabase: Awaited<ReturnType<typeof requireAdmin>>["supabase"]; params: SearchParams }) {
  const day = missingDay(params);
  const [{ packages, subPackages }, trades, missing] = await Promise.all([
    loadPackages(),
    loadList("trades"),
    loadNotClockedIn(supabase, day, parseFilters(params), { lastSeen: true }),
  ]);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Not clocked in, {day === sgDate(new Date()) ? "today" : formatDay(day)}</h1>
        <ViewSwitch current="missing" />
      </div>
      <Filters mode="missing" packages={packages} subPackages={subPackages} trades={trades.map((t) => t.name)} />
      <NotClockedInList {...missing} />
    </>
  );
}

/** A month at a glance: every worker's days, with what is missing. */
async function Dashboard({ supabase, params }: { supabase: Awaited<ReturnType<typeof requireAdmin>>["supabase"]; params: SearchParams }) {
  const month = parseMonth(params);
  const days = monthDays(month);
  const shared = ["shift", "site", "package", "sub", "trade", "company"];
  const range = { from: days[0], to: days[days.length - 1] };
  const filters = { ...parseFilters(Object.fromEntries(shared.map((key) => [key, params[key]]))), ...range };
  const [{ packages, subPackages }, trades, rows, leave] = await Promise.all([
    loadPackages(),
    loadList("trades"),
    fetchColumns(supabase, filters, MONTH_COLUMNS),
    loadApprovedLeave(supabase, range.from, range.to),
  ]);
  const grid = monthGrid(rows, month);
  const workers = withLeave(grid.workers, leave, month, (l) => leaveMatches(l, filters, packages));
  // Every figure opens the records that it counts.
  const query = toQuery({ ...params, ...range }, ["from", "to", ...shared]).toString();
  const figures = [
    { label: "Workers", value: grid.workers.length.toLocaleString("en-SG"), href: recordsHref(query, { sort: "worker", dir: "asc" }) },
    { label: "Records", value: grid.records.toLocaleString("en-SG"), href: recordsHref(query, {}) },
    { label: "Average daily headcount", value: Math.round(grid.average).toLocaleString("en-SG") },
    { label: "Missed clock-outs", value: grid.missed.toLocaleString("en-SG"), href: recordsHref(query, { flag: "missed" }), alert: grid.missed > 0 },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Attendance dashboard</h1>
        <ViewSwitch current="dashboard" />
      </div>
      <Filters mode="month" packages={packages} subPackages={subPackages} trades={trades.map((t) => t.name)} />
      <div className="grid gap-4 lg:grid-cols-5">
        <div className="grid grid-cols-2 gap-4 lg:col-span-2">
          {figures.map((f) => (
            <Card key={f.label} className={cn("relative", f.href && "hover:bg-muted")}>
              <CardContent>
                {f.href ? (
                  <Link
                    href={f.href}
                    className="font-medium outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-3 focus-visible:after:ring-ring"
                  >
                    {f.label}
                  </Link>
                ) : (
                  <p className="font-medium">{f.label}</p>
                )}
                <p className={cn("mt-1 font-heading text-3xl font-semibold", f.alert && "text-destructive")}>{f.value}</p>
              </CardContent>
            </Card>
          ))}
        </div>
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle className="text-lg font-semibold">Daily headcount</CardTitle>
            <p className="text-muted-foreground">Different workers each day. Sundays are lighter.</p>
          </CardHeader>
          <CardContent>
            <MonthChart data={days.map((date, i) => ({ date, count: grid.headcount[i] }))} query={query} />
          </CardContent>
        </Card>
      </div>
      <MonthTable workers={workers} month={month} today={sgDate(new Date())} query={query} />
    </div>
  );
}
