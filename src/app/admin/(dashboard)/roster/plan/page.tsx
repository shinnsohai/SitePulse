import type { Metadata } from "next";
import type { RosterWorker } from "@/app/admin/(dashboard)/roster/page";
import { RosterPlanner } from "@/components/admin/roster-planner";
import { requireAdmin } from "@/lib/admin-auth";
import { loadApprovedLeave } from "@/lib/admin-data";
import type { SearchParams } from "@/lib/attendance-report";
import { addDays, isDate, sgDate } from "@/lib/dates";
import { fetchAll } from "@/lib/fetch-all";
import { loadList, loadPackages } from "@/lib/reference-data";
import { mondayOf } from "@/lib/roster";
import { planWarnings, warningRange, type WorkerDays } from "@/lib/roster-plan";

export const metadata: Metadata = { title: "Roster, two weeks" };

export default async function RosterPlanPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { supabase } = await requireAdmin();
  const { from: asked } = await searchParams;
  const today = sgDate(new Date());
  const from = mondayOf(typeof asked === "string" && isDate(asked) ? asked : today);
  const to = addDays(from, 13);
  const around = warningRange(from, to);
  const [grid, first, second, leave, workers, { packages, subPackages }, trades, shifts, patterns, following, briefings] = await Promise.all([
    supabase.rpc("roster_grid", { p_from: around.from, p_to: around.to }),
    supabase.rpc("roster_week", { p_from: from }),
    supabase.rpc("roster_week", { p_from: addDays(from, 7) }),
    loadApprovedLeave(supabase, from, to),
    fetchAll<RosterWorker>((afterId, limit) => {
      const query = supabase.from("workers").select("id, worker_code, full_name, trade, packages, named_employer, payout_company").eq("is_active", true);
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    loadPackages(),
    loadList("trades"),
    supabase.from("shifts").select("*").order("code"),
    supabase.from("roster_patterns").select("*").order("name"),
    fetchAll<{ id: string; worker_id: string; pattern_id: string; from_day: string; to_day: string | null; filled_to: string }>((afterId, limit) => {
      const query = supabase.from("worker_patterns").select("id, worker_id, pattern_id, from_day, to_day, filled_to").or(`to_day.is.null,to_day.gte.${today}`);
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    supabase.from("package_briefings").select("*"),
  ]);
  const error = grid.error ?? first.error ?? second.error ?? shifts.error ?? patterns.error ?? briefings.error;
  if (error) throw new Error(`Could not load the roster: ${error.message}`);
  const warnings: Record<string, string[]> = {};
  const shown: Record<string, WorkerDays> = {};
  for (const { worker_id, days } of grid.data ?? []) {
    const found = planWarnings(days, shifts.data ?? [], from, to);
    if (found.length > 0) warnings[worker_id] = found.map((w) => w.text);
    shown[worker_id] = Object.fromEntries(Object.entries(days).filter(([d]) => d >= from && d <= to));
  }
  return (
    <RosterPlanner
      key={from} from={from} today={today} grid={shown} warnings={warnings} week={[...(first.data ?? []), ...(second.data ?? [])]}
      leave={leave.map((l) => ({ worker_id: l.worker_id, from: l.from_date, to: l.to_date }))} workers={workers.sort((a, b) => a.worker_code.localeCompare(b.worker_code, "en", { numeric: true }))}
      packages={packages} subPackages={subPackages} trades={trades} shifts={shifts.data ?? []} patterns={patterns.data ?? []} following={following} briefings={briefings.data ?? []}
    />
  );
}
