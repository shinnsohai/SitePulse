import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TimecardDetail } from "@/components/admin/timecard-detail";
import { id } from "@/lib/admin-action";
import { requireAdmin } from "@/lib/admin-auth";
import { flagMissedClockOuts } from "@/lib/attendance";
import type { SearchParams } from "@/lib/attendance-report";
import { loadMarks } from "@/lib/claims-data";
import { sgDate } from "@/lib/dates";
import { monthDays, parseMonth } from "@/lib/month-grid";
import { loadSignature } from "@/lib/signatures";
import { loadHolidays, loadTimecard } from "@/lib/timecards";

export const metadata: Metadata = { title: "Timecard" };

export default async function TimecardPage(p: { params: Promise<{ worker: string }>; searchParams: Promise<SearchParams> }) {
  const { supabase, id: adminId, isSuper } = await requireAdmin();
  const worker = id.safeParse((await p.params).worker);
  if (!worker.success) notFound();
  await flagMissedClockOuts(worker.data);
  const month = parseMonth(await p.searchParams);
  const days = monthDays(month);
  const last = days[days.length - 1];
  const [card, holidays, signs, reviews, approvals, closings, signature, marks] = await Promise.all([
    loadTimecard(supabase, worker.data, month),
    loadHolidays(supabase, days[0], last),
    supabase.from("timecard_signs").select("*").eq("worker_id", worker.data).gte("day", days[0]).lte("day", last).order("signed_at", { ascending: false }),
    supabase.from("timecard_reviews").select("*").eq("worker_id", worker.data).gte("day", days[0]).lte("day", last).order("reviewed_at", { ascending: false }),
    supabase
      .from("timecard_approvals")
      .select("id, worker_id, month, admin_name, approved_at, reopened_at, reopened_by_name, reopen_reason")
      .eq("worker_id", worker.data).eq("month", days[0]).order("approved_at", { ascending: false }),
    supabase.from("timecard_early_closings").select("*").eq("worker_id", worker.data).eq("month", days[0]).order("closed_at", { ascending: false }),
    loadSignature({ admin_id: adminId }),
    loadMarks(supabase, days[0], last, worker.data),
  ]);
  const error = signs.error ?? reviews.error ?? approvals.error ?? closings.error;
  if (error) throw new Error(`Could not load the history of this timecard: ${error.message}`);
  if (!card) notFound();
  return (
    <TimecardDetail
      card={card} month={month} today={sgDate(new Date())} holidays={holidays} isSuper={isSuper} hasSignature={signature !== null}
      signs={signs.data ?? []} reviews={reviews.data ?? []} approvals={approvals.data ?? []} closings={closings.data ?? []} marks={marks}
    />
  );
}
