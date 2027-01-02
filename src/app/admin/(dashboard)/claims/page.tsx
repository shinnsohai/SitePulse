import { CostReport } from "@/components/admin/cost-report";
import { requirePayroll } from "@/lib/admin-auth";
import { flagMissedClockOuts } from "@/lib/attendance";
import { lastDayOf, loadClaimSetup, loadReport } from "@/lib/claims-data";
import { sgDate } from "@/lib/dates";
import { parseMonth } from "@/lib/month-grid";
import { FIRST_MONTH } from "@/lib/timecard";

export default async function CostReportPage({ searchParams }: PageProps<"/admin/claims">) {
  const { supabase, allCompanies } = await requirePayroll();
  await flagMissedClockOuts();
  const params = await searchParams;
  const month = parseMonth(params);
  const until = month < FIRST_MONTH ? null : lastDayOf(month, sgDate(new Date()));
  const setup = await loadClaimSetup(supabase);
  const search = [params.q ?? ""].flat()[0];
  return <CostReport key={`${month} ${search}`} rows={until ? await loadReport(supabase, month, until, setup, allCompanies) : []} month={month} until={until} roles={setup.roles} search={search} />;
}
