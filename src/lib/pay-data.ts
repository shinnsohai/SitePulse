import "server-only";
import type { requirePayroll } from "@/lib/admin-auth";
import type { WorkerLeave, WorkerPay } from "@/lib/database.types";
import { fetchAll } from "@/lib/fetch-all";
import type { PaySet, PayWorker } from "@/lib/pay-excel";

// Row level security applies: everyone but Super Admins and Payroll admins gets nothing here.
type Db = Awaited<ReturnType<typeof requirePayroll>>["supabase"];

export async function loadPayRules(db: Db) {
  const [sets, versions, items, groups, amounts] = await Promise.all([
    db.from("pay_rule_sets").select("*").order("created_at"),
    db.from("pay_rule_versions").select("*").order("from_date", { ascending: false }),
    db.from("pay_items").select("*").order("created_at"),
    db.from("cost_groups").select("*").order("name"),
    db.from("cost_group_amounts").select("*").order("from_date", { ascending: false }),
  ]);
  const error = sets.error ?? versions.error ?? items.error ?? groups.error ?? amounts.error;
  if (error) throw new Error(`Could not load the pay rules: ${error.message}`);
  return { sets: sets.data!.map((s): PaySet => ({ ...s, versions: versions.data!.filter((v) => v.set_id === s.id) })), items: items.data!, groups: groups.data!, amounts: amounts.data! };
}

export type PayListWorker = PayWorker & { trade: string | null; is_active: boolean; named_employer: string | null; payout_company: string | null };
type Row = Omit<PayListWorker, "pays" | "leave">;
/** The workers this admin looks after, by name. */
export async function loadPayWorkers(db: Db): Promise<PayListWorker[]> {
  const [workers, pays, leave] = await Promise.all([
    fetchAll<Row>((afterId, limit) => {
      const query = db.from("workers").select("id, worker_code, full_name, trade, is_active, named_employer, payout_company").eq("is_active", true);
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    fetchAll<WorkerPay>((afterId, limit) => {
      const query = db.from("worker_pay").select("*");
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    fetchAll<WorkerLeave & { id: string }>(async (afterId, limit) => {
      const query = db.from("worker_leave").select("*");
      const { data, error } = await (afterId ? query.gt("worker_id", afterId) : query).order("worker_id").limit(limit);
      return { data: data?.map((l) => ({ ...l, id: l.worker_id })) ?? null, error };
    }),
  ]);
  const byWorker = Map.groupBy(pays, (p) => p.worker_id);
  const starts = new Map(leave.map(({ id, ...l }) => [id, l]));
  return workers
    .map((w) => ({ ...w, pays: (byWorker.get(w.id) ?? []).sort((a, b) => b.from_date.localeCompare(a.from_date)), leave: starts.get(w.id) ?? null }))
    .sort((a, b) => a.full_name.localeCompare(b.full_name, "en", { numeric: true }) || a.worker_code.localeCompare(b.worker_code));
}
