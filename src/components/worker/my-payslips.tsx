"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { useTranslator } from "@/lib/i18n/client";
import { money, type PayRow } from "@/lib/pay";
import { timeRows } from "@/lib/payslip";
import type { MyPayslip } from "@/lib/payslip-data";

/** The signed-in worker's own payslips, latest first. */
export function MyPayslips({ payslips }: { payslips: MyPayslip[] }) {
  const { t, say, date, month } = useTranslator();
  const [id, setId] = useState(payslips[0]?.id);
  const found = payslips.find((p) => p.id === id) ?? payslips[0];
  const monthOf = (p: MyPayslip) => month(`${p.slip.month}-01`);
  const days = (n: number) => (n === 1 ? t("1 day") : t("{days} days", { days: n }));
  return (
    <div className="space-y-5">
      <h1 className="font-heading text-3xl font-semibold">{t("My payslips")}</h1>
      {!found ? <p className="py-8 text-center text-lg text-muted-foreground">{t("You have no payslips yet.")}</p> : (
        <>
          {payslips.length > 1 && (
            <label className="block">
              <span className="field-label">{t("Month")}</span>
              <select className="select-big" value={found.id} onChange={(e) => setId(e.target.value)}>{payslips.map((p) => <option key={p.id} value={p.id}>{monthOf(p)}</option>)}</select>
            </label>
          )}
          <article aria-label={monthOf(found)} className="space-y-5 rounded-xl border bg-card p-5 text-lg">
            <header>
              <h2 className="text-xl font-semibold">{monthOf(found)}</h2>
              <p className="break-words">{found.slip.employer}</p>
              {found.slip.paidBy && <p className="text-base break-words text-muted-foreground">{t("Paid by {company}", { company: found.slip.paidBy })}</p>}
              <p className="text-base text-muted-foreground">{t("{from} to {to}", { from: date(found.slip.from), to: date(found.slip.to) })}</p>
            </header>
            <div>
              <p>{t("Net pay")}</p>
              <p className="text-4xl font-semibold tabular-nums">{money(found.slip.net)}</p>
              {found.paidOn && <p className="text-base text-muted-foreground">{t("Paid on {date}", { date: date(found.paidOn) })}</p>}
            </div>
            <Lines title={t("Pay")} rows={[...found.slip.earnings, ...found.slip.additions]} say={say} total={[t("Total before deductions"), found.slip.gross]} />
            {found.slip.deductions.length > 0 && <Lines title={t("Deductions")} rows={found.slip.deductions} say={say} total={[t("Total deductions"), -found.slip.taken]} />}
            <List title={t("Time")} rows={timeRows(found.slip).map(([name, n]) => [say(name), n])} />
            {found.slip.leave && <List title={t("Paid leave left at the end of the month")} rows={[[t("Annual leave"), days(found.slip.leave.annual)], [t("MC"), days(found.slip.leave.sick)], [t("Hospital leave"), days(found.slip.leave.hospital)]]} />}
          </article>
          {/* Not a Link, which would make the file before anyone taps. */}
          <a href={`/worker/payslips/${found.id}/pdf`} download className="btn-big w-full bg-primary text-primary-foreground"><Download aria-hidden /> {t("Save as PDF")}</a>
          <p className="text-base text-muted-foreground">{t("The PDF is in English. If something looks wrong, tell your supervisor.")}</p>
        </>
      )}
    </div>
  );
}

const Lines = ({ title, rows, total, say }: { title: string; rows: PayRow[]; total: [string, number]; say: (s: string) => string }) => (
  <section aria-label={title}>
    <h3 className="font-semibold">{title}</h3>
    <ul className="divide-y">
      {rows.map((r, i) => (
        <li key={i} className="flex items-baseline justify-between gap-3 py-2">
          <span className="min-w-0 break-words">{say(r.name)}<span className="block text-base text-muted-foreground">{r.sum}</span></span>
          <span className="shrink-0 tabular-nums">{money(r.amount)}</span>
        </li>
      ))}
      <li className="flex items-baseline justify-between gap-3 py-2 font-semibold"><span>{total[0]}</span><span className="tabular-nums">{money(total[1])}</span></li>
    </ul>
  </section>
);
const List = ({ title, rows }: { title: string; rows: [string, string][] }) => (
  <section aria-label={title}>
    <h3 className="font-semibold">{title}</h3>
    <dl className="divide-y">{rows.map(([name, value]) => <div key={name} className="flex justify-between gap-4 py-2"><dt>{name}</dt><dd className="font-semibold tabular-nums">{value}</dd></div>)}</dl>
  </section>
);
