"use client";

import { Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { deleteAdjustment, deleteLoan, endLoan, saveAdjustment, saveLoan, setLastDay } from "@/app/admin/pay-actions";
import { CompanyFilter } from "@/components/admin/access";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { MonthStatus } from "@/components/admin/month-status";
import { count, LINK, Money, MonthTop, NoDays, num, Right, Tile, Tiles } from "@/components/admin/money-parts";
import { Choice, ExcelDownload } from "@/components/admin/pay-parts";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ofCompanies } from "@/lib/companies";
import type { MonthState, PayAdjustment } from "@/lib/database.types";
import { formatDate, formatDay, monthName } from "@/lib/dates";
import { monthDays } from "@/lib/month-grid";
import { ADJUSTMENTS, type LoanPart, type MonthRow, monthSum, needsReason } from "@/lib/monthly-pay";
import { monthlyPaySheets } from "@/lib/monthly-pay-excel";
import { money, type PayRow } from "@/lib/pay";
import { cn } from "@/lib/utils";

type Props = { month: string; until: string | null; rows: MonthRow[]; /** Once it is approved, the rows are the figures of that moment. */ state?: MonthState; /** Before deductions, by the timecards and pay of now. */ now?: number; /** How many a subcontractor pays. */ ofSubs: number; search: string };
/** What is open on top of the details of a worker. */
type Editing = { name: "amount"; old: PayAdjustment | null } | { name: "loan" | "last" } | { name: "end"; part: LoanPart } | { name: "delete"; title: string; words: string; run: () => ReturnType<typeof deleteLoan> } | null;
const SHOWN = { all: "Everyone", check: "To check", nopay: "No pay set" } as const;
const toCheck = (r: MonthRow) => !r.pay || r.unsettled > 0 || r.warnings.length > 0;
const typed = (v: string | undefined) => (!v?.trim() ? NaN : Number(v.replaceAll(",", "")));

