import { PayTry } from "@/components/admin/pay-try";
import { requirePayroll } from "@/lib/admin-auth";
import { sgDate } from "@/lib/dates";
import { fetchAll } from "@/lib/fetch-all";
import type { RestDaySwap } from "@/lib/database.types";
import { loadPayRules, loadPayWorkers } from "@/lib/pay-data";
import { FIRST_MONTH } from "@/lib/timecard";
import { loadHolidays } from "@/lib/timecards";

export default async function TryPayPage() {
  const { supabase } = await requirePayroll();
  const [{ sets, items }, workers, holidays, swaps] = await Promise.all([
    loadPayRules(supabase),
    loadPayWorkers(supabase),
    loadHolidays(supabase, `${FIRST_MONTH}-01`, "2099-12-31"),
    fetchAll<RestDaySwap>((afterId, limit) => {
      const query = supabase.from("rest_day_swaps").select("*");
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
  ]);
  return <PayTry sets={sets} items={items} workers={workers.filter((w) => w.pays.length > 0)} holidays={holidays.map((h) => h.day)} swaps={swaps} month={sgDate(new Date()).slice(0, 7)} />;
}
