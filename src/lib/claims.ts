import type { ClaimMonth, ClaimRate, Client, LeaveKind, LeaveRequest, PayItem, RestDaySwap, WorkerPay } from "@/lib/database.types";
import { isRestDay, workingDaysOf } from "@/lib/leave-balance";
import { type CostDay, currentOr, dailyPay, type DayKind, inForce } from "@/lib/pay";
import type { PaySet } from "@/lib/pay-excel";

// The boss's report: what each worker was charged for and what they cost, for every day and place.

export type RateValues = Pick<ClaimRate, "nt" | "ot" | "bonus" | "sunday" | "holiday">;
type RateKey = Pick<ClaimRate, "client_id" | "package_id" | "role_id" | "from_date">;

/** The rate for a role on a day. The closest one counts: package and role, then role, then package, then everything of the client. */
export function rateFor<T extends RateKey>(rates: T[], clientId: string, packageId: string, roleId: string | null, day: string): T | undefined {
  const mine = rates.filter((r) => r.client_id === clientId && (r.package_id === null || r.package_id === packageId) && (r.role_id === null || r.role_id === roleId) && r.from_date <= day);
  const closeness = (r: T) => (r.role_id ? 2 : 0) + (r.package_id ? 1 : 0);
  const best = Math.max(...mine.map(closeness));
  return inForce(mine.filter((r) => closeness(r) === best), day);
}

export type Hours = { nt: number; ot: number; bonus: number; other: number };
/** What a client is charged for these hours. On a Sunday or public holiday with a rate of its own, all hours get that rate. */
export function claimed(rate: RateValues, h: Hours, sunday: boolean, holiday: boolean): number {
  const special = (holiday ? rate.holiday : null) ?? (sunday ? rate.sunday : null);
  const nt = Number(special ?? rate.nt);
  const ot = Number(special ?? rate.ot ?? rate.nt);
  const bonus = Number(special ?? rate.bonus ?? rate.ot ?? rate.nt);
  return h.nt * nt + h.ot * ot + h.bonus * bonus + h.other * nt;
}

export const PROBLEMS = {
  hours: "Hours not settled",
  client: "Package has no client",
  rate: "No claim rate",
  pay: "No pay set",
} as const;
export type Problem = keyof typeof PROBLEMS;

/** One worker at one place in one role on one day, or a day that is paid without work. */
export type ReportRow = {
  key: string;
  day: string;
  workerId: string;
  code: string;
  worker: string;
  company: string;
  site: string;
  package: string;
  role: string;
  client: string;
  /** Why there is nothing to claim: "MC", "Public holiday". Empty for work. */
  off: string | null;
  hours: Hours;
  claimed: number | null;
  pay: number | null;
  cost: number;
  /** Any problem keeps the row out of the money totals. */
  problems: Problem[];
  /** The attendance records behind it, whose role can be changed. */
  logs: string[];
};

export const NOWHERE = "Not at a site";
export const NO_CLIENT = "No client";
const NO_ROLE = "No role";
const NO_COMPANY_NAME = "No company";

export type ReportInput = {
  workers: ClaimMonth[];
  /** Every day of the month. */
  month: string[];
  /** The last day that is over. */
  until: string;
  holidays: ReadonlySet<string>;
  packages: { id: string; code: string; site: string | null }[];
  roles: { id: string; name: string }[];
  clients: Client[];
  packageClients: { package_id: string; client_id: string }[];
  rates: ClaimRate[];
  sets: PaySet[];
  items: PayItem[];
  pays: WorkerPay[];
  joined: Map<string, string>;
  swaps: RestDaySwap[];
  /** Approved leave that touches the month. */
  leave: (Pick<LeaveRequest, "kind" | "from_date" | "to_date" | "unpaid_days"> & { worker_id: string })[];
};

const round = (n: number) => Math.round(n * 100) / 100;
const isSunday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() === 0;

