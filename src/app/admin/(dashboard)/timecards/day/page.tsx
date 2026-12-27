import type { Metadata } from "next";
import { TimecardDays } from "@/components/admin/timecard-days";
import { requireAdmin } from "@/lib/admin-auth";
import { flagMissedClockOuts } from "@/lib/attendance";
import type { SearchParams } from "@/lib/attendance-report";
import { addDays, isDate, sgDate } from "@/lib/dates";
import { loadDay } from "@/lib/timecards";

export const metadata: Metadata = { title: "Timecards by day" };

export default async function TimecardDayPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { supabase } = await requireAdmin();
  await flagMissedClockOuts();
  const today = sgDate(new Date());
  const { date: asked } = await searchParams;
  // Yesterday is the last day that is over for everyone.
  const date = typeof asked === "string" && isDate(asked) ? (asked > today ? today : asked) : addDays(today, -1);
  return <TimecardDays key={date} date={date} today={today} workers={await loadDay(supabase, date)} />;
}
