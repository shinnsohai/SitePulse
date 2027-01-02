import { type ReportRow, hoursOf, totalOf } from "@/lib/claims";
import type { MonthState, PayAdjustment } from "@/lib/database.types";
import { formatDate, monthName } from "@/lib/dates";
import { monthDays } from "@/lib/month-grid";
import { statusOf, stepWords } from "@/lib/month-states";
import { type MonthRow, sumKind } from "@/lib/monthly-pay";
import { type Cell, excelDate, type Sheets } from "@/lib/pay-excel";
import { sumOf } from "@/lib/pay";

// The Excel file for the office: one row for each worker, with the hours, the claim, the pay and the cost next to each
// other. It goes from left to right like the sheet that the office keeps by hand.

export type OfficePerson = { id: string; worker_code: string; full_name: string; trade: string | null; fin: string | null; named_employer: string | null; payout_company: string | null };
export type OfficeInput = {
  month: string;
  until: string;
  /** The money report, with the kept figures. */
  rows: ReportRow[];
  /** Of own workers. */
  pay: MonthRow[];
  people: OfficePerson[];
  states: MonthState[];
  holidays: ReadonlySet<string>;
  /** Claim sheets and subcontractors by their ID. */
  names: ReadonlyMap<string, string>;
};

const cents = (n: number) => Math.round(n * 100) / 100;
const list = (values: string[]) => [...new Set(values)].sort((a, b) => a.localeCompare(b, "en", { numeric: true })).join(", ");
const KINDS = { claim: "Claim", pay: "Own workers' pay", sub: "Subcontractor" } satisfies Record<MonthState["kind"], string>;

type Column<T> = [name: string, value: (x: T) => Cell, /** Added up in the last row, or the total of the page, which rounds only once. */ sum?: true | number];
function tableOf<T>(columns: Column<T>[], rows: T[]): Cell[][] {
  const cells = rows.map((r) => columns.map(([, value]) => value(r)));
  return [columns.map(([name]) => name), ...cells, columns.map(([, , sum], i) => (typeof sum === "number" ? sum : sum ? cents(cells.reduce((n, row) => n + Number(row[i] ?? 0), 0)) : i === 1 ? "Total" : null))];
}

/** How many hours were claimed, or nothing when the amount was cut or kept from before a change. */
function claimedHours(rows: ReportRow[], kind: "normal" | "ot"): number | null {
  if (rows.some((r) => r.claimed && r.parts.length === 0)) return null;
  return cents(rows.flatMap((r) => r.parts).filter((p) => p.kind === kind).reduce((n, p) => n + p.hours, 0));
}

