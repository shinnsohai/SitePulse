import { MonthlyPay } from "@/components/admin/monthly-pay";
import { requirePayroll } from "@/lib/admin-auth";
import { flagMissedClockOuts } from "@/lib/attendance";
import { lastDayOf, loadKeptPay, loadMonthlyPay, loadStates } from "@/lib/claims-data";
import { sgDate } from "@/lib/dates";
import { parseMonth } from "@/lib/month-grid";
import { monthSum } from "@/lib/monthly-pay";
import { FIRST_MONTH } from "@/lib/timecard";

export default async function MonthlyPayPage({ searchParams }: PageProps<"/admin/pay/month">) {
  const { supabase } = await requirePayroll();
  await flagMissedClockOuts();
  const params = await searchParams;
  const month = parseMonth(params);
  const until = month < FIRST_MONTH ? null : lastDayOf(month, sgDate(new Date()));
  const [{ rows, ofSubs }, states] = until ? await Promise.all([loadMonthlyPay(supabase, month, until), loadStates(supabase, month)]) : [{ rows: [], ofSubs: 0 }, []];
  const state = states.find((s) => s.kind === "pay");
  const search = [params.q ?? ""].flat()[0];
  return <MonthlyPay key={`${month} ${search}`} month={month} until={until} rows={state ? await loadKeptPay(supabase, state.id) : rows} state={state} now={monthSum(rows).gross} ofSubs={ofSubs} search={search} />;
}
