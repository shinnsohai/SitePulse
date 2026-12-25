import type { Metadata } from "next";
import Link from "next/link";
import { HeadcountChart, StatusChart, TrendChart } from "@/components/admin/charts";
import { Filters } from "@/components/admin/filters";
import { LocationAlerts } from "@/components/admin/location-alerts";
import { PpeStatus } from "@/components/admin/ppe-status";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireAdmin } from "@/lib/admin-auth";
import { loadList, loadLocationAlerts, loadPackages, loadPpe } from "@/lib/admin-data";
import { flagMissedClockOuts } from "@/lib/attendance";
import { fetchReport, parseFilters, reportQuery, type SearchParams, summarise, toQuery } from "@/lib/attendance-report";
import { addDays, formatDay, sgDate } from "@/lib/dates";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Overview" };

export default async function OverviewPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { supabase } = await requireAdmin();
  await flagMissedClockOuts();
  const params = await searchParams;
  const parsed = parseFilters({ ...params, q: undefined });
  const filters = { ...parsed, to: parsed.from };
  const day = filters.from;
  const week = Array.from({ length: 7 }, (_, i) => addDays(day, i - 6));

  const activeWorkers = supabase.from("workers").select("id", { count: "exact", head: true }).eq("is_active", true);
  const [{ packages, subPackages }, trades, active, ppe, location, rows, trend] = await Promise.all([
    loadPackages(supabase),
    loadList(supabase, "trades"),
    filters.trades.length ? activeWorkers.in("trade", filters.trades) : activeWorkers,
    loadPpe(supabase, { current: true }),
    loadLocationAlerts(supabase),
    fetchReport(supabase, filters),
    Promise.all(
      week.map(async (date) => {
        const { count, error } = await reportQuery(
          supabase,
          { ...filters, from: date, to: date },
          { count: "exact", head: true },
        );
        if (error) throw new Error(`Could not load the trend: ${error.message}`);
        return { date, count: count ?? 0 };
      }),
    ),
  ]);
  if (active.error) throw new Error("Could not count workers");
  const s = summarise(rows);

  const query = toQuery({ ...params, from: day, to: day }, ["from", "to", "shift", "package", "sub", "trade", "status"]);
  const flaggedQuery = new URLSearchParams(query);
  flaggedQuery.set("status", "Flagged");
  const isToday = day === sgDate(new Date());

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">
          {isToday ? "Today" : "Attendance"}, {formatDay(day)}
        </h1>
        <Link href={`/admin/attendance?${query}`} className={cn(buttonVariants({ variant: "outline" }))}>
          View records
        </Link>
      </div>
      <LocationAlerts {...location} />
      <Filters mode="day" packages={packages} subPackages={subPackages} trades={trades.map((t) => t.name)} />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Kpi label="Total active workers" value={active.count ?? 0} note={filters.trades.join(", ") || "All trades"} />
        <Kpi label={isToday ? "Clocked in today" : "Clocked in"} value={s.headcount} note="Different workers" />
        <Kpi label="Completed shifts" value={s.completed} note="Clocked out, nothing to check" />
        <Link
          href={`/admin/attendance?${flaggedQuery}`}
          className="rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring"
        >
          <Kpi
            label="Flagged exceptions"
            value={s.flagged}
            note={`${s.geofenceFlags} location, ${s.faceFlags} face, ${s.missedClockOuts} missed clock-out`}
            alert={s.flagged > 0}
          />
        </Link>
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <ChartCard title="Headcount by package and shift" className="lg:col-span-3">
          <HeadcountChart label="Package" data={s.byPackage} />
        </ChartCard>
        <ChartCard title="Status breakdown" className="lg:col-span-2">
          <StatusChart data={s.byStatus} />
        </ChartCard>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Headcount by trade and shift">
          <HeadcountChart label="Trade" data={s.byTrade} rows />
        </ChartCard>
        <ChartCard title="Attendance records, last 7 days">
          <TrendChart data={trend} />
        </ChartCard>
      </div>
      <PpeStatus
        rows={ppe.filter((r) => r.worker_is_active && (filters.trades.length === 0 || filters.trades.includes(r.trade ?? "")))}
        workers={active.count ?? 0}
      />
    </>
  );
}

function Kpi({ label, value, note, alert }: { label: string; value: number; note: string; alert?: boolean }) {
  return (
    <Card className={alert ? "h-full ring-2 ring-destructive" : "h-full"}>
      <CardContent>
        <p className="font-medium">{label}</p>
        <p className="mt-1 font-heading text-4xl font-semibold">{value}</p>
        <p className="mt-1 text-muted-foreground">{note}</p>
      </CardContent>
    </Card>
  );
}

function ChartCard({ title, className, children }: { title: string; className?: string; children: React.ReactNode }) {
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="text-lg font-semibold">{title}</CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}
