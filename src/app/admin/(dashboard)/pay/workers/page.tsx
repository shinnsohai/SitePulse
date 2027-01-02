import { WorkerPayManager } from "@/components/admin/worker-pay-manager";
import { requirePayroll } from "@/lib/admin-auth";
import { sgDate } from "@/lib/dates";
import { loadPayRules, loadPayWorkers } from "@/lib/pay-data";
import { loadCompanies } from "@/lib/reference-data";

export default async function WorkersPayPage({ searchParams }: PageProps<"/admin/pay/workers">) {
  const { supabase } = await requirePayroll();
  const [{ sets, items, groups }, everyone, companies, { q }] = await Promise.all([loadPayRules(supabase), loadPayWorkers(supabase), loadCompanies(), searchParams]);
  // A subcontractor pays its workers itself. One that someone entered pay or a company cost for stays here.
  const subs = new Set(companies.filter((c) => c.is_subcontractor).map((c) => c.name));
  const workers = everyone.filter((w) => w.pays.length > 0 || !subs.has(w.payout_company ?? w.named_employer ?? ""));
  const search = [q ?? ""].flat()[0];
  return <WorkerPayManager key={search} workers={workers} ofSubs={everyone.length - workers.length} sets={sets} items={items} groups={groups} today={sgDate(new Date())} search={search} />;
}
