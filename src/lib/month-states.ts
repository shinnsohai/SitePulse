import { type LiveRow, type ReportRow } from "@/lib/claims";
import type { MonthState, MonthStatus } from "@/lib/database.types";
import { formatDate, formatDateTime } from "@/lib/dates";
import { money } from "@/lib/pay";

// A month of a claim, of the own workers' pay or of a subcontractor goes from draft to paid. After the draft its figures
// stay as they were, and take the place of the live ones in the money report.

export const DRAFT = "Draft";
export const statusOf = (s: Pick<MonthState, "status"> | undefined): MonthStatus | typeof DRAFT => s?.status ?? DRAFT;
/** What it goes through, in order. */
export const PATHS = { claim: [DRAFT, "Submitted", "Certified", "Paid"], pay: [DRAFT, "Approved", "Paid"], sub: [DRAFT, "Approved", "Paid"] } as const satisfies Record<MonthState["kind"], readonly (MonthStatus | typeof DRAFT)[]>;
/** What counts for a claim: what the client certified, once that is known. */
export const countedAmount = (s: Pick<MonthState, "amount" | "certified">) => Number(s.certified ?? s.amount ?? 0);
/** How much less the client certified than was claimed. Below 0: more. */
export const shortBy = (s: Pick<MonthState, "amount" | "certified">) => (s.certified === null ? 0 : Math.round((Number(s.amount) - Number(s.certified)) * 100) / 100);
/** "Submitted by Sam, 3 Jan 2027, 10:00 am. $2,000.00. Invoice 12" */
export const stepWords = (s: MonthState["steps"][number]) =>
  [`${s.status} by ${s.by}, ${formatDateTime(s.at)}`, s.amount !== undefined && money(Number(s.amount)), s.paid_on && `Paid on ${formatDate(s.paid_on)}`, s.note].filter(Boolean).join(". ");

type Place = Pick<ReportRow, "key" | "day" | "workerId" | "code" | "worker" | "company" | "site" | "package" | "role" | "client" | "sheet">;
/** The part of a row that a claim, the pay or a subcontractor keeps. */
export type KeptRow = Place & Partial<Record<"claimed" | "pay" | "sub" | "cost", number>>;
export type Kept = { state: Pick<MonthState, "kind" | "sheet_id" | "company_id" | "amount" | "certified">; rows: KeptRow[] };

const PARTS = { claim: ["claimed"], pay: ["pay", "cost"], sub: ["sub"] } as const satisfies Record<MonthState["kind"], (keyof KeptRow)[]>;
const belongs = (r: LiveRow, s: Kept["state"]) => (s.kind === "claim" ? r.sheetId === s.sheet_id : s.kind === "sub" ? r.subId === s.company_id : true);

/** What to keep of the report. A day without a price was not claimed. Without pay it stays open what the day costs. */
export function keptRows(rows: LiveRow[], state: Kept["state"]): KeptRow[] {
  return rows.flatMap((r) => {
    const parts = PARTS[state.kind].flatMap((p) => (r[p] ? [[p, r[p]] as const] : []));
    if (!belongs(r, state) || parts.length === 0) return [];
    const { key, day, workerId, code, worker, company, site, package: at, role, client, sheet } = r;
    return [{ key, day, workerId, code, worker, company, site, package: at, role, client, sheet, ...Object.fromEntries(parts) }];
  });
}

/** Puts the kept figures in the place of the live ones. What is not in the live report any more gets a row of its own. */
export function withKept(live: LiveRow[], kept: Kept[]): ReportRow[] {
  const rows = live.map((r) => ({ ...r, problems: [...r.problems] }));
  const gone: ReportRow[] = [];
  for (const { state, rows: list } of kept) {
    const parts = PARTS[state.kind];
    // So that the report adds up to the cent to what was submitted, certified or approved.
    const sum = list.reduce((n, r) => n + (r[parts[0]] ?? 0), 0);
    const times = state.kind === "pay" || sum === 0 ? 1 : countedAmount(state) / sum;
    const left = new Map(list.map((r) => [r.key, r]));
    for (const r of rows) {
      if (!belongs(r, state)) continue;
      const found = left.get(r.key);
      const k = found && found.package === r.package && found.role === r.role ? found : undefined;
      if (k) left.delete(r.key);
      // Pay or a price that was missing and still is would make the margin look complete.
      for (const p of parts) if (k?.[p] !== undefined || p === "claimed" || p === "cost" || r[p] !== null) r[p] = (k?.[p] ?? 0) * times;
      // The hours behind a claim that was cut or has changed would not explain the amount.
      if (state.kind === "claim" && Math.abs(r.parts.reduce((n, x) => n + x.amount, 0) - r.claimed!) > 0.01) r.parts = [];
    }
    for (const { claimed, pay, sub, cost, ...place } of left.values())
      gone.push({
        ...place, key: `${place.key} ${state.kind}`, off: "Changed after it was kept", hours: { nt: 0, ot: 0, bonus: 0, other: 0 }, parts: [], problems: [], logs: [],
        claimed: (claimed ?? 0) * times, pay: pay ?? 0, sub: (sub ?? 0) * times, cost: cost ?? 0,
      });
  }
  const part = { sheet: "claimed", price: "claimed", pay: "pay", sub: "sub" } as const;
  return [
    ...rows.map(({ sheetId, subId, ...r }) => {
      // The screens do not need these, and the rows are many.
      void sheetId;
      void subId;
      return { ...r, problems: r.problems.filter((p) => (p === "hours" ? r.claimed === null || r.pay === null || r.sub === null : r[part[p]] === null)) };
    }),
    ...gone,
  ];
}
