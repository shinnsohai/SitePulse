import type { Metadata } from "next";
import { TimecardsManager } from "@/components/admin/timecards-manager";
import { requireAdmin } from "@/lib/admin-auth";
import { flagMissedClockOuts } from "@/lib/attendance";
import type { SearchParams } from "@/lib/attendance-report";
import { sgDate } from "@/lib/dates";
import { parseMonth } from "@/lib/month-grid";
import { loadTimecards } from "@/lib/timecards";

export const metadata: Metadata = { title: "Timecards" };

export default async function TimecardsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { supabase } = await requireAdmin();
  await flagMissedClockOuts();
  const month = parseMonth(await searchParams);
  return <TimecardsManager key={month} month={month} today={sgDate(new Date())} cards={await loadTimecards(supabase, month)} />;
}
