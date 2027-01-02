import type { ClaimMonth, PayAdjustment, PayItem, PayLoan } from "@/lib/database.types";
import { formatDate, monthName } from "@/lib/dates";
import { deductionWarnings, money, payOfMonth, type PayRow, sumOf } from "@/lib/pay";
import { type MonthFacts, workerMonths } from "@/lib/worker-month";

// What each own worker gets for a month and what they cost, line by line. Nothing is stored: it follows the timecards, the
// rules and what was entered for the month.

/** What can be entered for one month. */
export const ADJUSTMENTS = {
  Addition: "Addition to the pay", Advance: "Advance already paid", Penalty: "Penalty", Deduction: "Other deduction",
  CPF: "CPF, worker's share", "Company CPF": "CPF, company's share",
} satisfies Record<PayAdjustment["kind"], string>;
export const needsReason = (kind: PayAdjustment["kind"]) => kind !== "CPF" && kind !== "Company CPF";

const monthNumber = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));
const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export type LoanPart = { loan: PayLoan; before: number; /** Taken off in this month. */ now: number; left: number };
/** What is taken off for a loan in a month, and what is left after it. */
export function loanPart(loan: PayLoan, month: string): LoanPart {
  const [amount, monthly] = [Number(loan.amount), Number(loan.monthly)];
  const since = monthNumber(month) - monthNumber(loan.from_month);
  const until = loan.ended_month ? monthNumber(loan.ended_month) - monthNumber(loan.from_month) : Infinity;
  const taken = (months: number) => cents(Math.min(amount, monthly * Math.max(0, Math.min(months, until))));
  return { loan, before: taken(since), now: cents(taken(since + 1) - taken(since)), left: cents(amount - taken(since + 1)) };
}

/** A company's share of CPF that was typed for the month takes the place of one that is a fixed cost. */
export const withoutCpf = (items: PayItem[], adjustments: Pick<PayAdjustment, "kind">[]) =>
  adjustments.some((a) => a.kind === "Company CPF") ? items.filter((i) => i.kind !== "cost" || !/\bcpf\b/i.test(i.name)) : items;
export const sumKind = (adjustments: Pick<PayAdjustment, "kind" | "amount">[], kind: PayAdjustment["kind"]) => adjustments.filter((a) => a.kind === kind).reduce((sum, a) => sum + Number(a.amount), 0);

export type PersonFacts = { id: string; trade: string | null; named_employer: string | null; payout_company: string | null };
export type MonthRow = {
  id: string; code: string; name: string; trade: string | null; named_employer: string | null; payout_company: string | null;
  /** "Hourly workers, $12.00 an hour". Empty: no pay set. */
  pay: string;
  group: string;
  cpf: boolean;
  joined: string | null; lastDay: string | null;
  hours: { nt: number; ot: number; bonus: number; other: number };
  days: { worked: number; sundays: number; holidays: number; annual: number; sick: number; otherLeave: number; unpaidLeave: number; course: number; downtime: number };
  /** Working days without work, leave or a mark. */
  absent: string[];
  /** Worked days whose hours are not known yet. */
  unsettled: number;
  earnings: PayRow[]; additions: PayRow[]; deductions: PayRow[]; costs: PayRow[];
  /** Earnings and additions; what is taken off; what the worker gets; what the company pays on top; the first and the last together. */
  gross: number; taken: number; net: number; cost: number; total: number;
  adjustments: PayAdjustment[]; loans: LoanPart[];
  warnings: string[];
};
export type MonthlyPayInput = MonthFacts & {
  /** Without the workers of subcontractors. */
  workers: ClaimMonth[];
  people: ReadonlyMap<string, PersonFacts>;
  until: string;
  items: PayItem[];
  groupNames: ReadonlyMap<string, string>;
  /** Of this month. */
  adjustments: PayAdjustment[];
  loans: PayLoan[];
};

