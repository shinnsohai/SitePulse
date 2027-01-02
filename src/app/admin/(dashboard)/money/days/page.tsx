import { CostReport } from "@/components/admin/cost-report";
import { requireMoney } from "@/lib/admin-auth";
import { flagMissedClockOuts } from "@/lib/attendance";
import type { Problem } from "@/lib/claims";
import { lastDayOf, loadClaimSetup, loadReport, loadSubSetup } from "@/lib/claims-data";
import { sgDate } from "@/lib/dates";
import { parseMonth } from "@/lib/month-grid";
import { FIRST_MONTH } from "@/lib/timecard";

export default async function DaysPage({ searchParams }: PageProps<"/admin/money/days">) {
  const { supabase } = await requireMoney();
  await flagMissedClockOuts();
  const params = await searchParams;
  const month = parseMonth(params);
  const until = month < FIRST_MONTH ? null : lastDayOf(month, sgDate(new Date()));
  const [setup, subs] = await Promise.all([loadClaimSetup(supabase), loadSubSetup(supabase)]);
  const first = Object.fromEntries((["q", "client", "package", "company", "problem"] as const).map((k) => [k, [params[k] ?? ""].flat()[0]]));
  return (
    <CostReport
      key={`${month} ${JSON.stringify(first)}`} rows={until ? await loadReport(supabase, month, until, setup, subs) : []} month={month} until={until} roles={setup.roles}
      search={first.q} first={{ client: first.client, package: first.package, company: first.company }} problem={first.problem as Problem}
    />
  );
}
