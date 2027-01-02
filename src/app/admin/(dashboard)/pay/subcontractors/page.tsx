import { SubMonth } from "@/components/admin/sub-month";
import { requireMoney } from "@/lib/admin-auth";
import { flagMissedClockOuts } from "@/lib/attendance";
import { lastDayOf, loadKeptSheets, loadStates, loadSubBills, loadSubMonth, loadSubSetup } from "@/lib/claims-data";
import { sgDate } from "@/lib/dates";
import { parseMonth } from "@/lib/month-grid";
import { FIRST_MONTH } from "@/lib/timecard";

export default async function SubcontractorsPage({ searchParams }: PageProps<"/admin/pay/subcontractors">) {
  const { supabase } = await requireMoney();
  await flagMissedClockOuts();
  const params = await searchParams;
  const month = parseMonth(params);
  const until = month < FIRST_MONTH ? null : lastDayOf(month, sgDate(new Date()));
  const setup = await loadSubSetup(supabase);
  const [months, bills, all] = until ? await Promise.all([loadSubMonth(supabase, month, until, setup), loadSubBills(supabase, month), loadStates(supabase, month)]) : [[], [], []];
  const states = all.filter((s) => s.kind === "sub");
  return <SubMonth key={month} month={month} until={until} subs={setup.subs} months={months} bills={bills} states={states} kept={await loadKeptSheets(supabase, states)} sub={[params.sub ?? ""].flat()[0]} />;
}
