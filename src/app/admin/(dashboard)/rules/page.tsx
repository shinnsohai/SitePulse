import type { Metadata } from "next";
import { ClockOutRules } from "@/components/admin/clock-out-rules";
import { TimecardRules } from "@/components/admin/timecard-rules";
import { requireAdmin } from "@/lib/admin-auth";
import type { ClockOutRule } from "@/lib/database.types";
import { sgDate } from "@/lib/dates";
import { fetchAll } from "@/lib/fetch-all";
import { FIRST_MONTH } from "@/lib/timecard";
import { loadHolidays } from "@/lib/timecards";

export const metadata: Metadata = { title: "Rules" };

type RuleWorker = { id: string; worker_code: string; full_name: string; trade: string | null; packages: string[]; named_employer: string | null; payout_company: string | null };

export default async function RulesPage() {
  const { supabase } = await requireAdmin();
  const today = sgDate(new Date());
  const [breaks, holidays, rules, workers, packages] = await Promise.all([
    supabase.from("meal_breaks").select("*").order("from_date", { ascending: false }),
    loadHolidays(supabase, `${FIRST_MONTH}-01`, "2099-12-31"),
    fetchAll<ClockOutRule>((afterId, limit) => {
      const query = supabase.from("clock_out_rules").select("*");
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    fetchAll<RuleWorker>((afterId, limit) => {
      const query = supabase.from("workers").select("id, worker_code, full_name, trade, packages, named_employer, payout_company").eq("is_active", true);
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    supabase.from("packages").select("code, name").order("code"),
  ]);
  if (breaks.error) throw new Error(`Could not load the meal break: ${breaks.error.message}`);
  if (packages.error) throw new Error(`Could not load the packages: ${packages.error.message}`);
  workers.sort((a, b) => a.full_name.localeCompare(b.full_name, "en", { numeric: true }) || a.worker_code.localeCompare(b.worker_code));
  return (
    <>
      <div className="space-y-2">
        <h1 className="font-heading text-3xl font-semibold">Rules</h1>
        <p className="max-w-3xl text-muted-foreground">How clock times become hours on the timecards. The attendance records always keep the real times.</p>
      </div>
      <ClockOutRules rules={rules} workers={workers} packages={packages.data} today={today} />
      <TimecardRules breaks={breaks.data} holidays={holidays} today={today} />
    </>
  );
}
