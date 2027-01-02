import { type Group, type Problem, PROBLEMS, type ReportRow, type Total, totalOf, totalsBy } from "@/lib/claims";
import type { MonthState } from "@/lib/database.types";
import { shortBy, statusOf } from "@/lib/month-states";

// The dashboard of the money of a month, added up on the server: the rows behind it are many.

export const MONEY_GROUPS = ["client", "package", "company", "worker"] as const satisfies Group[];
export type MoneyGroup = (typeof MONEY_GROUPS)[number];
export type MoneyMonth = {
  total: Total;
  by: Record<MoneyGroup, Total[]>;
  /** Without charges for the whole month, which would all fall on one day. */
  days: { day: string; claimed: number; cost: number }[];
  /** Rows that are not in the money, by what is missing. */
  missing: { problem: Problem; rows: number }[];
};

export function moneyMonth(rows: ReportRow[], month: string[], until: string): MoneyMonth {
  const byDay = Map.groupBy(rows.filter((r) => r.off !== "Monthly charge"), (r) => r.day);
  return {
    total: totalOf(rows),
    by: Object.fromEntries(MONEY_GROUPS.map((g) => [g, totalsBy(rows, g)])) as MoneyMonth["by"],
    days: month.filter((d) => d <= until).map((day) => { const t = totalOf(byDay.get(day) ?? []); return { day, claimed: t.claimed, cost: Math.round((t.pay + t.sub + t.cost) * 100) / 100 }; }),
    missing: (Object.keys(PROBLEMS) as Problem[]).map((problem) => ({ problem, rows: rows.filter((r) => r.problems.includes(problem)).length })).filter((m) => m.rows > 0),
  };
}

/** The same days of the month before: all of it once this month is over. */
export function sameDaysBefore(until: string, month: string[], before: string[]): string {
  return until === month[month.length - 1] ? before[before.length - 1] : before[Math.min(Number(until.slice(8)), before.length) - 1];
}

/** "12.5%" of what is claimed. Empty without a claim. */
export const marginShare = (t: Pick<Total, "claimed" | "difference">) => (t.claimed > 0 ? `${(Math.round((t.difference / t.claimed) * 1000) / 10).toLocaleString("en-SG", { minimumFractionDigits: 1 })}%` : "");

export type StatusLine = { name: string; status: ReturnType<typeof statusOf>; amount: number; certified: number | null };
/** Where each claim, the pay and each subcontractor of a month is. Drafts without money are left out. */
export type MonthSteps = { claims: StatusLine[]; pay: StatusLine; subs: StatusLine[] };
export function monthSteps(states: MonthState[], now: MoneyMonth, sheets: { id: string; name: string }[], subs: { id: string; name: string }[], rows: ReportRow[]): MonthSteps {
  const lines = (list: { id: string; name: string }[], key: "sheet_id" | "company_id", live: ReadonlyMap<string, number>) =>
    list.flatMap(({ id, name }): StatusLine[] => {
      const s = states.find((x) => x[key] === id);
      const amount = s ? Number(s.amount) : (live.get(name) ?? 0);
      return s || amount > 0 ? [{ name, status: statusOf(s), amount, certified: s?.certified == null ? null : Number(s.certified) }] : [];
    });
  return {
    claims: lines(sheets, "sheet_id", new Map(totalsBy(rows, "sheet").map((t) => [t.name, t.claimed]))),
    pay: { name: "Own workers' pay", status: statusOf(states.find((s) => s.kind === "pay")), amount: now.total.pay, certified: null },
    subs: lines(subs, "company_id", new Map(now.by.company.map((t) => [t.name, t.sub]))),
  };
}
/** "2 Draft, 1 Submitted" */
export const stepCounts = (list: StatusLine[]) => ["Draft", "Submitted", "Certified", "Approved", "Paid"].flatMap((s) => { const n = list.filter((l) => l.status === s).length; return n ? [`${n} ${s}`] : []; }).join(", ");
/** How much less the clients certified than was claimed from them. */
export const shortfall = (claims: StatusLine[]) => Math.round(claims.reduce((n, c) => n + shortBy(c), 0) * 100) / 100;
