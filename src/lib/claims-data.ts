import "server-only";
import type { requirePayroll } from "@/lib/admin-auth";
import { type LiveRow, type ReportRow, reportRows } from "@/lib/claims";
import { type ClaimFacts, claimOfDay, type SheetClaim, sheetClaims, subLines, subOfDay, tallyOf, workingDays } from "@/lib/claim-sheets";
import type { ClaimSetup } from "@/lib/claims-excel";
import type { ClaimLine, ClaimMonth, ClaimUse, DayMark, LeaveRequest, MonthState, PayAdjustment, PayLoan, RestDaySwap, SubBill, SubLine, WorkerLeave, WorkerPay } from "@/lib/database.types";
import { addDays } from "@/lib/dates";
import { fetchAll } from "@/lib/fetch-all";
import { monthDays } from "@/lib/month-grid";
import { type Kept, type KeptRow, withKept } from "@/lib/month-states";
import { monthlyPay, type MonthRow, type PersonFacts } from "@/lib/monthly-pay";
import { loadPayRules } from "@/lib/pay-data";
import { type SubSetup, withWorkers } from "@/lib/subs-excel";
import { loadCompanies, loadList, loadPackages } from "@/lib/reference-data";
import { FIRST_MONTH } from "@/lib/timecard";
import { loadHolidays } from "@/lib/timecards";

// Row level security applies: everyone but Super Admins and Payroll admins of all companies gets nothing here.
type Db = Awaited<ReturnType<typeof requirePayroll>>["supabase"];

