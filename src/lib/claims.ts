import { type ClaimFacts, claimOfDay, type Charge, fixedCharges, type Part, subOfDay, workingDays } from "@/lib/claim-sheets";
import type { ClaimLine, ClaimMonth, ClaimSheet, Client, LeaveKind, LeaveRequest, PayItem, RestDaySwap, WorkerPay } from "@/lib/database.types";
import { isRestDay, workingDaysOf } from "@/lib/leave-balance";
import { type CostDay, currentOr, dailyPay, type DayKind, inForce } from "@/lib/pay";
import type { PaySet } from "@/lib/pay-excel";

// The money report: what each worker was charged for and what they cost, for every day and place.
// A subcontractor's worker has no pay here. What the subcontractor gets for them takes its place.

export type Hours = { nt: number; ot: number; bonus: number; other: number };

export const PROBLEMS = {
  hours: "Hours not settled",
  sheet: "Package has no claim sheet",
  price: "Role has no price",
  pay: "No pay set",
  sub: "No subcontractor price",
} as const;
export type Problem = keyof typeof PROBLEMS;

/** One worker at one place in one role on one day, a day that is paid without work, or a charge without a worker. */
export type ReportRow = {
  key: string;
  day: string;
  /** Empty for a charge without a worker. */
  workerId: string;
  code: string;
  worker: string;
  company: string;
  site: string;
  package: string;
  role: string;
  client: string;
  sheet: string;
  /** Why it is no work: "MC", "Public holiday", "Monthly charge". Empty for work. */
  off: string | null;
  hours: Hours;
  /** What the claim is made of. */
  parts: Part[];
  claimed: number | null;
  pay: number | null;
  /** What the worker's subcontractor gets. */
  sub: number | null;
  cost: number;
  /** Any problem keeps the row out of the money totals. */
  problems: Problem[];
  /** The attendance records behind it, whose role can be changed. */
  logs: string[];
};

export const NOWHERE = "Not at a site";
export const NO_CLIENT = "No client";
export const NO_SHEET = "No claim sheet";
const SEVERAL = "Several packages";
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
  sheets: ClaimSheet[];
  sheetPackages: { package_id: string; sheet_id: string }[];
  lines: ClaimLine[];
  subs: { id: string; name: string }[];
  /** Their prices, from subLines. */
  subLines: ClaimLine[];
  sets: PaySet[];
  items: PayItem[];
  pays: WorkerPay[];
  joined: Map<string, string>;
  swaps: RestDaySwap[];
  /** Approved leave that touches the month. */
  leave: (Pick<LeaveRequest, "kind" | "from_date" | "to_date" | "unpaid_days"> & { worker_id: string })[];
};

