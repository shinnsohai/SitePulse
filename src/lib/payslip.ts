import { formatDate, monthName } from "@/lib/dates";
import type { LeaveBalance } from "@/lib/leave-balance";
import { monthDays } from "@/lib/month-grid";
import type { MonthRow } from "@/lib/monthly-pay";
import { money, type PayRow } from "@/lib/pay";
import { makePdf, type Row } from "@/lib/pdf-page";
import { maskFin } from "@/lib/worker-details";

// What a worker sees of an approved pay, on the phone and as a PDF.

/** Kept as it was when it was shown. Never with what the worker costs the company. */
export type Payslip = {
  /** The worker. */
  id: string;
  /** YYYY-MM */
  month: string;
  /** Holds the work permit, by the name for payslips. */
  employer: string;
  /** Another company that pays. */
  paidBy: string | null;
  /** The employer as it is called in the app, which has its logo. */
  company: string | null;
  name: string; code: string; fin: string | null; trade: string | null;
  /** "Hourly workers, $12.00 an hour" */
  pay: string;
  from: string; to: string;
  hours: MonthRow["hours"];
  days: MonthRow["days"] & { absent: number };
  earnings: PayRow[]; additions: PayRow[]; deductions: PayRow[];
  gross: number; taken: number; net: number;
  /** At the end of the month. Null while it is not known when the worker started. */
  leave: { annual: number; sick: number; hospital: number } | null;
};
export type PayslipFacts = {
  month: string;
  companies: { name: string; legal_name: string | null }[];
  /** Of the workers who are not deleted. */
  fins: ReadonlyMap<string, string | null>;
  leave: ReadonlyMap<string, LeaveBalance>;
  /** With an approved timecard for the month. */
  approved: ReadonlySet<string>;
};
/** A payslip, and what keeps it from being shown. */
export type Slip = { slip: Payslip; holds: string[] };

const line = ({ name, sum, amount }: PayRow): PayRow => ({ name, sum, amount });
export function payslipOf(r: MonthRow, f: PayslipFacts): Slip {
  const days = monthDays(f.month);
  const nameOf = (company: string) => f.companies.find((c) => c.name === company)?.legal_name ?? company;
  // Citizens and permanent residents have no work permit company.
  const company = r.named_employer ?? r.payout_company;
  const left = f.leave.get(r.id);
  const fin = f.fins.get(r.id);
  const whole = (n: number) => Math.max(0, n);
  return {
    slip: {
      id: r.id, month: f.month, employer: company ? nameOf(company) : "", paidBy: r.payout_company && r.payout_company !== company ? nameOf(r.payout_company) : null, company,
      name: r.name, code: r.code, fin: fin ? maskFin(fin) : null, trade: r.trade, pay: r.pay,
      from: r.joined && r.joined > days[0] ? r.joined : days[0], to: r.lastDay && r.lastDay < days.at(-1)! ? r.lastDay : days.at(-1)!,
      hours: r.hours, days: { ...r.days, absent: r.absent.length },
      earnings: r.earnings.map(line), additions: r.additions.map(line), deductions: r.deductions.map(line), gross: r.gross, taken: r.taken, net: r.net,
      leave: left ? { annual: left.annual.from ? 0 : whole(left.annual.left), sick: whole(left.sick.left), hospital: whole(left.hospital.left) } : null,
    },
    holds: [
      ...(!f.fins.has(r.id) ? ["The worker is deleted"] : []),
      ...(!r.pay ? ["No pay set"] : []),
      ...(r.unsettled > 0 ? ["Hours not settled"] : []),
      ...(r.days.worked > 0 && !f.approved.has(r.id) ? ["Timecard not approved"] : []),
      ...(!company ? ["No company"] : []),
      ...(r.cpf && !r.adjustments.some((a) => a.kind === "CPF") ? ["CPF not entered"] : []),
      ...(r.net < -0.004 ? ["More is taken off than earned"] : []),
      ...(r.pay && r.gross === 0 && r.taken === 0 ? ["Nothing to pay"] : []),
    ],
  };
}

