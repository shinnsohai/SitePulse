import { MonthlyPay } from "@/components/admin/monthly-pay";
import { requirePayroll } from "@/lib/admin-auth";
import { flagMissedClockOuts } from "@/lib/attendance";
import { lastDayOf, loadMonthlyPay } from "@/lib/claims-data";
import { sgDate } from "@/lib/dates";
import { parseMonth } from "@/lib/month-grid";
import { FIRST_MONTH } from "@/lib/timecard";

export default async function MonthlyPayPage({ searchParams }: PageProps<"/admin/pay/month">) {
  const { supabase } = await requirePayroll();
  await flagMissedClockOuts();
  const params = await searchParams;
  const month = parseMonth(params);
  const until = month < FIRST_MONTH ? null : lastDayOf(month, sgDate(new Date()));
  const { rows, ofSubs } = until ? await loadMonthlyPay(supabase, month, until) : { rows: [], ofSubs: 0 };
  const search = [params.q ?? ""].flat()[0];
  return <MonthlyPay key={`${month} ${search}`} month={month} until={until} rows={rows} ofSubs={ofSubs} search={search} />;
}
