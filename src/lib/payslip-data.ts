import "server-only";
import type { requirePayroll } from "@/lib/admin-auth";
import { lastDayOf, loadKeptPay, loadMonthlyPay, loadStates } from "@/lib/claims-data";
import type { MonthState } from "@/lib/database.types";
import { sgDate } from "@/lib/dates";
import { fetchAll } from "@/lib/fetch-all";
import { leaveBalance, type TakenLeave } from "@/lib/leave-balance";
import { loadLeaveBook } from "@/lib/leave-data";
import { monthDays } from "@/lib/month-grid";
import { type Payslip, payslipOf, type Slip } from "@/lib/payslip";
import { signPhotos } from "@/lib/photos";
import { loadCompanies } from "@/lib/reference-data";
import { createServiceClient, LOGO_BUCKET } from "@/lib/supabase/service";
import { FIRST_MONTH } from "@/lib/timecard";

// Row level security applies: an admin gets their own workers only.
type Db = Awaited<ReturnType<typeof requirePayroll>>["supabase"];

export type ShownSlip = Slip & { /** When workers could see it from. Null: they cannot. */ shownAt: string | null };
export type Slips = { until: string | null; state: MonthState | undefined; slips: ShownSlip[] };

/** The payslips of a month: as they were shown, or as they would be now. */
export async function loadSlips(db: Db, month: string): Promise<Slips> {
  const until = month < FIRST_MONTH ? null : lastDayOf(month, sgDate(new Date()));
  if (!until) return { until, state: undefined, slips: [] };
  const last = monthDays(month).at(-1)!;
  const [states, companies, people, book, approvals] = await Promise.all([
    loadStates(db, month),
    loadCompanies(),
    fetchAll<{ id: string; fin: string | null }>((afterId, limit) => {
      const query = db.from("workers").select("id, fin");
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    loadLeaveBook(db),
    fetchAll<{ id: string; worker_id: string }>((afterId, limit) => {
      const query = db.from("timecard_approvals").select("id, worker_id").eq("month", `${month}-01`).is("reopened_at", null);
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
  ]);
  const state = states.find((s) => s.kind === "pay");
  const [rows, shown] = await Promise.all([
    state ? loadKeptPay(db, state.id) : loadMonthlyPay(db, month, until).then((p) => p.rows),
    state
      ? fetchAll<{ id: string; worker_id: string | null; slip: unknown; shown_at: string }>((afterId, limit) => {
          const query = db.from("payslips").select("id, worker_id, slip, shown_at").eq("state_id", state.id);
          return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
        })
      : [],
  ]);
  // Leave of later months is not taken yet at the end of this one.
  const taken = (list: TakenLeave[]) => list.filter((l) => l.from_date <= last).map((l) => (l.to_date > last ? { ...l, to_date: last } : l));
  const facts = {
    month, companies, fins: new Map(people.map((p) => [p.id, p.fin])), approved: new Set(approvals.map((a) => a.worker_id)),
    leave: new Map([...book.facts].map(([id, f]) => [id, leaveBalance(f, taken(book.taken.get(id) ?? []), book.holidays, Number(month.slice(0, 4)), last)])),
  };
  const shownOf = new Map(shown.map((s) => [(s.slip as Payslip).id, s]));
  return {
    until, state,
    slips: rows.map((r) => {
      const s = shownOf.get(r.id);
      return s ? { slip: s.slip as Payslip, holds: [], shownAt: s.shown_at } : { ...payslipOf(r, facts), shownAt: null };
    }),
  };
}

/** Links to the logos of companies, by the name of the company. */
export async function loadLogos(names: (string | null)[]): Promise<Record<string, string>> {
  const wanted = (await loadCompanies()).filter((c) => c.logo && names.includes(c.name));
  const links = await signPhotos(createServiceClient(), LOGO_BUCKET, wanted.map((c) => c.logo));
  return Object.fromEntries(wanted.flatMap((c) => (links[c.logo!] ? [[c.name, links[c.logo!]]] : [])));
}

export type MyPayslip = { id: string; slip: Payslip; paidOn: string | null };
/** A worker's own payslips, latest first. The server's client skips row level security, so the ID is what limits it. */
export async function loadMyPayslips(workerId: string, payslipId?: string): Promise<MyPayslip[]> {
  const db = createServiceClient();
  const query = db.from("payslips").select("id, state_id, slip").eq("worker_id", workerId);
  const { data, error } = await (payslipId ? query.eq("id", payslipId) : query).order("month", { ascending: false }).limit(36);
  if (error) throw new Error(`Could not load the payslips: ${error.message}`);
  if (data.length === 0) return [];
  const states = await db.from("month_states").select("id, paid_on").in("id", data.map((p) => p.state_id));
  if (states.error) throw new Error(`Could not load the day of payment: ${states.error.message}`);
  const paid = new Map(states.data.map((s) => [s.id, s.paid_on]));
  return data.map((p) => ({ id: p.id, slip: p.slip as Payslip, paidOn: paid.get(p.state_id) ?? null }));
}
