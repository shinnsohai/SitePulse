import { Payslips } from "@/components/admin/payslips";
import { requirePayroll } from "@/lib/admin-auth";
import { flagMissedClockOuts } from "@/lib/attendance";
import { parseMonth } from "@/lib/month-grid";
import { loadLogos, loadSlips } from "@/lib/payslip-data";

export default async function PayslipsPage({ searchParams }: PageProps<"/admin/pay/payslips">) {
  const { supabase } = await requirePayroll();
  await flagMissedClockOuts();
  const month = parseMonth(await searchParams);
  const { until, state, slips } = await loadSlips(supabase, month);
  return <Payslips key={month} month={month} until={until} state={state} slips={slips} logos={await loadLogos(slips.map((s) => s.slip.company))} />;
}
