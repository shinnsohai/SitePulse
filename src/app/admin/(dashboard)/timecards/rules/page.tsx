import type { Metadata } from "next";
import { TimecardRules } from "@/components/admin/timecard-rules";
import { requireAdmin } from "@/lib/admin-auth";
import { sgDate } from "@/lib/dates";
import { loadHolidays } from "@/lib/timecards";

export const metadata: Metadata = { title: "Timecard rules" };

export default async function TimecardRulesPage() {
  const { supabase } = await requireAdmin();
  const today = sgDate(new Date());
  const [breaks, holidays] = await Promise.all([
    supabase.from("meal_breaks").select("*").order("from_date", { ascending: false }),
    loadHolidays(supabase, "2027-01-01", "2099-12-31"),
  ]);
  if (breaks.error) throw new Error(`Could not load the meal break: ${breaks.error.message}`);
  return <TimecardRules breaks={breaks.data} holidays={holidays} today={today} />;
}
