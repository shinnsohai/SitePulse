import { WorkerPayManager } from "@/components/admin/worker-pay-manager";
import { requirePayroll } from "@/lib/admin-auth";
import { sgDate } from "@/lib/dates";
import { loadPayRules, loadPayWorkers } from "@/lib/pay-data";

export default async function WorkersPayPage({ searchParams }: PageProps<"/admin/pay/workers">) {
  const { supabase } = await requirePayroll();
  const [{ sets, items }, workers, { q }] = await Promise.all([loadPayRules(supabase), loadPayWorkers(supabase), searchParams]);
  const search = [q ?? ""].flat()[0];
  return <WorkerPayManager key={search} workers={workers} sets={sets} items={items} today={sgDate(new Date())} search={search} />;
}
