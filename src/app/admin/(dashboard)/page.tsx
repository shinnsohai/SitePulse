import type { Metadata } from "next";
import Link from "next/link";
import { HeadcountChart, StatusChart, TrendChart } from "@/components/admin/charts";
import { Filters } from "@/components/admin/filters";
import { Corrections } from "@/components/admin/corrections";
import { HeadcountMap } from "@/components/admin/headcount-map";
import { DetailReports } from "@/components/admin/detail-reports";
import { DeviceAlerts } from "@/components/admin/device-alerts";
import { ExpiringDocuments } from "@/components/admin/expiry";
import { EarlyClosings } from "@/components/admin/early-closing";
import { HeldClockings } from "@/components/admin/held-clockings";
import { LateClockIns } from "@/components/admin/late-clock-ins";
import { PendingLeave } from "@/components/admin/leave";
import { LocationAlerts } from "@/components/admin/location-alerts";
import { PpeStatus } from "@/components/admin/ppe-status";
import { ToDo } from "@/components/admin/to-do";
import { WaitingCertificates, WaitingFaces } from "@/components/admin/to-check";
import { RolesToConfirm } from "@/components/admin/roles-to-confirm";
import { StillClockedInList } from "@/components/admin/still-clocked-in";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireAdmin } from "@/lib/admin-auth";
import { loadCorrections, loadDetailReports, loadDeviceAlerts, loadExpiring, loadHeldClockings, loadLocationAlerts, loadNotClockedIn, loadPendingLeave, loadPpe, loadRolesToConfirm, loadStillClockedIn, loadWaitingCertificates, loadWaitingFaces } from "@/lib/admin-data";
import { flagMissedClockOuts } from "@/lib/attendance";
import {
  FLAGS,
  type FlagKey,
  fetchReport,
  NO_TRADE,
  parseFilters,
  recordsHref,
  reportQuery,
  type SearchParams,
  summarise,
  toQuery,
  tradeCondition,
} from "@/lib/attendance-report";
import { companyCondition, ofCompanies } from "@/lib/companies";
import { addDays, formatDay, sgDate } from "@/lib/dates";
import { mapRecords } from "@/lib/headcount-map";
import { GROUPS } from "@/lib/not-clocked-in";
import { loadList, loadPackages } from "@/lib/reference-data";
import { loadEarlyClosings, loadLateClockIns } from "@/lib/timecards";
import type { AttendanceStatus } from "@/lib/database.types";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Overview" };

