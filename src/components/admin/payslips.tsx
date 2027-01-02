"use client";

import { Eye, EyeOff } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { hidePayslips, showPayslips, workerDays } from "@/app/admin/payslip-actions";
import { CompanyFilter, useAccess } from "@/components/admin/access";
import { GOOD } from "@/components/admin/badge-tones";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { count, LINK, Money, MonthTop, NoDays, num, Right, Tile, Tiles } from "@/components/admin/money-parts";
import { Choice, Download } from "@/components/admin/pay-parts";
import { useAction } from "@/components/admin/use-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { MonthState } from "@/lib/database.types";
import { formatDate, monthName } from "@/lib/dates";
import { daySheetsPdf } from "@/lib/day-sheets";
import { money, type PayRow } from "@/lib/pay";
import { payslipsPdf, timeRows } from "@/lib/payslip";
import type { ShownSlip } from "@/lib/payslip-data";
import { pdfFile } from "@/lib/pdf-page";

type Props = { month: string; until: string | null; /** Of the own workers' pay. */ state: MonthState | undefined; slips: ShownSlip[]; /** Links by company. */ logos: Record<string, string> };
const SHOW = { all: "Everyone", held: "Held back", ready: "Ready", shown: "Shown to the worker" } as const;
type Status = Exclude<keyof typeof SHOW, "all">;
const statusOf = (s: ShownSlip): Status => (s.shownAt ? "shown" : s.holds.length > 0 ? "held" : "ready");

