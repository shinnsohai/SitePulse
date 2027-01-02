"use client";

import { Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { saveSubBill } from "@/app/admin/sub-actions";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { MonthStatus, StatusBadge } from "@/components/admin/month-status";
import { count, Items, LINK, Money, MonthTop, NoDays, NotCounted, notCounted, Nothing, num, Right, Tile, Tiles } from "@/components/admin/money-parts";
import { fileName } from "@/components/admin/monthly-claim";
import { Choice, ExcelDownload } from "@/components/admin/pay-parts";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { claimTotal, type SheetClaim } from "@/lib/claim-sheets";
import { monthSheets } from "@/lib/claims-excel";
import type { MonthState, SubBill } from "@/lib/database.types";
import { formatDate, monthName } from "@/lib/dates";
import { money } from "@/lib/pay";

type Props = { month: string; until: string | null; subs: { id: string; name: string }[]; months: SheetClaim[]; bills: SubBill[]; /** What is approved, and its figures of that moment. */ states?: MonthState[]; kept?: SheetClaim[]; sub: string };
const PRICES = "/admin/pay/subcontractors/prices";

/** What each subcontractor gets for a month by the timecards, next to what it asks for. */
export function SubMonth({ month, until, subs, months, bills, states = [], kept = [], sub: first }: Props) {
  const { pending, run } = useAction();
  const [chosen, setChosen] = useState(subs.some((s) => s.id === first) ? first : (subs[0]?.id ?? ""));
  const [editing, setEditing] = useState<string | null>(null);
  const list = subs.flatMap((s) => {
    const live = months.find((x) => x.id === s.id);
    const state = states.find((x) => x.company_id === s.id);
    const m = (state && kept.find((x) => x.id === s.id)) ?? live;
    const bill = bills.find((b) => b.company_id === s.id);
    const total = m ? claimTotal(m.items) : 0;
    return m && live ? [{ ...s, m, live, state, bill, total, more: bill ? Number(bill.amount) - total : null }] : [];
  });
  const sub = list.find((s) => s.id === chosen);
  const edited = list.find((s) => s.id === editing);
  const billed = list.filter((s) => s.bill);
  const sum = (of: (s: (typeof list)[number]) => number) => list.reduce((n, s) => n + of(s), 0);
  const differs = sum((s) => s.more ?? 0);
  return (
    <>
      <MonthTop month={month} path="/admin/pay/subcontractors" query={chosen && `sub=${chosen}`}>
        What each subcontractor gets for {monthName(month)}. {until && `Up to ${formatDate(until)}. `}Hours come from the timecards. A month that is approved keeps its figures.
      </MonthTop>
      {subs.length === 0 ? <Nothing>There are no subcontractors yet. <Link href={PRICES} className={LINK}>Add one with its prices</Link></Nothing> : !until || !sub ? <NoDays month={month} /> : (
        <>
          <Tiles>
            <Tile name="By the timecards" value={money(sum((s) => s.total))} note={`${count(subs.length, "subcontractor")}, before GST`} />
            <Tile name="On their bills" value={money(sum((s) => Number(s.bill?.amount ?? 0)))} note={`${num(billed.length)} of ${num(subs.length)} entered`} />
            <Tile name="Difference" value={money(differs)} note={billed.length === 0 ? "No bills yet" : differs > 0.004 ? "They ask for more" : differs < -0.004 ? "They ask for less" : "The same"} bad={differs > 0.004} />
          </Tiles>

          <section aria-label="All subcontractors" className="rounded-xl border bg-card">
            <Table>
              <TableHeader><TableRow><TableHead>Subcontractor</TableHead><Right>Workers</Right><Right>Days</Right><Right>By the timecards</Right><Right>On their bill</Right><Right>Difference</Right><TableHead>Status</TableHead><TableHead><span className="sr-only">Change</span></TableHead></TableRow></TableHeader>
              <TableBody>
                {list.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell>
                      <button type="button" aria-pressed={s.id === chosen} onClick={() => setChosen(s.id)} className="text-left font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring">{s.name}</button>
                      {(s.m.unsettled > 0 || s.m.unpriced.length > 0) && <p className="text-muted-foreground">Not complete</p>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{num(new Set(s.m.days.map((d) => d.code)).size)}</TableCell>
                    <TableCell className="text-right tabular-nums">{num(new Set(s.m.days.map((d) => `${d.code} ${d.day}`)).size)}</TableCell>
                    <Money>{s.total}</Money>
                    {s.bill ? <Money>{Number(s.bill.amount)}</Money> : <TableCell className="text-right text-muted-foreground">Not entered</TableCell>}
                    {s.more === null ? <TableCell /> : <TableCell className={`text-right font-medium tabular-nums ${s.more > 0.004 ? "text-destructive" : ""}`}>{s.more > 0.004 && "+"}{money(s.more)}</TableCell>}
                    <TableCell><StatusBadge state={s.state} /></TableCell>
                    <TableCell className="text-right"><Button variant="outline" size="sm" aria-label={`${s.bill ? "Change" : "Enter"} the bill of ${s.name}`} onClick={() => setEditing(s.id)}>{s.bill ? <Pencil aria-hidden /> : <Plus aria-hidden />} Bill</Button></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>

          <div className="flex flex-wrap items-end gap-3">
            <div className="w-64"><Choice label="Subcontractor" value={chosen} onChange={(e) => setChosen(e.target.value)} options={Object.fromEntries(subs.map((s) => [s.id, s.name]))} /></div>
            <ExcelDownload
              name={`subcontractor-${fileName(sub.name)}-${month}`} of="item" count={sub.m.items.length} disabled={sub.m.items.length === 0}
              sheets={() => monthSheets("Subcontractor", [["Subcontractor", sub.name]], month, until, sub.m.items, sub.m.days, false, sub.bill ? [[`On their bill${sub.bill.number ? ` ${sub.bill.number}` : ""}`, Number(sub.bill.amount)], ["Difference", Math.round(sub.more! * 100) / 100]] : [])}
            />
          </div>
          <MonthStatus key={sub.id} kind="sub" refId={sub.id} name={sub.name} month={month} until={until} state={sub.state} now={claimTotal(sub.live.items)} kept={sub.state ? sub.total : null} missing={notCounted(sub.live)} />
          <NotCounted month={month} unsettled={sub.m.unsettled} unpriced={sub.m.unpriced} prices={PRICES} />
          <section aria-label={sub.name} className="rounded-xl border bg-card">
            <div className="p-5">
              <h2 className="text-lg font-semibold">{sub.name}</h2>
              <p className="text-sm text-muted-foreground">{money(sub.total)} by the timecards{sub.bill && `, ${money(Number(sub.bill.amount))} on ${sub.bill.number ? `bill ${sub.bill.number}` : "their bill"}, entered by ${sub.bill.saved_by_name ?? "an admin"}`}.</p>
              {sub.bill?.note && <p className="text-sm">{sub.bill.note}</p>}
            </div>
            {sub.m.items.length === 0 ? <p className="border-t px-5 py-8 text-center text-muted-foreground">No prices for {monthName(month)}. <Link href={PRICES} className={LINK}>Add a price</Link></p> : <Items items={sub.m.items} />}
          </section>
          <p className="max-w-3xl text-sm text-muted-foreground">A subcontractor pays its workers, levy, dormitory and insurance itself. Money uses the amount by the timecards, not the bill. The Excel file also lists each worker&apos;s days.</p>
        </>
      )}
      {edited && (
        <FormDialog
          title={`The bill of ${edited.name}`} description={`For ${monthName(month)}, before GST. By the timecards it is ${money(edited.total)} up to ${formatDate(until!)}.`} submitLabel="Save" pending={pending} onClose={() => setEditing(null)}
          onSubmit={(v) => {
            const amount = v.amount.trim() === "" ? null : Number(v.amount.replaceAll(",", ""));
            run(() => saveSubBill({ company: edited.id, month, number: v.number, amount, note: v.note }), amount === null ? "The bill is taken away" : "Bill saved", () => setEditing(null));
          }}
        >
          <Field label="Amount before GST ($)" name="amount" inputMode="decimal" defaultValue={edited.bill ? String(Number(edited.bill.amount)) : ""} hint={edited.bill ? "Empty takes the bill away." : undefined} required={!edited.bill} />
          <Field label="Bill number" name="number" maxLength={60} defaultValue={edited.bill?.number ?? ""} />
          <Field label="Note" name="note" maxLength={300} defaultValue={edited.bill?.note ?? ""} hint="Such as why it differs" />
        </FormDialog>
      )}
    </>
  );
}
