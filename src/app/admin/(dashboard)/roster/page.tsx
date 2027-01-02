import type { Metadata } from "next";
import { RosterManager } from "@/components/admin/roster-manager";
import { requireAdmin } from "@/lib/admin-auth";
import { loadApprovedLeave } from "@/lib/admin-data";
import type { SearchParams } from "@/lib/attendance-report";
import type { Worker } from "@/lib/database.types";
import { isDate, sgDate } from "@/lib/dates";
import { fetchAll } from "@/lib/fetch-all";
import { loadList, loadPackages } from "@/lib/reference-data";
import { mondayOf } from "@/lib/roster";

export const metadata: Metadata = { title: "Roster" };

export type RosterWorker = Pick<Worker, "id" | "worker_code" | "full_name" | "trade" | "packages" | "named_employer" | "payout_company">;

export default async function RosterPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { supabase } = await requireAdmin();
  const { day: asked } = await searchParams;
  const today = sgDate(new Date());
  const day = typeof asked === "string" && isDate(asked) ? asked : today;
  const [board, week, notes, briefings, leave, workers, { packages, subPackages }, trades, shifts] = await Promise.all([
    supabase.rpc("roster_board", { p_day: day }),
    supabase.rpc("roster_week", { p_from: mondayOf(day) }),
    supabase.from("roster_notes").select("*").eq("day", day),
    supabase.from("package_briefings").select("*"),
    loadApprovedLeave(supabase, day, day),
    fetchAll<RosterWorker>((afterId, limit) => {
      const query = supabase.from("workers").select("id, worker_code, full_name, trade, packages, named_employer, payout_company").eq("is_active", true);
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    loadPackages(),
    loadList("trades"),
    supabase.from("shifts").select("*").order("code"),
  ]);
  const error = board.error ?? week.error ?? notes.error ?? briefings.error ?? shifts.error;
  if (error) throw new Error(`Could not load the roster: ${error.message}`);
  return (
    <RosterManager
      key={day} day={day} today={today} rows={board.data ?? []} week={week.data ?? []} notes={notes.data ?? []} briefings={briefings.data ?? []}
      onLeave={leave.map((l) => l.worker_id)} workers={workers.sort((a, b) => a.full_name.localeCompare(b.full_name))}
      packages={packages} subPackages={subPackages} trades={trades} shifts={shifts.data ?? []}
    />
  );
}