export async function loadClaimSetup(db: Db): Promise<ClaimSetup> {
  const [clients, sheets, links, lines, { packages }, roles] = await Promise.all([
    db.from("clients").select("*").order("name"),
    db.from("claim_sheets").select("*").order("name"),
    db.from("claim_sheet_packages").select("*"),
    fetchAll<ClaimLine>((afterId, limit) => {
      const query = db.from("claim_lines").select("*");
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    loadPackages(),
    loadList("trades"),
  ]);
  const error = clients.error ?? sheets.error ?? links.error;
  if (error) throw new Error(`Could not load the claim sheets: ${error.message}`);
  const sheetOf = new Map(links.data!.map((l) => [l.package_id, l.sheet_id]));
  return {
    clients: clients.data!, sheets: sheets.data!, lines: lines.sort((a, b) => a.place - b.place), roles: roles.map(({ id, name, is_active }) => ({ id, name, is_active })),
    packages: packages.map(({ id, code, name, site, is_active }) => ({ id, code, name, site, is_active, sheet_id: sheetOf.get(id) ?? null })),
  };
}

/** The subcontractors with their prices, and who works for them. */
export async function loadSubSetup(db: Db): Promise<SubSetup> {
  const [companies, lines, roles, workers] = await Promise.all([
    db.from("companies").select("id, name, is_active, is_subcontractor").order("name"),
    fetchAll<SubLine>((afterId, limit) => {
      const query = db.from("sub_lines").select("*");
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    loadList("trades"),
    fetchAll<{ id: string; worker_code: string; full_name: string; named_employer: string | null; payout_company: string | null; is_active: boolean }>((afterId, limit) => {
      const query = db.from("workers").select("id, worker_code, full_name, named_employer, payout_company, is_active");
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
  ]);
  if (companies.error) throw new Error(`Could not load the subcontractors: ${companies.error.message}`);
  const subs = companies.data.filter((c) => c.is_subcontractor).map(({ id, name }) => ({ id, name }));
  return {
    subs, others: companies.data.filter((c) => !c.is_subcontractor && c.is_active).map(({ id, name }) => ({ id, name })),
    lines: subLines(lines.sort((a, b) => a.place - b.place)), roles: roles.map(({ id, name, is_active }) => ({ id, name, is_active })),
    // The company that pays a worker is the one that counts, as in claim_month.
    workers: workers.flatMap((w) => { const sub = subs.find((c) => c.name === (w.payout_company ?? w.named_employer)); return sub ? [{ id: w.id, code: w.worker_code, name: w.full_name, is_active: w.is_active, sub_id: sub.id }] : []; })
      .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true })),
  };
}

/** The last day of the month that is over, or null when there is none yet. Today still changes, so it comes tomorrow. */
export function lastDayOf(month: string, today: string): string | null {
  const days = monthDays(month);
  const until = [days[days.length - 1], addDays(today, -1)].sort()[0];
  return until < days[0] ? null : until;
}

const loadMonth = (db: Db, first: string) =>
  fetchAll<ClaimMonth>((afterId, limit) => {
    const query = db.rpc("claim_month", { p_month: first });
    return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
  });

/** Everything that the pay of a month comes from, for the workers that this admin looks after. */
async function loadPayMonth(db: Db, month: string) {
  const days = monthDays(month);
  const [first, last] = [days[0], days[days.length - 1]];
  const [workers, { sets, items, groups, amounts }, holidays, pays, joined, people, swaps, leave, marks, adjustments] = await Promise.all([
    loadMonth(db, first),
    loadPayRules(db),
    // Leave can start in the month before, so its holidays count too.
    loadHolidays(db, "2026-01-01", "2099-12-31"),
    fetchAll<WorkerPay>((afterId, limit) => {
      const query = db.from("worker_pay").select("*").lte("from_date", last);
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    fetchAll<Pick<WorkerLeave, "worker_id" | "joined_on"> & { id: string }>(async (afterId, limit) => {
      const query = db.from("worker_leave").select("worker_id, joined_on");
      const { data, error } = await (afterId ? query.gt("worker_id", afterId) : query).order("worker_id").limit(limit);
      return { data: data?.map((l) => ({ ...l, id: l.worker_id })) ?? null, error };
    }),
    fetchAll<PersonFacts & { last_day: string | null }>((afterId, limit) => {
      const query = db.from("workers").select("id, trade, named_employer, payout_company, last_day");
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    fetchAll<RestDaySwap>((afterId, limit) => {
      const query = db.from("rest_day_swaps").select("*");
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    fetchAll<Pick<LeaveRequest, "id" | "kind" | "from_date" | "to_date" | "unpaid_days"> & { worker_id: string }>((afterId, limit) => {
      const query = db.from("leave_requests").select("id, worker_id, kind, from_date, to_date, unpaid_days").eq("status", "Approved").lte("from_date", last).gte("to_date", first);
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    loadMarks(db, first, last),
    fetchAll<PayAdjustment>((afterId, limit) => {
      const query = db.from("pay_adjustments").select("*").eq("month", first);
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
  ]);
  return {
    workers, sets, items, groups: amounts, groupNames: new Map(groups.map((g) => [g.id, g.name])), pays, swaps, leave, marks, adjustments, month: days, holidays: new Set(holidays.map((h) => h.day)),
    joined: new Map(joined.map((l) => [l.worker_id, l.joined_on])), people: new Map(people.map((p) => [p.id, p])), lastDays: new Map(people.flatMap((p) => (p.last_day ? [[p.id, p.last_day] as const] : []))),
  };
}

/** Course and downtime days. */
export async function loadMarks(db: Db, from: string, to: string, worker?: string): Promise<DayMark[]> {
  const found: DayMark[] = [];
  for (let at = 0; ; at += 1000) {
    const query = db.from("day_marks").select("*").gte("day", from).lte("day", to);
    const { data, error } = await (worker ? query.eq("worker_id", worker) : query).order("day").order("worker_id").range(at, at + 999);
    if (error) throw new Error(`Could not load the course and downtime days: ${error.message}`);
    found.push(...data);
    if (data.length < 1000) return found;
  }
}

/** The pay of everyone whom a subcontractor does not pay, and how many were left out for that. */
export async function loadMonthlyPay(db: Db, month: string, until: string): Promise<{ rows: MonthRow[]; ofSubs: number }> {
  const [facts, loans, companies] = await Promise.all([
    loadPayMonth(db, month),
    fetchAll<PayLoan>((afterId, limit) => {
      const query = db.from("pay_loans").select("*").lte("from_month", `${month}-01`);
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    loadCompanies(),
  ]);
  const subs = new Set(companies.filter((c) => c.is_subcontractor).map((c) => c.name));
  const own = facts.workers.filter((w) => !subs.has(w.company ?? ""));
  return { rows: monthlyPay({ ...facts, workers: own, until, loans }), ofSubs: facts.workers.length - own.length };
}

/** The report by the timecards, prices and pay of now. */
export async function loadLive(db: Db, month: string, until: string, setup: ClaimSetup, subs: SubSetup): Promise<LiveRow[]> {
  return reportRows({
    ...(await loadPayMonth(db, month)), until,
    packages: setup.packages, roles: setup.roles, clients: setup.clients, sheets: setup.sheets, lines: setup.lines, subs: subs.subs, subLines: subs.lines,
    sheetPackages: setup.packages.flatMap((p) => (p.sheet_id ? [{ package_id: p.id, sheet_id: p.sheet_id }] : [])),
  });
}

/** The report with the figures of what is submitted or approved. Only a whole month has those. */
export async function loadReport(db: Db, month: string, until: string, setup: ClaimSetup, subs: SubSetup): Promise<ReportRow[]> {
  const whole = until === monthDays(month).at(-1);
  const [rows, kept] = await Promise.all([loadLive(db, month, until, setup, subs), whole ? loadKept(db, month) : []]);
  return withKept(rows, kept);
}

/** What is not a draft any more. Payroll admins of some companies only see the one of the pay. */
export async function loadStates(db: Db, month: string): Promise<MonthState[]> {
  const { data, error } = await db.from("month_states").select("*").eq("month", `${month}-01`).order("id");
  if (error) throw new Error(`Could not load the status of the month: ${error.message}`);
  return data;
}

async function loadKept(db: Db, month: string): Promise<Kept[]> {
  const states = await loadStates(db, month);
  if (states.length === 0) return [];
  const { data, error } = await db.from("month_figures").select("state_id, rows").in("state_id", states.map((s) => s.id));
  if (error) throw new Error(`Could not load the kept figures: ${error.message}`);
  return states.map((state) => {
    const found = data.find((f) => f.state_id === state.id);
    // Live figures in their place would look like the kept ones.
    if (!found) throw new Error("The kept figures of a month are missing.");
    return { state, rows: found.rows as KeptRow[] };
  });
}

/** The claims or the months of subcontractors as they were kept. */
export async function loadKeptSheets(db: Db, states: MonthState[]): Promise<SheetClaim[]> {
  if (states.length === 0) return [];
  const { data, error } = await db.from("month_figures").select("state_id, sheet").in("state_id", states.map((s) => s.id));
  if (error) throw new Error(`Could not load the kept figures: ${error.message}`);
  return data.map((f) => f.sheet as SheetClaim);
}

/** The pay as it was approved, of the workers that this admin looks after. */
export async function loadKeptPay(db: Db, stateId: string): Promise<MonthRow[]> {
  const found: MonthRow[] = [];
  for (let at = 0; ; at += 500) {
    const { data, error } = await db.from("month_pay").select("figures").eq("state_id", stateId).order("place").range(at, at + 499);
    if (error) throw new Error(`Could not load the approved pay: ${error.message}`);
    found.push(...data.map((r) => r.figures as MonthRow));
    if (data.length < 500) return found;
  }
}

/** Only for admins who see every worker: for the others, the quantities would be too low. */
export async function loadClaims(db: Db, month: string, until: string, setup: ClaimSetup): Promise<SheetClaim[]> {
  const days = monthDays(month);
  const before: string[] = [];
  for (let m = FIRST_MONTH; m < month; m = addDays(monthDays(m).at(-1)!, 1).slice(0, 7)) before.push(m);
  const earlier = new Map<string, ClaimUse[]>();
  const loadUse = async (m: string) => void earlier.set(m, await fetchAll<ClaimUse>((afterId, limit) => {
    const query = db.rpc("claim_use", { p_month: `${m}-01` });
    return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
  }));
  const [workers, holidays] = await Promise.all([loadMonth(db, days[0]), loadHolidays(db, "2026-01-01", "2099-12-31")]);
  // A few at a time, so that a long contract does not take up the whole database.
  for (let i = 0; i < before.length; i += 4) await Promise.all(before.slice(i, i + 4).map(loadUse));

  const free = new Set(holidays.map((h) => h.day));
  const factsOf = (list: string[]): ClaimFacts => ({
    sheets: setup.sheets, lines: setup.lines, sheetOf: new Map(setup.packages.flatMap((p) => (p.sheet_id ? [[p.id, p.sheet_id] as const] : []))), roles: new Map(setup.roles.map((r) => [r.name, r.id])), holidays: free, workingDays: workingDays(list, free),
  });
  const facts = factsOf(days);
  return sheetClaims({
    ids: setup.sheets.map((s) => s.id), lines: setup.lines, roles: setup.roles, packages: new Map(setup.packages.map((p) => [p.id, p.code])), workers, month: days, until, workingDays: facts.workingDays,
    placesOf: (_, d) => claimOfDay(d, facts), before: before.map((m) => tallyOf(earlier.get(m)!, factsOf(monthDays(m)), monthDays(m), monthDays(m).at(-1)!)),
  });
}

/** What each subcontractor gets for a month, made like a claim. */
export async function loadSubMonth(db: Db, month: string, until: string, setup: SubSetup): Promise<SheetClaim[]> {
  const days = monthDays(month);
  const [workers, holidays, { packages }] = await Promise.all([loadMonth(db, days[0]), loadHolidays(db, days[0], days[days.length - 1]), loadPackages()]);
  const free = new Set(holidays.map((h) => h.day));
  const facts = { lines: setup.lines, roles: new Map(setup.roles.map((r) => [r.name, r.id])), holidays: free, workingDays: workingDays(days, free) };
  const idOf = new Map(setup.subs.map((s) => [s.name, s.id]));
  return sheetClaims({
    ids: setup.subs.map((s) => s.id), lines: setup.lines, roles: withWorkers(setup), packages: new Map(packages.map((p) => [p.id, p.code])), workers, month: days, until, workingDays: facts.workingDays, before: [],
    placesOf: (w, d) => { const id = w.company ? idOf.get(w.company) : undefined; return id ? subOfDay(d, id, w.id, facts) : []; },
  });
}

export async function loadSubBills(db: Db, month: string): Promise<SubBill[]> {
  const { data, error } = await db.from("sub_bills").select("*").eq("month", `${month}-01`);
  if (error) throw new Error(`Could not load the bills: ${error.message}`);
  return data;
}