export function monthlyPay(input: MonthlyPayInput): MonthRow[] {
  const { month, until } = input;
  const first = month[0];
  const last = month[month.length - 1];
  const monthOf = workerMonths(input);
  const sets = new Map(input.sets.map((s) => [s.id, s]));
  const adjustmentsOf = Map.groupBy(input.adjustments, (a) => a.worker_id);
  const loansOf = Map.groupBy(input.loans, (l) => l.worker_id);

  return input.workers.flatMap((w): MonthRow[] => {
    const { days, contractOn, away, recorded } = monthOf(w);
    const past = days.filter((d) => d.day <= until);
    const adjustments = adjustmentsOf.get(w.id) ?? [];
    const loans = (loansOf.get(w.id) ?? []).map((l) => loanPart(l, first)).filter((l) => l.now > 0 || l.left > 0);
    // Someone who was not in the job at all this month.
    if (past.every((d) => d.outside) && adjustments.length === 0) return [];

    const lastDay = input.lastDays.get(w.id) ?? null;
    const pays = input.pays.filter((p) => p.worker_id === w.id && p.from_date <= until).sort((a, b) => a.from_date.localeCompare(b.from_date));
    // What was in force at some time in the month, in order.
    const mine = pays.filter((p, i) => (pays[i + 1]?.from_date ?? "9999") > first);
    const rules = contractOn(until)?.rules;
    const pay = payOfMonth(contractOn, days, withoutCpf(input.items, adjustments), until);
    const entered = (kind: PayAdjustment["kind"], name: string, sign: 1 | -1): PayRow[] => adjustments.filter((a) => a.kind === kind).map((a) => ({ name, sum: a.reason ?? "", amount: sign * Number(a.amount) }));
    const additions = [...pay.additions, ...entered("Addition", "Addition", 1)];
    const deductions = [
      ...pay.deductions, ...entered("Advance", "Advance", -1),
      ...loans.filter((l) => l.now > 0).map((l) => ({ name: "Loan", sum: `${l.loan.reason}, ${money(l.left)} left after this`, amount: -l.now })),
      ...entered("Penalty", "Penalty", -1), ...entered("Deduction", "Other deduction", -1), ...entered("CPF", "CPF", -1),
    ];
    const costs = [...pay.costs, ...entered("Company CPF", "CPF by the company", 1)];
    const gross = cents(sumOf(pay.earnings) + sumOf(additions));
    const taken = -sumOf(deductions);
    const cost = sumOf(costs);
    const net = cents(gross - taken);
    const atWork = past.filter((d) => d.hours > 0 || d.unsettled);
    const records = past.flatMap((d) => recorded.get(d.day) ?? []);
    const sum = (key: "nt" | "ot" | "bonus" | "other") => cents(records.reduce((n, r) => n + Number(r[key] ?? 0), 0));
    const leave = past.flatMap((d) => (d.away && !d.outside && !d.hours && !d.unsettled ? (away.get(d.day) ?? []) : []));
    const cpf = mine.at(-1)?.cpf ?? false;
    const late = lastDay ? atWork.filter((d) => d.day > lastDay).length : 0;
    const left = loans.reduce((n, l) => n + l.left, 0);
    const person = input.people.get(w.id);
    return [{
      id: w.id, code: w.worker_code, name: w.worker_name, trade: person?.trade ?? null, named_employer: person?.named_employer ?? null, payout_company: person?.payout_company ?? w.company,
      pay: mine.map((p) => { const set = sets.get(p.set_id); return `${set?.name ?? "Unknown rules"}, ${money(Number(p.rate))} ${set?.basis === "month" ? "a month" : "an hour"}${p.from_date > first ? ` from ${formatDate(p.from_date)}` : ""}`; }).join("; "),
      group: input.groupNames.get(mine.at(-1)?.group_id ?? "") ?? "", cpf, joined: input.joined.get(w.id) ?? null, lastDay,
      hours: { nt: sum("nt"), ot: sum("ot"), bonus: sum("bonus"), other: sum("other") },
      days: {
        worked: atWork.length, sundays: atWork.filter((d) => d.kind === "Rest day").length, holidays: atWork.filter((d) => d.kind === "Public holiday").length,
        annual: leave.filter((l) => l.paid && l.kind === "Annual leave").length, sick: leave.filter((l) => l.paid && l.kind === "MC").length,
        otherLeave: leave.filter((l) => l.paid && l.kind !== "Annual leave" && l.kind !== "MC").length, unpaidLeave: leave.filter((l) => !l.paid).length,
        course: past.filter((d) => d.mark === "Course").length, downtime: past.filter((d) => d.mark === "Downtime").length,
      },
      absent: past.filter((d) => d.kind === "Normal day" && !d.outside && !d.mark && !d.hours && !d.unsettled && !d.other && !away.has(d.day)).map((d) => d.day),
      unsettled: past.filter((d) => d.unsettled).length,
      earnings: pay.earnings, additions, deductions, costs, gross, taken, net, cost, total: cents(gross + cost), adjustments, loans,
      warnings: [
        ...deductionWarnings(deductions, gross), ...(net < -0.004 ? ["More is taken off than the worker earned."] : []),
        ...(until === last && cpf && !adjustments.some((a) => a.kind === "CPF") ? ["CPF applies, but no CPF is entered for this month."] : []),
        ...(late > 0 ? [`${late} ${late === 1 ? "day was" : "days were"} worked after the last day of work.`] : []),
        ...(lastDay && lastDay <= last && left > 0.004 ? [`${money(left)} of a loan is not paid back, and the worker leaves.`] : []),
        ...(until < last && rules?.basis === "hour" && mine.some((p) => p.min_hours ?? rules.settings.min_hours) ? ["The minimum hours are added when the month is over."] : []),
      ],
    }];
  }).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }) || a.code.localeCompare(b.code));
}

export type MonthSum = { workers: number; gross: number; taken: number; net: number; cost: number; total: number; /** Without pay, or with hours that are not settled. */ open: number };
export const monthSum = (rows: MonthRow[]): MonthSum => {
  const of = (key: "gross" | "taken" | "net" | "cost" | "total") => cents(rows.reduce((sum, r) => sum + r[key], 0));
  return { workers: rows.length, gross: of("gross"), taken: of("taken"), net: of("net"), cost: of("cost"), total: of("total"), open: rows.filter((r) => !r.pay || r.unsettled > 0).length };
};
/** For the title of a file or a page. */
export const monthWords = (month: string, until: string) => `${monthName(month)}, up to ${formatDate(until)}`;
