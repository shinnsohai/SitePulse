import { MonthlyClaim } from "@/components/admin/monthly-claim";
import { requirePayroll } from "@/lib/admin-auth";
import { flagMissedClockOuts } from "@/lib/attendance";
import { lastDayOf, loadClaims, loadClaimSetup } from "@/lib/claims-data";
import { sgDate } from "@/lib/dates";
import { parseMonth } from "@/lib/month-grid";
import { FIRST_MONTH } from "@/lib/timecard";

export default async function MonthlyClaimPage({ searchParams }: PageProps<"/admin/claims/monthly">) {
  const { supabase, allCompanies } = await requirePayroll();
  if (!allCompanies) return <p className="rounded-xl border bg-card px-5 py-8 text-center text-muted-foreground">A claim counts the workers of every company, so only admins of all companies can see it. Your own workers are in the cost report.</p>;
  await flagMissedClockOuts();
  const params = await searchParams;
  const month = parseMonth(params);
  const until = month < FIRST_MONTH ? null : lastDayOf(month, sgDate(new Date()));
  const setup = await loadClaimSetup(supabase);
  const clients = new Map(setup.clients.map((c) => [c.id, c.name]));
  return (
    <MonthlyClaim
      key={month} month={month} until={until} sheet={[params.sheet ?? ""].flat()[0]} sheets={setup.sheets.map((s) => ({ id: s.id, name: s.name, client: clients.get(s.client_id) ?? "" }))}
      claims={until ? await loadClaims(supabase, month, until, setup) : []}
    />
  );
}