const round = (n: number) => Math.round(n * 100) / 100;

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
  const clients = new Map(input.clients.map((c) => [c.id, c.name]));
  const sheetsById = new Map(input.sheets.map((s) => [s.id, s]));
  const facts: ClaimFacts = {
    sheets: input.sheets, lines: input.lines, sheetOf: new Map(input.sheetPackages.map((p) => [p.package_id, p.sheet_id])), roles: new Map(input.roles.map((r) => [r.name, r.id])), holidays,
    workingDays: workingDays(month, holidays),
  };
  const billed = (sheetId: string | undefined) => {
    const sheet = sheetId ? sheetsById.get(sheetId) : undefined;
    return { sheet: sheet?.name ?? NO_SHEET, client: (sheet && clients.get(sheet.client_id)) ?? NO_CLIENT };
  };
  const sets = new Map(input.sets.map((s) => [s.id, s]));
  const paysOf = Map.groupBy(input.pays, (p) => p.worker_id);
  const swapsOf = Map.groupBy(input.swaps, (s) => s.worker_id);
  const leaveOf = Map.groupBy(input.leave, (l) => l.worker_id);
  const subIds = new Map(input.subs.map((s) => [s.name, s.id]));
  const rows: ReportRow[] = [];

  for (const w of input.workers) {
    const subId = w.company ? subIds.get(w.company) : undefined;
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
      const subPlaces = subId && r ? subOfDay(r, subId, w.id, { ...facts, lines: input.subLines }) : [];
      const sum = (parts: Part[]) => parts.reduce((total, x) => total + x.amount, 0);
      const base = { day: d.day, workerId: w.id, code: w.worker_code, worker: w.worker_name, company: w.company ?? NO_COMPANY_NAME };
      if (!r || r.records.length === 0) {
        const other = Number(r?.other ?? 0);
        // A subcontractor is not paid for a day without work. Only a company cost that someone entered counts.
        if (other === 0 && (subId ? !money?.cost : !money)) continue;
        const leave = away.get(d.day);
        rows.push({
          ...base, key: `${w.id} ${d.day}`, site: NOWHERE, package: NOWHERE, role: NO_ROLE, client: NO_CLIENT, sheet: NO_SHEET, logs: [], parts: [],
          off: other !== 0 ? "Other hours" : leave ? `${leave.kind}${leave.paid ? "" : ", unpaid"}` : d.kind === "Public holiday" ? "Public holiday" : "No work",
          hours: { nt: 0, ot: 0, bonus: 0, other }, claimed: 0, pay: subId ? 0 : (money?.pay ?? null), cost: money?.cost ?? 0,
          ...(!subId ? { sub: 0, problems: money && money.pay !== null ? [] : ["pay" as const] }
            : subPlaces.length === 0 ? { sub: 0, problems: [] }
            : subPlaces[0].line ? { sub: sum(subPlaces[0].parts), problems: [] } : { sub: null, problems: ["sub" as const] }),
        });
        continue;
      }
      // Records at the same place in the same role are one row.
      const places = claimOfDay(r, facts);
      const hours = splitHours({ nt: Number(r.nt ?? 0), ot: Number(r.ot ?? 0), bonus: Number(r.bonus ?? 0), other: d.other ?? 0 }, places.map((p) => p.share));
      places.forEach((p, i) => {
        const place = p.packageId ? packages.get(p.packageId) : undefined;
        const problems: Problem[] = [];
        if (d.unsettled) problems.push("hours");
        if (!p.sheetId) problems.push("sheet");
        else if (!p.line) problems.push("price");
        const sub = subPlaces[i];
        if (subId ? !sub.line : !money || money.pay === null) problems.push(subId ? "sub" : "pay");
        rows.push({
          ...base, ...billed(p.sheetId), key: `${w.id} ${d.day} ${i}`, site: place?.site || "No site", package: place?.code ?? "Unknown", role: p.role ?? NO_ROLE,
          off: null, hours: hours[i], parts: p.parts, claimed: p.line && !d.unsettled ? sum(p.parts) : null,
          pay: d.unsettled ? null : subId ? 0 : money && money.pay !== null ? money.pay * p.share : null, sub: d.unsettled ? null : subId ? (sub.line ? sum(sub.parts) : null) : 0, cost: (money?.cost ?? 0) * p.share, problems, logs: p.records.map((x) => r.records[x].id),
        });
      });
    }
  }

  const noHours = { nt: 0, ot: 0, bonus: 0, other: 0 };
  const charge = (c: Charge) => ({ key: c.line.id, day: c.last, workerId: "", code: "", worker: c.line.name!, role: NO_ROLE, off: "Monthly charge", hours: noHours, parts: [], pay: 0, cost: 0, problems: [], logs: [] });
  for (const c of fixedCharges(input.lines, month, until)) {
    const at = input.sheetPackages.filter((p) => p.sheet_id === c.line.sheet_id).flatMap((p) => packages.get(p.package_id) ?? []);
    const sites = new Set(at.map((p) => p.site || "No site"));
    rows.push({
      ...charge(c), ...billed(c.line.sheet_id), company: NO_COMPANY_NAME, claimed: c.amount, sub: 0,
      site: sites.size === 1 ? [...sites][0] : sites.size ? "Several sites" : NOWHERE, package: at.length === 1 ? at[0].code : at.length ? SEVERAL : NOWHERE,
    });
  }
  for (const c of fixedCharges(input.subLines, month, until)) {
    const company = input.subs.find((s) => s.id === c.line.sheet_id)?.name;
    if (company) rows.push({ ...charge(c), company, client: NO_CLIENT, sheet: NO_SHEET, site: NOWHERE, package: NOWHERE, claimed: 0, sub: c.amount });
  }
  return rows;
}

// --------------------------------------------------------------------- adding up

export const GROUPS = { worker: "Worker", site: "Site", package: "Package", role: "Role", client: "Client", sheet: "Claim sheet", company: "Worker's company" } as const;
export type Group = keyof typeof GROUPS;
export type Total = { name: string; /** Different workers, and their days of work. */ workers: number; days: number; hours: number; claimed: number; pay: number; sub: number; cost: number; difference: number; /** Rows that are not in the money. */ missing: number };

export const difference = (r: Pick<ReportRow, "claimed" | "pay" | "sub" | "cost">) => (r.claimed === null || r.pay === null || r.sub === null ? null : r.claimed - r.pay - r.sub - r.cost);
export const hoursOf = (h: Hours) => h.nt + h.ot + h.bonus + h.other;
export const nameIn = (r: ReportRow, group: Group) => (group !== "worker" ? r[group] : r.code ? `${r.worker} (${r.code})` : r.worker);

/** Rows with a problem count in the days and hours, but not in the money: half a sum would look like a profit or a loss. */
export function totalOf(rows: ReportRow[], name = "Total"): Total {
  const t = { claimed: 0, pay: 0, sub: 0, cost: 0, hours: 0, missing: 0 };
  const workers = new Set<string>();
  const days = new Set<string>();
  for (const r of rows) {
    if (r.workerId) workers.add(r.workerId);
    if (r.off === null) days.add(`${r.workerId} ${r.day}`);
    t.hours += hoursOf(r.hours);
    if (r.problems.length > 0) t.missing += 1;
    else {
      t.claimed += r.claimed!;
      t.pay += r.pay!;
      t.sub += r.sub!;
      t.cost += r.cost;
    }
  }
  return { name, workers: workers.size, days: days.size, hours: round(t.hours), claimed: round(t.claimed), pay: round(t.pay), sub: round(t.sub), cost: round(t.cost), difference: round(t.claimed - t.pay - t.sub - t.cost), missing: t.missing };
}
/** The lowest difference first, since that is what to look at. */
export const totalsBy = (rows: ReportRow[], group: Group): Total[] =>
  [...Map.groupBy(rows, (r) => nameIn(r, group))].map(([name, list]) => totalOf(list, name)).sort((a, b) => a.difference - b.difference || a.name.localeCompare(b.name, "en", { numeric: true }));