/** What each own worker gets for a month and costs, and what is added or taken off in it. */
export function MonthlyPay({ month, until, rows, state, now, ofSubs, search: first }: Props) {
  const [search, setSearch] = useState(first);
  const [companies, setCompanies] = useState<string[]>([]);
  const [show, setShow] = useState<keyof typeof SHOWN>("all");
  const [open, setOpen] = useState<string | null>(null);
  const term = search.trim().toLowerCase();
  const list = rows.filter((r) => [r.name, r.code].some((v) => v.toLowerCase().includes(term)) && (companies.length === 0 || ofCompanies(r, companies)) && (show === "all" || (show === "check" ? toCheck(r) : !r.pay)));
  const sum = monthSum(list);
  const noPay = rows.filter((r) => !r.pay).length;
  const unsettled = rows.reduce((n, r) => n + r.unsettled, 0);
  const chosen = rows.find((r) => r.id === open);
  const gross = monthSum(rows).gross;
  return (
    <>
      <MonthTop month={month} path="/admin/pay/month">
        What each of your own workers gets for {monthName(month)}. {until && `Up to ${formatDate(until)}. `}Hours come from the timecards. A month that is approved keeps its figures.
      </MonthTop>
      {!until ? <NoDays month={month} /> : (
        <>
          <Tiles>
            <Tile name="Pay before deductions" value={money(sum.gross)} note={count(sum.workers, "worker")} />
            <Tile name="To pay out" value={money(sum.net)} note={`${money(sum.taken)} taken off${sum.open > 0 ? `, ${count(sum.open, "worker")} not complete` : ""}`} />
            <Tile name="Company costs" value={money(sum.cost)} note="Levy, dormitory and others" />
            <Tile name="Total cost" value={money(sum.total)} note="Pay before deductions and company costs" />
          </Tiles>
          <MonthStatus
            kind="pay" refId={null} name="the own workers' pay" month={month} until={until} state={state} now={now ?? gross} kept={state ? gross : null}
            missing={[...(noPay > 0 ? [`${count(noPay, "worker")} without pay`] : []), ...(unsettled > 0 ? [`${count(unsettled, "worked day")} without settled hours`] : [])]}
          />
          {(noPay > 0 || unsettled > 0) && (
            <ul aria-label="Not counted" className="max-w-3xl space-y-1 rounded-lg border border-caution bg-card px-4 py-3 text-sm">
              {noPay > 0 && <li><span className="font-semibold">{count(noPay, "worker")} {noPay === 1 ? "has" : "have"} no pay set</span> and {noPay === 1 ? "counts" : "count"} as $0. <Link href="/admin/pay/workers" className={LINK}>Set it in Workers&apos; pay</Link></li>}
              {unsettled > 0 && <li><span className="font-semibold">{count(unsettled, "worked day")} {unsettled === 1 ? "is" : "are"} not in these amounts,</span> because the hours are not settled. <Link href={`/admin/timecards?month=${month}`} className={LINK}>Settle them in Timecards</Link></li>}
            </ul>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <Input type="search" aria-label="Find a worker" placeholder="Find name or ID" className="w-56" value={search} onChange={(e) => setSearch(e.target.value)} />
            <CompanyFilter className="w-56" value={companies} onChange={setCompanies} />
            <div className="w-40"><Choice label="Show" value={show} onChange={(e) => setShow(e.target.value as keyof typeof SHOWN)} options={SHOWN} /></div>
            <ExcelDownload name={`monthly-pay-${month}`} of="worker" count={list.length} disabled={list.length === 0} sheets={() => monthlyPaySheets(list, month, until)} />
          </div>
          <p role="status" className="text-sm text-muted-foreground">{num(list.length)} of {count(rows.length, "worker")} shown.{ofSubs > 0 && ` ${count(ofSubs, "worker")} of subcontractors ${ofSubs === 1 ? "is" : "are"} not listed.`} Open a worker to see every line, or to enter an advance, a loan, CPF or the last day of work.</p>
          <section aria-label="Workers" className="rounded-xl border bg-card">
            <Table>
              <TableHeader><TableRow><TableHead>Worker</TableHead><Right>Days</Right><Right>Hours</Right><Right>Before deductions</Right><Right>Taken off</Right><Right>To pay</Right><Right>Company costs</Right><Right>Total cost</Right></TableRow></TableHeader>
              <TableBody>
                {list.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="min-w-52 whitespace-normal">
                      <button type="button" onClick={() => setOpen(r.id)} className="text-left font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring">{r.name}</button>
                      <p className="text-muted-foreground">{[r.code, r.pay || "No pay set"].join(", ")}</p>
                      {(r.unsettled > 0 || r.warnings.length > 0) && <p className="text-sm font-medium">{[r.unsettled > 0 && "Hours not settled", r.warnings.length > 0 && `${count(r.warnings.length, "thing")} to check`].filter(Boolean).join(", ")}</p>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{r.days.worked}{r.absent.length > 0 && <p className="text-muted-foreground">{r.absent.length} absent</p>}</TableCell>
                    <TableCell className="text-right tabular-nums">{num(r.hours.nt + r.hours.ot + r.hours.bonus + r.hours.other)}{r.hours.ot + r.hours.bonus > 0 && <p className="text-muted-foreground">{num(r.hours.ot + r.hours.bonus)} over 8 a day</p>}</TableCell>
                    <Money>{r.pay ? r.gross : null}</Money><Money>{r.taken}</Money><Money strong>{r.pay ? r.net : null}</Money><Money>{r.cost}</Money><Money>{r.pay ? r.total : null}</Money>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {list.length === 0 && <p className="px-5 py-8 text-center text-muted-foreground">No workers match.</p>}
          </section>
          <p className="max-w-3xl text-sm text-muted-foreground">Additions count as a cost under Money. Deductions do not make a worker cheaper there. Workers see their part once their <Link href={`/admin/pay/payslips?month=${month}`} className={LINK}>payslips</Link> are shown.</p>
          {chosen && <WorkerMonth row={chosen} month={month} until={until} approved={state !== undefined} onClose={() => setOpen(null)} />}
        </>
      )}
    </>
  );
}

function WorkerMonth({ row: r, month, until, approved, onClose }: { row: MonthRow; month: string; until: string; /** Nothing can be entered for it any more. */ approved: boolean; onClose: () => void }) {
  const { pending, run } = useAction();
  const [editing, setEditing] = useState<Editing>(null);
  const [kind, setKind] = useState<PayAdjustment["kind"]>("Advance");
  const back = () => setEditing(null);
  const edit = (old: PayAdjustment | null) => { setKind(old?.kind ?? "Advance"); setEditing({ name: "amount", old }); };
  const who = `${r.name} (${r.code})`;
  // CPF has one amount a month, so what is entered is changed and not added again.
  const kinds = Object.fromEntries(Object.entries(ADJUSTMENTS).filter(([k]) => needsReason(k as PayAdjustment["kind"]) || (editing?.name === "amount" && editing.old?.kind === k) || !r.adjustments.some((a) => a.kind === k)));

  if (editing?.name === "amount") {
    const { old } = editing;
    return (
      <FormDialog
        title={old ? "Change an amount" : "Add an amount"} description={`For ${who}, in ${monthName(month)} only.`} submitLabel="Save" pending={pending} onClose={back}
        onSubmit={(v) => run(() => saveAdjustment({ id: old?.id ?? null, worker: r.id, month, kind, amount: typed(v.amount), reason: v.reason }), "Saved", back)}
      >
        <Choice label="What it is" options={kinds} value={kind} onChange={(e) => setKind(e.target.value as PayAdjustment["kind"])} hint={HINTS[kind]} />
        <Field label="Amount ($)" name="amount" inputMode="decimal" required defaultValue={old ? String(Number(old.amount)) : ""} />
        <Field label={needsReason(kind) ? "Reason" : "Note"} name="reason" maxLength={300} required={needsReason(kind)} defaultValue={old?.reason ?? ""} />
      </FormDialog>
    );
  }
  if (editing?.name === "loan") {
    return (
      <FormDialog
        title="Add a loan" description={`For ${who}. It is taken off in parts until it is paid back.`} submitLabel="Save" pending={pending} onClose={back}
        onSubmit={(v) => run(() => saveLoan({ worker: r.id, amount: typed(v.amount), monthly: typed(v.monthly), from: v.from, reason: v.reason }), "Loan saved", back)}
      >
        <Field label="Loan ($)" name="amount" inputMode="decimal" required hint="What is still to be paid back." />
        <Field label="Taken off each month ($)" name="monthly" inputMode="decimal" required hint="MOM allows at most 25% of the pay of the month." />
        <Field label="First month" name="from" type="month" min="2026-12" required defaultValue={month} />
        <Field label="Reason" name="reason" maxLength={300} required />
      </FormDialog>
    );
  }
  if (editing?.name === "end") {
    const { loan } = editing.part;
    return (
      <FormDialog
        title="Stop taking off this loan?" description={`${loan.reason}, ${money(Number(loan.amount))}. From the month that you choose, nothing more is taken off ${r.name}'s pay.`} submitLabel="Save" pending={pending} onClose={back}
        onSubmit={(v) => run(() => endLoan(loan.id, v.month || null), v.month ? "Saved" : "The loan goes on", back)}
      >
        <Field label="Nothing more from" name="month" type="month" min={loan.from_month.slice(0, 7)} defaultValue={loan.ended_month?.slice(0, 7) ?? month} hint="Such as when it was paid back in cash. Empty: the loan goes on." />
      </FormDialog>
    );
  }
  if (editing?.name === "last") {
    return (
      <FormDialog
        title="Last day of work" description={`For ${who}. Pay and company costs stop after it. The worker stays active, so switch them off under Workers when they have left.`} submitLabel="Save" pending={pending} onClose={back}
        onSubmit={(v) => run(() => setLastDay(r.id, v.day), v.day ? "Last day saved" : "The last day is taken away", back)}
      >
        <Field label="Last day" name="day" type="date" min="2026-12-01" defaultValue={r.lastDay ?? ""} hint="Empty: the worker is not leaving." />
      </FormDialog>
    );
  }
  if (editing?.name === "delete") {
    return <FormDialog title={editing.title} description={editing.words} submitLabel="Delete" destructive pending={pending} pendingLabel="Deleting…" onClose={back} onSubmit={() => run(editing.run, "Deleted", back)} />;
  }

  const away = ([["annual leave", r.days.annual], ["MC", r.days.sick], ["other paid leave", r.days.otherLeave], ["unpaid leave", r.days.unpaidLeave], ["course", r.days.course], ["downtime", r.days.downtime]] as const).filter(([, n]) => n > 0);
  const days = monthDays(month);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="text-xl font-semibold">{r.name}</DialogTitle>
          <DialogDescription>{[r.code, r.trade, r.payout_company].filter(Boolean).join(", ")}. {monthName(month)}{until < days[days.length - 1] && `, up to ${formatDate(until)}`}</DialogDescription>
        </DialogHeader>
        <div className="space-y-5 text-sm">
          <div className="space-y-1">
            <p>{r.pay || <>No pay set. <Link href={`/admin/pay/workers?q=${encodeURIComponent(r.code)}`} className={LINK}>Set it in Workers&apos; pay</Link></>}</p>
            <p className="text-muted-foreground">
              {count(r.days.worked, "day")} worked{r.days.sundays > 0 && `, ${r.days.sundays} of them on a rest day`}{r.days.holidays > 0 && `, ${r.days.holidays} on a public holiday`}{away.map(([name, n]) => `, ${n} ${name}`).join("")}.
              {r.joined && r.joined > days[0] && ` Started on ${formatDate(r.joined)}.`} <Link href={`/admin/timecards/${r.id}?month=${month}`} className={LINK}>Open the timecard</Link>
            </p>
            {r.absent.length > 0 && <p><span className="font-medium">Absent, not paid:</span> {r.absent.map(formatDay).join("; ")}</p>}
          </div>
          {(r.warnings.length > 0 || r.unsettled > 0) && (
            <ul aria-label="To check" className="space-y-1 rounded-lg border border-caution px-4 py-3">
              {r.unsettled > 0 && <li>{count(r.unsettled, "worked day")} {r.unsettled === 1 ? "is" : "are"} not paid here yet, because the hours are not settled.</li>}
              {r.warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          )}
          <div className="grid gap-5 sm:grid-cols-2">
            <div className="space-y-4">
              <Part title="Earned" rows={r.earnings} none="Nothing yet" />
              {r.additions.length > 0 && <Part title="Additions" rows={r.additions} />}
              <Sum name="Before deductions" amount={r.gross} />
            </div>
            <div className="space-y-4">
              <Part title="Taken off" rows={r.deductions} none="Nothing" />
              <Sum name="To pay" amount={r.net} strong />
              <Part title={`Company costs${r.group ? `, ${r.group}` : ""}`} rows={r.costs} none={r.pay ? "No cost group and no costs of their own" : "None"} />
              <Sum name="Total cost" amount={r.total} />
            </div>
          </div>

          <section aria-label="This month only" className="space-y-2 rounded-xl border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">This month only</h3>{approved ? <span className="text-muted-foreground">The pay is approved</span> : <Button variant="outline" size="sm" onClick={() => edit(null)}><Plus aria-hidden /> Add an amount</Button>}</div>
            {r.adjustments.length === 0 ? <p className="text-muted-foreground">No advance, penalty, addition or CPF is entered.</p> : (
              <ul className="divide-y">
                {r.adjustments.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-2 py-2">
                    <span><span className="font-medium">{ADJUSTMENTS[a.kind]}, {money(Number(a.amount))}</span><span className="block text-muted-foreground">{[a.reason, a.saved_by_name && `entered by ${a.saved_by_name}`].filter(Boolean).join(", ")}</span></span>
                    <span className={approved ? "hidden" : "flex shrink-0"}>
                      <Button variant="ghost" size="sm" aria-label={`Change ${ADJUSTMENTS[a.kind]}, ${money(Number(a.amount))}`} onClick={() => edit(a)}><Pencil aria-hidden /></Button>
                      <Button variant="ghost" size="sm" aria-label={`Delete ${ADJUSTMENTS[a.kind]}, ${money(Number(a.amount))}`} onClick={() => setEditing({ name: "delete", title: "Delete this amount?", words: `${ADJUSTMENTS[a.kind]} of ${money(Number(a.amount))} for ${r.name}. The Logs keep what it was.`, run: () => deleteAdjustment(a.id) })}><Trash2 aria-hidden /></Button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-label="Loans" className="space-y-2 rounded-xl border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Loans</h3>{!approved && <Button variant="outline" size="sm" onClick={() => setEditing({ name: "loan" })}><Plus aria-hidden /> Add a loan</Button>}</div>
            {r.loans.length === 0 ? <p className="text-muted-foreground">No loan to pay back.</p> : (
              <ul className="divide-y">
                {r.loans.map((l) => (
                  <li key={l.loan.id} className="flex items-center justify-between gap-2 py-2">
                    <span>
                      <span className="font-medium">{l.loan.reason}, {money(Number(l.loan.amount))}</span>
                      <span className="block text-muted-foreground">{money(l.now)} this month, {money(l.before)} before, {money(l.left)} left{l.loan.ended_month && `. Nothing more from ${monthName(l.loan.ended_month.slice(0, 7))}`}</span>
                    </span>
                    <span className={approved ? "hidden" : "flex shrink-0"}>
                      <Button variant="ghost" size="sm" onClick={() => setEditing({ name: "end", part: l })}>Stop</Button>
                      <Button variant="ghost" size="sm" aria-label={`Delete the loan ${l.loan.reason}`} onClick={() => setEditing({ name: "delete", title: "Delete this loan?", words: "Only for a loan that was entered by mistake: it goes away in every month, also where a part was already taken off. Otherwise use Stop.", run: () => deleteLoan(l.loan.id) })}><Trash2 aria-hidden /></Button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <p className="flex flex-wrap items-center justify-between gap-2"><span>{r.lastDay ? <>Last day of work: <strong className="font-semibold">{formatDate(r.lastDay)}</strong></> : "No last day of work is entered."}</span><Button variant="outline" size="sm" onClick={() => setEditing({ name: "last" })}><Pencil aria-hidden /> Last day</Button></p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
const HINTS: Record<PayAdjustment["kind"], string> = {
  Addition: "Added to the pay, and a cost under Money.", Advance: "Pay that the worker already got. MOM allows at most 25% of the pay of the month.", Penalty: "MOM does not list fines among the deductions that it allows. Ask HR first.",
  Deduction: "Such as for loss or damage, after the worker could explain.", CPF: "Taken off the pay.", "Company CPF": "A company cost. It takes the place of a CPF amount in the cost group.",
};

const Part = ({ title, rows, none }: { title: string; rows: PayRow[]; none?: string }) => (
  <div>
    <h3 className="font-semibold">{title}</h3>
    {rows.length === 0 ? <p className="py-2 text-muted-foreground">{none}</p> : (
      <ul className="divide-y">
        {rows.map((x, i) => <li key={i} className="flex items-baseline justify-between gap-3 py-2"><span>{x.name}<span className="block text-muted-foreground">{x.sum}</span></span><span className="tabular-nums">{money(x.amount)}</span></li>)}
      </ul>
    )}
  </div>
);
const Sum = ({ name, amount, strong }: { name: string; amount: number; strong?: boolean }) => <p className={cn("flex justify-between border-t pt-2 font-semibold", strong && "text-base")}><span>{name}</span><span className="tabular-nums">{money(amount)}</span></p>;
