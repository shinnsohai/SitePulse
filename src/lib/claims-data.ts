import "server-only";
import type { requirePayroll } from "@/lib/admin-auth";
import { type ReportRow, reportRows } from "@/lib/claims";
import type { ClaimSetup } from "@/lib/claims-excel";
import type { ClaimMonth, ClaimRate, LeaveRequest, RestDaySwap, WorkerLeave, WorkerPay } from "@/lib/database.types";
import { addDays } from "@/lib/dates";
import { fetchAll } from "@/lib/fetch-all";
import { monthDays } from "@/lib/month-grid";
import { loadPayRules } from "@/lib/pay-data";
import { loadList, loadPackages } from "@/lib/reference-data";
import { loadHolidays } from "@/lib/timecards";

// Row level security applies: everyone but Super Admins and Payroll admins gets nothing here, and the latter their own workers.
type Db = Awaited<ReturnType<typeof requirePayroll>>["supabase"];

export async function loadClaimSetup(db: Db): Promise<ClaimSetup> {
  const [clients, links, rates, { packages }, roles] = await Promise.all([
    db.from("clients").select("*").order("name"),
    db.from("package_clients").select("*"),
    fetchAll<ClaimRate>((afterId, limit) => {
      const query = db.from("claim_rates").select("*");
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    loadPackages(),
    loadList("trades"),
  ]);
  const error = clients.error ?? links.error;
  if (error) throw new Error(`Could not load the clients: ${error.message}`);
  const clientOf = new Map(links.data!.map((l) => [l.package_id, l.client_id]));
  return {
    clients: clients.data!, rates, roles: roles.map(({ id, name, is_active }) => ({ id, name, is_active })),
    packages: packages.map(({ id, code, name, site, is_active }) => ({ id, code, name, site, is_active, client_id: clientOf.get(id) ?? null })),
  };
}

/** The last day of the month that is over, or null when there is none yet. Today still changes, so it comes tomorrow. */
export function lastDayOf(month: string, today: string): string | null {
  const days = monthDays(month);
  const until = [days[days.length - 1], addDays(today, -1)].sort()[0];
  return until < days[0] ? null : until;
}

export async function loadReport(db: Db, month: string, until: string, setup: ClaimSetup): Promise<ReportRow[]> {
  const days = monthDays(month);
  const [workers, { sets, items }, holidays, pays, joined, swaps, leave] = await Promise.all([
    fetchAll<ClaimMonth>((afterId, limit) => {
      const query = db.rpc("claim_month", { p_month: days[0] });
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    loadPayRules(db),
    // Leave can start in the month before, so its holidays count too.
    loadHolidays(db, "2026-01-01", "2099-12-31"),
    fetchAll<WorkerPay>((afterId, limit) => {
      const query = db.from("worker_pay").select("*").lte("from_date", days[days.length - 1]);
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    fetchAll<Pick<WorkerLeave, "worker_id" | "joined_on"> & { id: string }>(async (afterId, limit) => {
      const query = db.from("worker_leave").select("worker_id, joined_on");
      const { data, error } = await (afterId ? query.gt("worker_id", afterId) : query).order("worker_id").limit(limit);
      return { data: data?.map((l) => ({ ...l, id: l.worker_id })) ?? null, error };
    }),
    fetchAll<RestDaySwap>((afterId, limit) => {
      const query = db.from("rest_day_swaps").select("*");
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    fetchAll<Pick<LeaveRequest, "id" | "kind" | "from_date" | "to_date" | "unpaid_days"> & { worker_id: string }>((afterId, limit) => {
      const query = db.from("leave_requests").select("id, worker_id, kind, from_date, to_date, unpaid_days").eq("status", "Approved").lte("from_date", days[days.length - 1]).gte("to_date", days[0]);
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
  ]);
  return reportRows({
    workers, month: days, until, sets, items, pays, swaps, leave, holidays: new Set(holidays.map((h) => h.day)), joined: new Map(joined.map((l) => [l.worker_id, l.joined_on])),
    packages: setup.packages, roles: setup.roles, clients: setup.clients, rates: setup.rates,
    packageClients: setup.packages.flatMap((p) => (p.client_id ? [{ package_id: p.id, client_id: p.client_id }] : [])),
  });
}