const num = (n: number) => n.toLocaleString("en-SG", { maximumFractionDigits: 2 });
/** The days and hours, as far as there are any. In English, as on the PDF. What is overtime depends on the pay rules, so that is in the lines of the pay. */
export function timeRows({ hours: h, days: d }: Payslip): [string, string][] {
  const rows: [string, number][] = [
    ["Days worked", d.worked], ["Hours worked", h.nt + h.ot + h.bonus], ["Other hours", h.other], ["Worked on rest days", d.sundays], ["Worked on public holidays", d.holidays],
    ["Annual leave", d.annual], ["MC", d.sick], ["Other paid leave", d.otherLeave], ["Unpaid leave", d.unpaidLeave], ["Course", d.course], ["Downtime", d.downtime], ["Absent", d.absent],
  ];
  return rows.filter(([, n], i) => i < 2 || n !== 0).map(([name, n]) => [name, num(n)]);
}

export type PayslipFile = {
  slip: Payslip;
  /** PNG of the employer. */
  logo?: Uint8Array;
  /** The day that it was paid, once it is. */
  paidOn: string | null;
  /** Not shown to the worker. */
  draft?: boolean;
};
/** One page or more for each worker. */
export async function payslipsPdf(list: PayslipFile[]): Promise<Uint8Array> {
  const pdf = await makePdf(list.length === 1 ? `Payslip, ${monthName(list[0].slip.month)}, ${list[0].slip.name}` : `Payslips, ${monthName(list[0].slip.month)}`);
  for (const { slip: s, logo, paidOn, draft } of list) {
    pdf.part(`Payslip, ${monthName(s.month)}, ${s.name} (${s.code})`);
    if (logo) await pdf.logo(logo);
    pdf.text(`Payslip, ${monthName(s.month)}`, 20, { strong: true, gap: 7, width: 380 });
    pdf.text(s.employer || "No company", 11, { strong: true, gap: 4, width: 380 });
    if (s.paidBy) pdf.text(`Paid by ${s.paidBy}`, 9, { quiet: true, width: 380 });
    if (draft) pdf.text("Draft. Not shown to the worker, and it can still change.", 9, { strong: true, width: 380 });
    pdf.gap(16);
    const facts: Row[] = [["Name", s.name], ["Worker ID", s.code], ["FIN", s.fin], ["Trade", s.trade], ["Pay", s.pay || "No pay set"], ["For", `${formatDate(s.from)} to ${formatDate(s.to)}`], ["Paid on", paidOn ? formatDate(paidOn) : "Not recorded yet"]];
    pdf.table(null, facts.filter(([, v]) => v), { names: 2, wrapped: true, share: [0.25, 0.75] });
    const part = (title: string, rows: PayRow[], total: [string, number]) => {
      pdf.gap(8);
      pdf.room(70);
      pdf.text(title, 11, { strong: true, gap: 7 });
      pdf.table(["", "How it is worked out", "Amount"], rows.map((r) => [r.name, r.sum, money(r.amount)]), { names: 2, wrapped: true, share: [0.45, 0.55], last: [total[0], null, money(total[1])] });
    };
    part("Pay", [...s.earnings, ...s.additions], ["Total before deductions", s.gross]);
    if (s.deductions.length > 0) part("Deductions", s.deductions, ["Total deductions", -s.taken]);
    pdf.gap(8);
    pdf.text(`Net pay: ${money(s.net)}`, 15, { strong: true, gap: 10 });
    pdf.gap(8);
    pdf.room(70);
    pdf.text("Time", 11, { strong: true, gap: 7 });
    pdf.table(null, timeRows(s));
    if (s.leave) pdf.text(`Paid leave left at the end of ${monthName(s.month)}: ${num(s.leave.annual)} days of annual leave, ${num(s.leave.sick)} days of MC, ${num(s.leave.hospital)} days of hospital leave.`, 8.5, { quiet: true, gap: 4 });
  }
  return pdf.save();
}
