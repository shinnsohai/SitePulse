import { type Total, PROBLEMS } from "@/lib/claims";
import { formatDate, monthName } from "@/lib/dates";
import { marginShare, type MoneyMonth, type MonthSteps, shortfall, stepCounts } from "@/lib/money";
import { money } from "@/lib/pay";
import { makePdf, type Row } from "@/lib/pdf-page";

// The short report for the boss: one or two pages with the totals. The office file has the details.

export type BossInput = {
  month: string;
  until: string;
  now: MoneyMonth;
  before: { until: string; total: Total } | null;
  steps: MonthSteps;
  /** What else is missing, such as a package without a claim sheet. */
  missing: string[];
  today: string;
};
/** More packages than this go to the Excel file. */
const MOST = 25;

/** What is in the report, apart from how it is drawn. */
export function bossTables({ now, before, steps }: Pick<BossInput, "now" | "before" | "steps">): { title: string; head: string[]; rows: Row[]; last?: Row; note?: string }[] {
  const t = now.total;
  const line = (name: string, key: "claimed" | "pay" | "sub" | "cost" | "difference"): Row => [name, money(t[key]), ...(before ? [money(before.total[key]), `${t[key] - before.total[key] > 0.004 ? "+" : ""}${money(t[key] - before.total[key])}`] : [])];
  const totals = (title: string, head: string, list: Total[]) => ({
    title, head: [head, "Claimed", "Own pay", "Subcontractors", "Company cost", "Margin", "%"],
    rows: list.slice(0, MOST).map((x): Row => [x.name, money(x.claimed), money(x.pay), money(x.sub), money(x.cost), money(x.difference), marginShare(x)]),
    note: list.length > MOST ? `The ${MOST} with the lowest margin. The other ${list.length - MOST} are in the office file.` : undefined,
  });
  const claims = steps.claims;
  const sum = (of: (c: (typeof claims)[number]) => number) => money(claims.reduce((n, c) => n + of(c), 0));
  const short = shortfall(claims);
  return [
    { title: "The month", head: ["", "This month", ...(before ? [`Up to ${formatDate(before.until)}`, "Change"] : [])], rows: [line("Claimed from clients", "claimed"), line("Own workers' pay", "pay"), line("Subcontractors", "sub"), line("Company cost", "cost")], last: line("Margin", "difference") },
    {
      title: "Claims", head: ["Claim sheet", "Status", "Claimed", "Certified", "Less than claimed"],
      rows: claims.map((c) => { const less = c.certified === null ? null : c.amount - c.certified; return [c.name, c.status, money(c.amount), c.certified === null ? null : money(c.certified), less === null || Math.abs(less) < 0.005 ? null : money(less)]; }),
      last: claims.length > 1 ? ["Total", null, sum((c) => c.amount), sum((c) => c.certified ?? 0), short === 0 ? null : money(short)] : undefined,
      note: `Own workers' pay: ${steps.pay.status}.${steps.subs.length > 0 ? ` Subcontractors: ${stepCounts(steps.subs)}.` : ""}`,
    },
    totals("By client", "Client", now.by.client), totals("By package, lowest margin first", "Package", now.by.package), totals("By the company of the workers", "Company", now.by.company),
  ];
}

export async function bossPdf(input: BossInput): Promise<Uint8Array> {
  const title = `Money report, ${monthName(input.month)}`;
  const pdf = await makePdf(title);
  pdf.part(title);
  pdf.text(title, 20, { strong: true, gap: 7 });
  pdf.text(`Site Pulse by Clarity E&C. Up to ${formatDate(input.until)}, before GST. Made on ${formatDate(input.today)}.`, 9, { quiet: true, gap: 12 });
  const t = input.now.total;
  pdf.text(`${t.missing > 0 ? "Margin, not complete" : "Margin"}: ${money(t.difference)}${marginShare(t) && `, ${marginShare(t)} of the claim`}`, 13, { strong: true, gap: 10 });
  const gaps = [...input.now.missing.map((m) => `${PROBLEMS[m.problem]}: ${m.rows} ${m.rows === 1 ? "row" : "rows"}`), ...input.missing];
  if (gaps.length > 0) pdf.text(`Missing: ${gaps.join("; ")}.${t.missing > 0 ? " These rows count in neither the claim nor the cost, so the totals can be lower than the claim sheets and the pay." : ""}`, 9, { gap: 4 });
  for (const s of bossTables(input)) {
    if (s.rows.length === 0 && !s.note) continue;
    pdf.gap(10);
    pdf.room(70);
    pdf.text(s.title, 11, { strong: true, gap: 7 });
    if (s.rows.length > 0) pdf.table(s.head, s.rows, { last: s.last });
    if (s.note) pdf.text(s.note, 8.5, { quiet: true });
  }
  return pdf.save();
}
