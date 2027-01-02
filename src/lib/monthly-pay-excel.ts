import { type MonthRow, monthSum, monthWords } from "@/lib/monthly-pay";
import { excelDate, type Sheets } from "@/lib/pay-excel";
import { sumOf } from "@/lib/pay";

/** The month as a file: one row for each worker, and every line behind the amounts. */
export function monthlyPaySheets(rows: MonthRow[], month: string, until: string): Sheets {
  const total = monthSum(rows);
  return [
    {
      sheet: "Monthly pay",
      title: [[`Pay of ${monthWords(month, until)}`], []],
      data: [
        ["Worker ID", "Name", "Trade", "Payout company", "Pay", "Cost group", "Started work on", "Last day of work", "Days worked", "Of these Sundays or rest days", "Of these public holidays", "Normal hours", "OT hours", "Bonus hours", "Other hours",
          "Annual leave", "MC", "Other paid leave", "Unpaid leave", "Absent", "Course", "Downtime", "Earned", "Additions", "Total before deductions", "Deductions", "To pay", "Company cost", "Total cost", "To check"],
        ...rows.map((r) => [
          r.code, r.name, r.trade, r.payout_company, r.pay || "No pay set", r.group, r.joined && excelDate(r.joined), r.lastDay && excelDate(r.lastDay), r.days.worked, r.days.sundays, r.days.holidays, r.hours.nt, r.hours.ot, r.hours.bonus, r.hours.other,
          r.days.annual, r.days.sick, r.days.otherLeave, r.days.unpaidLeave, r.absent.length, r.days.course, r.days.downtime, sumOf(r.earnings), sumOf(r.additions), r.gross, r.taken, r.net, r.cost, r.total,
          [r.unsettled > 0 && `${r.unsettled} worked days without settled hours`, ...r.warnings].filter(Boolean).join(" "),
        ]),
        ["", "Total", ...Array<null>(20).fill(null), sumOf(rows.flatMap((r) => r.earnings)), sumOf(rows.flatMap((r) => r.additions)), total.gross, total.taken, total.net, total.cost, total.total],
      ],
    },
    {
      sheet: "Line by line",
      data: [
        ["Worker ID", "Name", "Part", "Line", "How", "Amount"],
        ...rows.flatMap((r) => ([["Earned", r.earnings], ["Addition", r.additions], ["Deduction", r.deductions], ["Company cost", r.costs]] as const).flatMap(([part, list]) => list.map((l) => [r.code, r.name, part, l.name, l.sum, l.amount]))),
      ],
    },
  ];
}