export default async function OverviewPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { supabase } = await requireAdmin();
  await flagMissedClockOuts();
  const params = await searchParams;
  const parsed = parseFilters({ ...params, q: undefined, flag: undefined });
  const filters = { ...parsed, to: parsed.from };
  const day = filters.from;
  const today = sgDate(new Date());
  const week = Array.from({ length: 7 }, (_, i) => addDays(day, i - 6));

  let activeWorkers = supabase.from("workers").select("id", { count: "exact", head: true }).eq("is_active", true);
  if (filters.trades.length) activeWorkers = activeWorkers.or(tradeCondition(filters.trades));
  if (filters.companies.length) activeWorkers = activeWorkers.or(companyCondition(filters.companies));
  const [{ packages, subPackages }, trades, active, ppe, location, devices, corrections, held, leave, stillIn, reports, expiring, waiting, faces, late, early, roles, rows, missing, trend] = await Promise.all([
    loadPackages(),
    loadList("trades"),
    activeWorkers,
    loadPpe(supabase, { current: true }),
    loadLocationAlerts(supabase),
    loadDeviceAlerts(supabase),
    loadCorrections(supabase),
    loadHeldClockings(supabase),
    loadPendingLeave(supabase),
    loadStillClockedIn(supabase),
    loadDetailReports(supabase),
    loadExpiring(supabase, today),
    loadWaitingCertificates(supabase),
    loadWaitingFaces(supabase),
    loadLateClockIns(supabase),
    loadEarlyClosings(supabase),
    loadRolesToConfirm(supabase),
    fetchReport(supabase, filters),
    day > today ? null : loadNotClockedIn(supabase, day, filters, { lastSeen: false }),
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

  // Every figure below opens the records that it counts.
  const query = toQuery(
    { ...params, from: day, to: day },
    ["from", "to", "shift", "site", "package", "sub", "trade", "company", "status"],
  ).toString();
  const withStatus = (status: AttendanceStatus) => recordsHref(query, { status });
  const workersQuery = new URLSearchParams([["show", "active"], ...filters.trades.map((t) => ["trade", t]), ...filters.companies.map((c) => ["company", c])]);
  const flagNote = (["outside", "uncertain", "face", "missed", "clock", "late", "roster"] satisfies FlagKey[]).filter((key) => s.flags[key] > 0);
  const isToday = day === today;
  const fences = packages.flatMap((p) => (p.site_lat === null || p.site_lng === null ? [] : [{ id: p.id, lat: Number(p.site_lat), lng: Number(p.site_lng), radius: p.geofence_radius_m }]));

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
      <ToDo>
        <Corrections {...corrections} />
        <HeldClockings {...held} />
        <RolesToConfirm {...roles} packages={packages} subPackages={subPackages} trades={trades} />
        <EarlyClosings {...early} />
        <LateClockIns {...late} />
        <PendingLeave {...leave} />
        <WaitingCertificates {...waiting} today={today} />
        <WaitingFaces {...faces} />
        <StillClockedInList {...stillIn} />
        <DetailReports {...reports} />
        <ExpiringDocuments {...expiring} today={today} />
        <DeviceAlerts {...devices} />
        <LocationAlerts {...location} />
      </ToDo>
      <Filters mode="day" packages={packages} subPackages={subPackages} trades={trades.map((t) => t.name)} />
      <p className="text-muted-foreground">Click any figure, bar, slice or day to see its records.</p>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Kpi
          label="Total active workers"
          value={active.count ?? 0}
          note={[...filters.trades, ...filters.companies].join(", ") || "All trades"}
          href={`/admin/workers?${workersQuery}`}
        />
        <Kpi label={isToday ? "Clocked in today" : "Clocked in"} value={s.headcount} note="Different workers" href={recordsHref(query, {})} />
        {missing && (
          <Kpi
            label={isToday ? "Not clocked in yet" : "Not clocked in"}
            value={missing.workers.filter(GROUPS.yet.has).length}
            note={`Any shift. ${missing.workers.filter(GROUPS.leave.has).length} more on leave`}
            href={`/admin/attendance?${toQuery({ ...params, view: "missing", date: day }, ["view", "date", "site", "package", "sub", "trade", "company"])}`}
          />
        )}
        <Kpi label="Completed shifts" value={s.completed} note="Clocked out, nothing to check" href={withStatus("Completed")} />
        <Kpi
          label="Flagged exceptions"
          value={s.flagged}
          href={withStatus("Flagged")}
          alert={s.flagged > 0}
          note={
            flagNote.length === 0
              ? "Nothing to check"
              : flagNote.map((key, i) => (
                  <span key={key}>
                    {i > 0 && ", "}
                    <Link
                      href={recordsHref(query, { flag: key })}
                      className="relative z-10 underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring"
                    >
                      {s.flags[key]} {FLAGS[key].label.toLowerCase()}
                    </Link>
                  </span>
                ))
          }
        />
      </div>

      <HeadcountMap key={day} {...mapRecords(rows)} fences={fences} />

      <div className="grid gap-4 lg:grid-cols-5">
        <ChartCard title="Headcount by package and shift" className="lg:col-span-3">
          <HeadcountChart label="Package" data={s.byPackage} query={query} filter="package" />
        </ChartCard>
        <ChartCard title="Status breakdown" className="lg:col-span-2">
          <StatusChart data={s.byStatus} query={query} />
        </ChartCard>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Headcount by trade and shift">
          <HeadcountChart label="Trade" data={s.byTrade} query={query} filter="trade" rows />
        </ChartCard>
        <ChartCard title="Attendance records, last 7 days">
          <TrendChart data={trend} query={query} />
        </ChartCard>
      </div>
      <PpeStatus
        rows={ppe.filter((r) => r.worker_is_active && (filters.trades.length === 0 || filters.trades.includes(r.trade ?? NO_TRADE)) && ofCompanies(r, filters.companies))}
        workers={active.count ?? 0}
        trades={filters.trades}
      />
    </>
  );
}

/** The whole card opens `href`. Links inside the note lie above it. */
function Kpi(p: { label: string; value: number; note: React.ReactNode; href: string; alert?: boolean }) {
  return (
    <Card className={cn("relative h-full hover:bg-muted", p.alert && "ring-2 ring-destructive")}>
      <CardContent>
        <Link
          href={p.href}
          className="font-medium outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-3 focus-visible:after:ring-ring"
        >
          {p.label}
        </Link>
        <p className="mt-1 font-heading text-4xl font-semibold">{p.value}</p>
        <p className="mt-1 text-muted-foreground">{p.note}</p>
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