/** Gives the NT, OT and Bonus of a day to its places in the order worked: the first hours are NT, wherever they were. */
export function splitHours(total: Hours, parts: number[]): Hours[] {
  const sum = parts.reduce((a, b) => a + b, 0);
  const all = total.nt + total.ot + total.bonus;
  let done = 0;
  return parts.map((part) => {
    const share = sum > 0 ? part / sum : 1 / parts.length;
    const [from, to] = [done, done + all * share];
    done = to;
    const within = (a: number, b: number) => Math.max(0, Math.min(to, b) - Math.max(from, a));
    return { nt: within(0, total.nt), ot: within(total.nt, total.nt + total.ot), bonus: within(total.nt + total.ot, all), other: total.other * share };
  });
}

export function reportRows(input: ReportInput): ReportRow[] {
  const { month, until, holidays } = input;
  const packages = new Map(input.packages.map((p) => [p.id, p]));
  const roles = new Map(input.roles.map((r) => [r.name, r.id]));
  const clients = new Map(input.clients.map((c) => [c.id, c.name]));
  const clientOf = new Map(input.packageClients.map((p) => [p.package_id, p.client_id]));
  const sets = new Map(input.sets.map((s) => [s.id, s]));
  const paysOf = Map.groupBy(input.pays, (p) => p.worker_id);
  const swapsOf = Map.groupBy(input.swaps, (s) => s.worker_id);
  const leaveOf = Map.groupBy(input.leave, (l) => l.worker_id);
  const rows: ReportRow[] = [];

  for (const w of input.workers) {
    const pays = paysOf.get(w.id) ?? [];
    const recorded = new Map(w.days.map((d) => [d.day, d]));
    const swaps = (swapsOf.get(w.id) ?? []).map((s) => ({ from: s.from_day, to: s.to_day }));
    const contractOn = (day: string) => {
      const contract = inForce(pays, day);
      const set = contract && sets.get(contract.set_id);
      const version = set && currentOr(set.versions, day);
      return contract && version ? { contract: { ...contract, rate: Number(contract.rate), min_hours: contract.min_hours === null ? null : Number(contract.min_hours) }, rules: { basis: set.basis, settings: version.settings, lines: version.lines } } : undefined;
    };
    const restFacts = (day: string) => {
      const at = contractOn(day);
      return { rest_day: at?.contract.rest_day ?? at?.rules.settings.rest_day ?? ("Sunday" as const), swaps };
    };
    const away = new Map<string, { kind: LeaveKind; paid: boolean }>();
    for (const l of leaveOf.get(w.id) ?? []) {
      const days = workingDaysOf(l, restFacts(l.from_date), holidays);
      days.forEach((day, i) => away.set(day, { kind: l.kind, paid: i < days.length - l.unpaid_days }));
    }

    const first = input.joined.get(w.id);
    const lastSeen = w.days.filter((d) => d.state !== "leave").at(-1)?.day ?? "";
    const days = month.map((day): CostDay => {
      const kind: DayKind = isRestDay(day, restFacts(day)) ? "Rest day" : holidays.has(day) ? "Public holiday" : "Normal day";
      const r = recorded.get(day);
      const unsettled = r !== undefined && r.nt === null && r.records.length > 0;
      const outside = !r?.records.length && ((first !== undefined && day < first) || (!w.is_active && day > lastSeen));
      const leave = away.get(day);
      return {
        day, kind, unsettled, outside, hours: Number(r?.nt ?? 0) + Number(r?.ot ?? 0) + Number(r?.bonus ?? 0), other: Number(r?.other ?? 0), night: r?.records.some((x) => x.night),
        ...(outside ? { away: "unpaid" as const } : leave && { away: leave.paid ? ("paid leave" as const) : ("unpaid" as const) }),
      };
    });
    const costs = dailyPay(contractOn, days, input.items, until);

    for (const d of days) {
      if (d.day > until) break;
      const r = recorded.get(d.day);
      const money = costs.get(d.day);
      const base = { day: d.day, workerId: w.id, code: w.worker_code, worker: w.worker_name, company: w.company ?? NO_COMPANY_NAME };
      if (!r || r.records.length === 0) {
        const other = Number(r?.other ?? 0);
        if (!money && other === 0) continue;
        const leave = away.get(d.day);
        rows.push({
          ...base, key: `${w.id} ${d.day}`, site: NOWHERE, package: NOWHERE, role: NO_ROLE, client: NO_CLIENT, logs: [],
          off: other !== 0 ? "Other hours" : leave ? `${leave.kind}${leave.paid ? "" : ", unpaid"}` : d.kind === "Public holiday" ? "Public holiday" : "No work",
          hours: { nt: 0, ot: 0, bonus: 0, other }, claimed: 0, pay: money?.pay ?? null, cost: money?.cost ?? 0, problems: money && money.pay !== null ? [] : ["pay"],
        });
        continue;
      }
      // Records at the same place in the same role are one row.
      const places = [...Map.groupBy(r.records, (x) => `${x.package_id} ${x.role}`).values()];
      const parts = places.map((p) => p.reduce((sum, x) => sum + Number(x.hours ?? 0), 0));
      const whole = parts.reduce((a, b) => a + b, 0);
      const hours = splitHours({ nt: Number(r.nt ?? 0), ot: Number(r.ot ?? 0), bonus: Number(r.bonus ?? 0), other: d.other ?? 0 }, parts);
      places.forEach((records, i) => {
        const { package_id: packageId, role } = records[0];
        const place = packageId ? packages.get(packageId) : undefined;
        const clientId = packageId ? clientOf.get(packageId) : undefined;
        const rate = clientId && packageId ? rateFor(input.rates, clientId, packageId, (role && roles.get(role)) || null, d.day) : undefined;
        const share = whole > 0 ? parts[i] / whole : 1 / places.length;
        const pay = d.unsettled || !money || money.pay === null ? null : money.pay * share;
        const problems: Problem[] = [];
        if (d.unsettled) problems.push("hours");
        if (!clientId) problems.push("client");
        else if (!rate) problems.push("rate");
        if (!money || money.pay === null) problems.push("pay");
        rows.push({
          ...base, key: `${w.id} ${d.day} ${i}`, site: place?.site || "No site", package: place?.code ?? "Unknown", role: role ?? NO_ROLE, client: (clientId && clients.get(clientId)) || NO_CLIENT,
          off: null, hours: hours[i], claimed: rate && !d.unsettled ? claimed(rate, hours[i], isSunday(d.day), holidays.has(d.day)) : null, pay, cost: (money?.cost ?? 0) * share, problems, logs: records.map((x) => x.id),
        });
      });
    }
  }
  return rows;
}

