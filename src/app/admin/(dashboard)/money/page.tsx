import { MoneyDashboard } from "@/components/admin/money-dashboard";
import { requireMoney } from "@/lib/admin-auth";
import { flagMissedClockOuts } from "@/lib/attendance";
import { totalOf } from "@/lib/claims";
import { lastDayOf, loadClaimSetup, loadReport, loadStates, loadSubBills, loadSubSetup } from "@/lib/claims-data";
import { addDays, sgDate } from "@/lib/dates";
import { moneyMonth, monthSteps, sameDaysBefore } from "@/lib/money";
import { monthDays, parseMonth } from "@/lib/month-grid";
import { FIRST_MONTH } from "@/lib/timecard";

export default async function MoneyPage({ searchParams }: PageProps<"/admin/money">) {
  const { supabase } = await requireMoney();
  await flagMissedClockOuts();
  const month = parseMonth(await searchParams);
  const until = month < FIRST_MONTH ? null : lastDayOf(month, sgDate(new Date()));
  if (!until) return <MoneyDashboard month={month} until={null} now={null} before={null} noSheet={[]} noBill={[]} steps={null} />;
  const days = monthDays(month);
  const earlier = monthDays(addDays(days[0], -1).slice(0, 7));
  const upTo = sameDaysBefore(until, days, earlier);
  const [setup, subs, bills, states] = await Promise.all([loadClaimSetup(supabase), loadSubSetup(supabase), loadSubBills(supabase, month), loadStates(supabase, month)]);
  const [rows, rowsBefore] = await Promise.all([
    loadReport(supabase, month, until, setup, subs),
    month > FIRST_MONTH ? loadReport(supabase, earlier[0].slice(0, 7), upTo, setup, subs) : null,
  ]);
  const now = moneyMonth(rows, days, until);
  return (
    <MoneyDashboard
      key={month} month={month} until={until} now={now} before={rowsBefore && { until: upTo, total: totalOf(rowsBefore) }}
      steps={monthSteps(states, now, setup.sheets, subs.subs, rows)}
      noSheet={setup.packages.filter((p) => p.is_active && !p.sheet_id).map((p) => p.code)}
      // A bill comes once the month is over.
      noBill={until === days[days.length - 1] ? subs.subs.filter((s) => now.by.company.some((c) => c.name === s.name && c.sub > 0) && !bills.some((b) => b.company_id === s.id)).map((s) => s.name) : []}
    />
  );
}