export function officeSheets({ month, until, rows, pay, people, states, holidays, names }: OfficeInput): Sheets {
  const rowsOf = Map.groupBy(rows.filter((r) => r.workerId), (r) => r.workerId);
  const payOf = new Map(pay.map((p) => [p.id, p]));
  const personOf = new Map(people.map((p) => [p.id, p]));
  const workers = [...new Set([...payOf.keys(), ...rowsOf.keys()])].map((id) => {
    const mine = rowsOf.get(id) ?? [];
    const p = payOf.get(id);
    const person = personOf.get(id);
    const work = mine.filter((r) => r.off === null);
    const days = [...new Set(work.map((r) => r.day))];
    const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
    const on = (test: (d: string) => boolean) => days.filter((d) => !holidays.has(d) && test(d)).length;
    const hours = (key: keyof ReportRow["hours"]) => cents(mine.reduce((n, r) => n + r.hours[key], 0));
    const entered = (kind: PayAdjustment["kind"]) => (p ? cents(sumKind(p.adjustments, kind)) : null);
    const loans = p ? cents(p.loans.reduce((n, l) => n + l.now, 0) + sumKind(p.adjustments, "Advance")) : null;
    return {
      id, p, work, total: totalOf(mine), loans, entered, hours, name: person?.full_name ?? p?.name ?? mine[0].worker, code: person?.worker_code ?? p?.code ?? mine[0].code,
      company: person?.payout_company ?? person?.named_employer ?? p?.payout_company ?? mine[0]?.company ?? null, permit: person?.named_employer ?? p?.named_employer ?? null, trade: person?.trade ?? p?.trade ?? null, fin: person?.fin ?? null,
      weekdays: on((d) => weekday(d) > 0 && weekday(d) < 6), saturdays: on((d) => weekday(d) === 6), sundays: on((d) => weekday(d) === 0), holidays: days.filter((d) => holidays.has(d)).length, claims: mine.filter((r) => r.claimed),
    };
  }).sort((a, b) => (a.company ?? "").localeCompare(b.company ?? "", "en", { numeric: true }) || a.name.localeCompare(b.name, "en", { numeric: true }));
  const place = new Map(workers.map((w, i) => [w.id, i + 1]));

  // A charge without a worker has a row too, so that the file adds up to the page.
  const charges = rows.filter((r) => !r.workerId).map((r) => ({ name: r.worker, total: totalOf([r]), company: r.sub ? r.company : null, client: r.client }));
  type Line = { w?: (typeof workers)[number]; c?: (typeof charges)[number] };
  const own = (value: (p: MonthRow) => Cell): ((l: Line) => Cell) => (l) => (l.w?.p ? value(l.w.p) : null);
  const of = (value: (w: (typeof workers)[number]) => Cell): ((l: Line) => Cell) => (l) => (l.w ? value(l.w) : null);
  const page = totalOf(rows);
  const total = (key: "claimed" | "sub" | "cost" | "difference") => (l: Line) => (l.w?.total ?? l.c!.total)[key];
  const columns: Column<Line>[] = [
    ["S/No", of((w) => place.get(w.id)!)],
    ["Name", (l) => l.w?.name ?? l.c!.name],
    ["Work Permit company", of((w) => w.permit)],
    ["Payout company", (l) => l.w?.company ?? l.c?.company ?? null],
    ["Packages", of((w) => list(w.work.map((r) => r.package)))],
    ["Trade", of((w) => w.trade)],
    ["FIN", of((w) => w.fin)],
    ["Worker ID", of((w) => w.code)],
    ["Started work on", own((p) => p.joined && excelDate(p.joined))],
    ["Last day of work", own((p) => p.lastDay && excelDate(p.lastDay))],
    ["Normal hours", of((w) => w.hours("nt")), true],
    ["OT hours", of((w) => w.hours("ot")), true],
    ["Bonus hours", of((w) => w.hours("bonus")), true],
    ["Other hours", of((w) => w.hours("other")), true],
    ["Total hours", of((w) => w.total.hours), true],
    ["Normal hours claimed", of((w) => claimedHours(w.claims, "normal"))],
    ["Overtime hours claimed", of((w) => claimedHours(w.claims, "ot"))],
    ["Claimed", total("claimed"), page.claimed],
    ["Client", (l) => l.c?.client ?? list(l.w!.work.map((r) => r.client))],
    ["Role claimed", of((w) => list(w.work.map((r) => r.role)))],
    ["Pay rate", own((p) => p.pay || "No pay set")],
    ["Earned", own((p) => sumOf(p.earnings)), true],
    ["Allowances", own((p) => cents(sumOf(p.additions) - sumKind(p.adjustments, "Addition"))), true],
    ["Other additions", of((w) => w.entered("Addition")), true],
    ["Total before deductions", own((p) => p.gross), true],
    ["Advances and loans", of((w) => w.loans), true],
    ["Penalties", of((w) => w.entered("Penalty")), true],
    ["CPF, worker's share", of((w) => w.entered("CPF")), true],
    ["Other deductions", of((w) => (w.p ? cents(w.p.taken - w.loans! - w.entered("Penalty")! - w.entered("CPF")!) : null)), true],
    ["To pay", own((p) => p.net), true],
    ["Subcontractor gets", total("sub"), page.sub],
    ["Cost group", own((p) => p.group)],
    ["Company cost", (l) => l.w?.p?.cost ?? (l.w ? l.w.total.cost : 0), true],
    ["Total cost", (l) => (l.w?.p ? l.w.p.total : cents((l.w?.total ?? l.c!.total).sub + (l.w?.total.cost ?? 0))), true],
    ["Margin", total("difference"), page.difference],
    ["Days worked", of((w) => w.total.days), true],
    ["Monday to Friday", of((w) => w.weekdays), true],
    ["Saturdays", of((w) => w.saturdays), true],
    ["Sundays", of((w) => w.sundays), true],
    ["Public holidays", of((w) => w.holidays), true],
    ["Annual leave", own((p) => p.days.annual), true],
    ["MC", own((p) => p.days.sick), true],
    ["Other paid leave", own((p) => p.days.otherLeave), true],
    ["Absent", own((p) => p.absent.length), true],
    ["Unpaid leave", own((p) => p.days.unpaidLeave), true],
    ["Course", own((p) => p.days.course), true],
    ["Downtime", own((p) => p.days.downtime), true],
    ["To check", of((w) => [w.total.missing > 0 && `${w.total.missing} ${w.total.missing === 1 ? "row misses" : "rows miss"} something and ${w.total.missing === 1 ? "is" : "are"} not in the claim and the margin.`, ...(w.p?.warnings ?? [])].filter(Boolean).join(" "))],
  ];

  const days = monthDays(month).filter((d) => d <= until);
  const splits = [...Map.groupBy(rows, (r) => JSON.stringify([r.workerId, r.workerId ? "" : r.worker, r.package, r.client, r.sheet, r.role])).values()]
    .map((g) => ({ r: g[0], t: totalOf(g) })).filter(({ t }) => t.claimed || t.pay || t.sub || t.cost || t.hours || t.missing).sort((a, b) => (place.get(a.r.workerId) ?? place.size + 1) - (place.get(b.r.workerId) ?? place.size + 1));
  const state = (s: MonthState): Cell[] => [KINDS[s.kind], names.get(s.sheet_id ?? s.company_id ?? "") ?? null, statusOf(s), s.amount === null ? null : Number(s.amount), s.certified === null ? null : Number(s.certified), s.paid_on && excelDate(s.paid_on), s.steps.map(stepWords).join("; ")];
  return [
    { sheet: "Workers", title: [[`${monthName(month)}, up to ${formatDate(until)}. Before GST.`], []], data: tableOf(columns, [...workers.map((w): Line => ({ w })), ...charges.map((c): Line => ({ c }))]) },
    {
      sheet: "By package",
      data: tableOf<(typeof splits)[number]>([
        ["Worker ID", ({ r }) => r.code], ["Name", ({ r }) => r.worker], ["Package", ({ r }) => r.package], ["Site", ({ r }) => r.site], ["Client", ({ r }) => r.client], ["Claim sheet", ({ r }) => r.sheet], ["Role", ({ r }) => r.role],
        ["Days worked", ({ t }) => t.days], ["Hours", ({ t }) => t.hours, true], ["Claimed", ({ t }) => t.claimed, page.claimed], ["Workers' pay", ({ t }) => t.pay, page.pay], ["Subcontractor gets", ({ t }) => t.sub, page.sub], ["Company cost", ({ t }) => t.cost, page.cost], ["Margin", ({ t }) => t.difference, page.difference],
        ["Rows left out of the money", ({ t }) => t.missing || null],
      ], splits),
    },
    {
      sheet: "Hours by day",
      data: tableOf<(typeof workers)[number]>([
        ["Worker ID", (w) => w.code], ["Name", (w) => w.name],
        ...days.map((d): Column<(typeof workers)[number]> => [String(Number(d.slice(8))), (w) => cents((rowsOf.get(w.id) ?? []).filter((r) => r.day === d).reduce((n, r) => n + hoursOf(r.hours), 0)) || null, true]),
        ["Total", (w) => w.total.hours, true],
      ], workers),
    },
    { sheet: "Status", data: [["For", "Name", "Status", "Amount", "Certified", "Paid on", "Steps"], ...states.map(state), ...(states.length === 0 ? [["Nothing is submitted or approved yet. All figures can still change."]] : [])] },
  ];
}