// --------------------------------------------------------------------- adding up

export const GROUPS = { worker: "Worker", site: "Site", package: "Package", role: "Role", client: "Client", company: "Worker's company" } as const;
export type Group = keyof typeof GROUPS;
export type Total = { name: string; /** Different workers, and their days of work. */ workers: number; days: number; hours: number; claimed: number; pay: number; cost: number; difference: number; /** Rows that are not in the money. */ missing: number };

export const difference = (r: Pick<ReportRow, "claimed" | "pay" | "cost">) => (r.claimed === null || r.pay === null ? null : r.claimed - r.pay - r.cost);
export const hoursOf = (h: Hours) => h.nt + h.ot + h.bonus + h.other;
export const nameIn = (r: ReportRow, group: Group) => (group === "worker" ? `${r.worker} (${r.code})` : r[group]);

/** Rows with a problem count in the days and hours, but not in the money: half a sum would look like a profit or a loss. */
export function totalOf(rows: ReportRow[], name = "Total"): Total {
  const t = { claimed: 0, pay: 0, cost: 0, hours: 0, missing: 0 };
  const workers = new Set<string>();
  const days = new Set<string>();
  for (const r of rows) {
    workers.add(r.workerId);
    if (r.off === null) days.add(`${r.workerId} ${r.day}`);
    t.hours += hoursOf(r.hours);
    if (r.problems.length > 0) t.missing += 1;
    else {
      t.claimed += r.claimed!;
      t.pay += r.pay!;
      t.cost += r.cost;
    }
  }
  return { name, workers: workers.size, days: days.size, hours: round(t.hours), claimed: round(t.claimed), pay: round(t.pay), cost: round(t.cost), difference: round(t.claimed - t.pay - t.cost), missing: t.missing };
}
/** The lowest difference first, since that is what to look at. */
export const totalsBy = (rows: ReportRow[], group: Group): Total[] =>
  [...Map.groupBy(rows, (r) => nameIn(r, group))].map(([name, list]) => totalOf(list, name)).sort((a, b) => a.difference - b.difference || a.name.localeCompare(b.name, "en", { numeric: true }));
