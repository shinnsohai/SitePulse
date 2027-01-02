import { type ReportRow, hoursOf, PROBLEMS, totalOf, totalsBy } from "@/lib/claims";
import { formatDay, monthName } from "@/lib/dates";
import { money } from "@/lib/pay";
import type { Payslip } from "@/lib/payslip";
import { makePdf, type Row } from "@/lib/pdf-page";

// The payslip for the boss: where a worker was each day, in which role and for which client they were claimed, at which
// price, and what the day cost. Never for the worker.

const num = (n: number) => n.toLocaleString("en-SG", { maximumFractionDigits: 2 });
const orOpen = (n: number | null) => (n === null ? "-" : money(n));

/** "1 × $144.00 + 2 h × $18.00", or "$2,600.00 ÷ 26" for a day of a price by the month. Empty when there is no price. */
export const priceWords = (r: Pick<ReportRow, "parts">) =>
  r.parts.map((p) => {
    if (p.kind === "ot") return `${num(p.qty)} h × ${money(p.price)}`;
    const share = 1 / p.qty;
    return p.qty < 0.1 && Math.abs(share - Math.round(share)) < 0.01 ? `${money(p.price)} ÷ ${Math.round(share)}` : `${num(p.qty)} × ${money(p.price)}`;
  }).join(" + ");

export function daySheet(rows: ReportRow[]): { days: Row[]; total: Row; packages: Row[]; missing: string[] } {
  const list = rows.toSorted((a, b) => a.day.localeCompare(b.day));
  const t = totalOf(list);
  const amounts = (x: { claimed: number | null; pay: number | null; sub: number | null; cost: number; difference: number | null }): Row => [orOpen(x.claimed), x.pay === null || x.sub === null ? "-" : money(x.pay + x.sub), money(x.cost), orOpen(x.difference)];
  return {
    days: list.map((r) => [
      formatDay(r.day), ...(r.off === null ? [r.site, r.package, r.role, r.client, r.sheet] : [r.off, null, null, null, null]), num(hoursOf(r.hours)), priceWords(r),
      ...amounts({ ...r, difference: r.problems.length > 0 || r.claimed === null || r.pay === null || r.sub === null ? null : r.claimed - r.pay - r.sub - r.cost }),
    ]),
    total: ["Total", null, null, null, null, null, num(t.hours), null, ...amounts(t)],
    // Only places of work. Leave and public holidays are in the days above.
    packages: totalsBy(list.filter((r) => r.off === null), "package").map((p) => [p.name, num(p.days), num(p.hours), ...amounts(p)]),
    missing: [...Map.groupBy(list.flatMap((r) => r.problems), (p) => p)].map(([p, of]) => `${PROBLEMS[p]}: ${of.length} ${of.length === 1 ? "row" : "rows"}`),
  };
}

/** One part for each worker. */
export async function daySheetsPdf(month: string, people: { slip: Payslip; rows: ReportRow[] }[]): Promise<Uint8Array> {
  const pdf = await makePdf(`Day by day, ${monthName(month)}`, { landscape: true });
  for (const { slip: s, rows } of people) {
    const { days, total, packages, missing } = daySheet(rows);
    pdf.part(`Internal, ${monthName(month)}, ${s.name} (${s.code})`);
    pdf.text(`${s.name} (${s.code}), ${monthName(month)}`, 18, { strong: true, gap: 6 });
    pdf.text("Internal. Not for the worker. Before GST.", 9, { strong: true });
    pdf.text([s.employer, s.paidBy && `paid by ${s.paidBy}`, s.trade, s.pay || "No pay set"].filter(Boolean).join(", "), 9, { quiet: true });
    pdf.text(`Payslip: ${money(s.gross)} before deductions, ${money(s.net)} net pay.`, 9, { quiet: true, gap: 8 });
    if (days.length === 0) { pdf.text("Nothing was worked, claimed or paid in this month.", 10); continue; }
    if (missing.length > 0) pdf.text(`Missing: ${missing.join("; ")}. These rows are not in the total.`, 9, { strong: true, gap: 6 });
    pdf.table(["Day", "Site", "Package", "Role", "Client", "Claim sheet", "Hours", "Claim price", "Claimed", "Pay", "Company cost", "Margin"], days, { names: 6, last: total });
    if (packages.length > 1) {
      pdf.gap(8);
      pdf.room(70);
      pdf.text("By package", 11, { strong: true, gap: 7 });
      pdf.table(["Package", "Days", "Hours", "Claimed", "Pay", "Company cost", "Margin"], packages);
    }
  }
  return pdf.save();
}
