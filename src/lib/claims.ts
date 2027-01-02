import { type ClaimFacts, claimOfDay, type Charge, fixedCharges, type Part, subOfDay, workingDays } from "@/lib/claim-sheets";
import type { ClaimLine, ClaimMonth, ClaimSheet, Client, PayAdjustment, PayItem } from "@/lib/database.types";
import { sumKind, withoutCpf } from "@/lib/monthly-pay";
import { dailyPay } from "@/lib/pay";
import { type MonthFacts, workerMonths } from "@/lib/worker-month";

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

/** With what its claim sheet and subcontractor are, for the months that keep their figures. */
export type LiveRow = ReportRow & { sheetId: string | null; subId: string | null };

export type ReportInput = MonthFacts & {
  workers: ClaimMonth[];
  /** The last day that is over. */
  until: string;
  packages: { id: string; code: string; site: string | null }[];
  roles: { id: string; name: string }[];
  clients: Client[];
  sheets: ClaimSheet[];
  sheetPackages: { package_id: string; sheet_id: string }[];
  lines: ClaimLine[];
  subs: { id: string; name: string }[];
  /** Their prices, from subLines. */
  subLines: ClaimLine[];
  items: PayItem[];
  /** What was entered for this month only. */
  adjustments: Pick<PayAdjustment, "worker_id" | "kind" | "amount">[];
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

export function reportRows(input: ReportInput): LiveRow[] {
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
    return { sheetId: sheet?.id ?? null, sheet: sheet?.name ?? NO_SHEET, client: (sheet && clients.get(sheet.client_id)) ?? NO_CLIENT };
  };
  const monthOf = workerMonths(input);
  const adjustmentsOf = Map.groupBy(input.adjustments, (a) => a.worker_id);
  const subIds = new Map(input.subs.map((s) => [s.name, s.id]));
  const rows: LiveRow[] = [];

  for (const w of input.workers) {
    const subId = w.company ? subIds.get(w.company) : undefined;
    const { days, contractOn, away, recorded } = monthOf(w);
    const adjustments = adjustmentsOf.get(w.id) ?? [];
    const costs = dailyPay(contractOn, days, withoutCpf(input.items, adjustments), until, { pay: sumKind(adjustments, "Addition"), cost: sumKind(adjustments, "Company CPF") });

    for (const d of days) {
      if (d.day > until) break;
      const r = recorded.get(d.day);
      const money = costs.get(d.day);
      const subPlaces = subId && r ? subOfDay(r, subId, w.id, { ...facts, lines: input.subLines }) : [];
      const sum = (parts: Part[]) => parts.reduce((total, x) => total + x.amount, 0);
      const base = { day: d.day, workerId: w.id, code: w.worker_code, worker: w.worker_name, company: w.company ?? NO_COMPANY_NAME, subId: subId ?? null };
      if (!r || r.records.length === 0) {
        const other = Number(r?.other ?? 0);
        // A subcontractor is not paid for a day without work. Only a company cost that someone entered counts.
        if (other === 0 && (subId ? !money?.cost : !money)) continue;
        const leave = away.get(d.day);
        rows.push({
          ...base, key: `${w.id} ${d.day}`, site: NOWHERE, package: NOWHERE, role: NO_ROLE, client: NO_CLIENT, sheet: NO_SHEET, sheetId: null, logs: [], parts: [],
          off: other !== 0 ? "Other hours" : d.mark ? d.mark : leave ? `${leave.kind}${leave.paid ? "" : ", unpaid"}` : d.kind === "Public holiday" ? "Public holiday" : "No work",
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
      ...charge(c), ...billed(c.line.sheet_id), subId: null, company: NO_COMPANY_NAME, claimed: c.amount, sub: 0,
      site: sites.size === 1 ? [...sites][0] : sites.size ? "Several sites" : NOWHERE, package: at.length === 1 ? at[0].code : at.length ? SEVERAL : NOWHERE,
    });
  }
  for (const c of fixedCharges(input.subLines, month, until)) {
    const company = input.subs.find((s) => s.id === c.line.sheet_id)?.name;
    if (company) rows.push({ ...charge(c), company, subId: c.line.sheet_id, sheetId: null, client: NO_CLIENT, sheet: NO_SHEET, site: NOWHERE, package: NOWHERE, claimed: 0, sub: c.amount });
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