/** The payslips of a month, for the worker and for the boss. Workers see theirs once a Super Admin shows them. */
export function Payslips({ month, until, state, slips, logos }: Props) {
  const { pending, run } = useAction();
  const { allCompanies, superAdmin } = useAccess();
  const [search, setSearch] = useState("");
  const [companies, setCompanies] = useState<string[]>([]);
  const [show, setShow] = useState<keyof typeof SHOW>("all");
  const [open, setOpen] = useState<{ name: "show" | "hide" } | { name: "slip"; id: string } | null>(null);
  const close = () => setOpen(null);
  const term = search.trim().toLowerCase();
  const list = slips.filter((s) => [s.slip.name, s.slip.code].some((v) => v.toLowerCase().includes(term)) && (companies.length === 0 || (s.slip.company !== null && companies.includes(s.slip.company))) && (show === "all" || statusOf(s) === show));
  const of = (status: Status) => slips.filter((s) => statusOf(s) === status).length;
  const [ready, held, shown] = [of("ready"), of("held"), of("shown")];
  const chosen = open?.name === "slip" ? slips.find((s) => s.slip.id === open.id) : undefined;

  const forWorkers = async (some: ShownSlip[]) => {
    const pictures = new Map<string, Uint8Array>();
    await Promise.all([...new Set(some.map((s) => s.slip.company))].map(async (c) => {
      const url = c && logos[c];
      if (!url) return;
      const found = await fetch(url);
      if (!found.ok) throw new Error(`Logo not loaded: ${found.status}`);
      pictures.set(c, new Uint8Array(await found.arrayBuffer()));
    }));
    return pdfFile(await payslipsPdf(some.map(({ slip, shownAt }) => ({ slip, logo: pictures.get(slip.company ?? ""), paidOn: state?.paid_on ?? null, draft: !shownAt }))));
  };
  const forBoss = async (some: ShownSlip[]) => {
    const found = await workerDays(month, some.map((s) => s.slip.id));
    if (!found.ok) throw new Error(found.error);
    const rows = Map.groupBy(found.data, (r) => r.workerId);
    return pdfFile(await daySheetsPdf(month, some.map(({ slip }) => ({ slip, rows: rows.get(slip.id) ?? [] }))));
  };
  const files = (some: ShownSlip[], name: string, label: [string, string]) => (
    <>
      <Download name={`payslips-${month}${name}`} ending="pdf" count={some.length} of="worker" disabled={some.length === 0} make={() => forWorkers(some)}>{label[0]}</Download>
      {allCompanies && <Download name={`internal-${month}${name}`} ending="pdf" count={some.length} of="worker" disabled={some.length === 0} make={() => forBoss(some)}>{label[1]}</Download>}
    </>
  );
  return (
    <>
      <MonthTop month={month} path="/admin/pay/payslips">
        The payslips of your own workers for {monthName(month)}. Workers see theirs only after a Super Admin shows them.{allCompanies && " The internal file has every day with its site, package, role, client and price, and is never shown to workers."}
      </MonthTop>
      {!until ? <NoDays month={month} /> : (
        <>
          <Tiles>
            <Tile name="Ready" value={num(ready)} note="Not shown yet" />
            <Tile name="Held back" value={num(held)} note="Something is missing" />
            <Tile name="Shown to workers" value={num(shown)} note={`of ${count(slips.length, "payslip")}`} />
          </Tiles>
          <section aria-label="Showing payslips" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-5 text-sm">
            <p className="max-w-2xl">
              {!state ? <>These are drafts, which still follow the timecards. <Link href={`/admin/pay/month?month=${month}`} className={LINK}>The pay has to be approved first</Link>.{held > 0 && " Look at what is held back before that, because approved figures no longer change."}</>
                : shown === 0 ? "No worker sees a payslip of this month yet. Compare the amounts with your payroll first."
                : `${count(shown, "worker")} can see their payslip.${ready > 0 ? ` ${num(ready)} more ${ready === 1 ? "is" : "are"} ready.` : ""}`}
            </p>
            {superAdmin && (
              <div className="flex flex-wrap gap-2">
                {shown > 0 && <Button variant="outline" onClick={() => setOpen({ name: "hide" })}><EyeOff aria-hidden /> Hide from workers</Button>}
                <Button disabled={!state || ready === 0} onClick={() => setOpen({ name: "show" })}><Eye aria-hidden /> Show to workers</Button>
              </div>
            )}
          </section>
          <div className="flex flex-wrap items-end gap-3">
            <Input type="search" aria-label="Find a worker" placeholder="Find name or ID" className="w-56" value={search} onChange={(e) => setSearch(e.target.value)} />
            <CompanyFilter className="w-56" value={companies} onChange={setCompanies} />
            <div className="w-48"><Choice label="Show" value={show} onChange={(e) => setShow(e.target.value as keyof typeof SHOW)} options={SHOW} /></div>
            {files(list, "", ["Payslips (PDF)", "Internal, day by day (PDF)"])}
          </div>
          <p role="status" className="text-sm text-muted-foreground">{num(list.length)} of {count(slips.length, "payslip")} listed. The files have those that are listed.</p>
          <section aria-label="Payslips" className="rounded-xl border bg-card">
            <Table>
              <TableHeader><TableRow><TableHead>Worker</TableHead><TableHead>Employer</TableHead><Right>Before deductions</Right><Right>Taken off</Right><Right>Net pay</Right><TableHead>Status</TableHead></TableRow></TableHeader>
              <TableBody>
                {list.map((s) => (
                  <TableRow key={s.slip.id}>
                    <TableCell className="min-w-44 whitespace-normal">
                      <button type="button" onClick={() => setOpen({ name: "slip", id: s.slip.id })} className="text-left font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring">{s.slip.name}</button>
                      <p className="text-muted-foreground">{s.slip.code}</p>
                    </TableCell>
                    <TableCell className="min-w-40 whitespace-normal">{s.slip.employer || "No company"}{s.slip.paidBy && <p className="text-muted-foreground">Paid by {s.slip.paidBy}</p>}</TableCell>
                    <Money>{s.slip.pay ? s.slip.gross : null}</Money><Money>{s.slip.taken}</Money><Money strong>{s.slip.pay ? s.slip.net : null}</Money>
                    <TableCell className="min-w-40 whitespace-normal"><SlipStatus slip={s} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {list.length === 0 && <p className="px-5 py-8 text-center text-muted-foreground">No payslips match.</p>}
          </section>
        </>
      )}
      {open?.name === "show" && (
        <FormDialog
          title={`Show ${count(ready, "payslip")} to workers?`} submitLabel="Show to workers" pending={pending} onClose={close}
          description={`Each worker then sees their own payslip of ${monthName(month)} in the app, and can save it as a PDF.`}
          onSubmit={() => run(() => showPayslips({ month, seen: ready }), "Shown to workers", close)}
        >
          {held > 0 && <p role="alert" className="rounded-lg border border-caution p-3 text-sm"><span className="font-semibold">{count(held, "payslip")} {held === 1 ? "stays" : "stay"} back,</span> because something is missing. Those that only wait for an approved timecard can follow later. For the others, open the pay again, which also takes back what workers see.</p>}
        </FormDialog>
      )}
      {open?.name === "hide" && state && (
        <FormDialog
          title="Hide the payslips again?" submitLabel="Hide from workers" destructive pending={pending} onClose={close}
          description={`${count(shown, "worker")} can no longer see their payslip of ${monthName(month)}. The approved pay stays. PDFs that they saved stay on their phones.`}
          onSubmit={(v) => run(() => hidePayslips({ state: state.id, reason: v.reason }), "Hidden from workers", close)}
        >
          <Field label="Reason" name="reason" maxLength={300} required hint="It goes to the Logs, with your name." />
        </FormDialog>
      )}
      {chosen && (
        <Dialog open onOpenChange={(o) => !o && close()}>
          <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>{chosen.slip.name} ({chosen.slip.code})</DialogTitle>
              <DialogDescription>Payslip of {monthName(month)}, {formatDate(chosen.slip.from)} to {formatDate(chosen.slip.to)}</DialogDescription>
            </DialogHeader>
            <div className="space-y-4 text-sm">
              <SlipStatus slip={chosen} />
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                {([["Employer", chosen.slip.employer || "No company"], ["Paid by", chosen.slip.paidBy], ["FIN", chosen.slip.fin], ["Trade", chosen.slip.trade], ["Pay", chosen.slip.pay || "No pay set"]] as const).filter(([, v]) => v).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd>{v}</dd></div>)}
              </dl>
              <Lines title="Pay" rows={[...chosen.slip.earnings, ...chosen.slip.additions]} total={["Total before deductions", chosen.slip.gross]} />
              {chosen.slip.deductions.length > 0 && <Lines title="Deductions" rows={chosen.slip.deductions} total={["Total deductions", -chosen.slip.taken]} />}
              <p className="flex justify-between border-t pt-2 text-base font-semibold"><span>Net pay</span><span className="tabular-nums">{money(chosen.slip.net)}</span></p>
              <p>{timeRows(chosen.slip).map(([k, v]) => `${k}: ${v}`).join(", ")}.</p>
              <p className="text-muted-foreground">{chosen.slip.leave ? `Paid leave left: ${num(chosen.slip.leave.annual)} annual, ${num(chosen.slip.leave.sick)} MC, ${num(chosen.slip.leave.hospital)} hospital.` : "Leave left is not on it, because the start date is not entered."}</p>
              <div className="flex flex-wrap gap-2">{files([chosen], `-${chosen.slip.code}`, ["Payslip (PDF)", "Internal, day by day (PDF)"])}</div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

const SlipStatus = ({ slip: s }: { slip: ShownSlip }) =>
  s.shownAt ? <Badge variant="secondary" className={GOOD}>Shown to the worker</Badge> : s.holds.length > 0 ? <p className="font-medium">Held back: {s.holds.join(", ")}</p> : <Badge variant="outline">Ready</Badge>;
const Lines = ({ title, rows, total }: { title: string; rows: PayRow[]; total: [string, number] }) => (
  <section aria-label={title}>
    <h3 className="font-semibold">{title}</h3>
    <ul className="divide-y">
      {rows.map((r, i) => <li key={i} className="flex items-baseline justify-between gap-3 py-2"><span>{r.name}<span className="block text-muted-foreground">{r.sum}</span></span><span className="tabular-nums">{money(r.amount)}</span></li>)}
      <li className="flex justify-between gap-3 py-2 font-semibold"><span>{total[0]}</span><span className="tabular-nums">{money(total[1])}</span></li>
    </ul>
  </section>
);
