"use client";

import Link from "next/link";
import { useState } from "react";
import { MonthLinks } from "@/components/admin/month-links";
import { Choice, ExcelDownload } from "@/components/admin/pay-parts";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ClaimItem } from "@/lib/claim-sheets";
import type { SheetClaim } from "@/lib/claims-data";
import { claimSheets } from "@/lib/claims-excel";
import { formatDate, monthName } from "@/lib/dates";
import { money } from "@/lib/pay";
import { cn } from "@/lib/utils";

const num = (n: number, places = 2) => n.toLocaleString("en-SG", { maximumFractionDigits: places });
/** "ABC-02" in the name of a file. */
const fileName = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 60);
type Props = { month: string; until: string | null; sheets: { id: string; name: string; client: string }[]; claims: SheetClaim[]; sheet: string };

/** What goes to the client for a month, sheet by sheet. */
export function MonthlyClaim({ month, until, sheets, claims, sheet: first }: Props) {
  const [chosen, setChosen] = useState(sheets.some((s) => s.id === first) ? first : (sheets[0]?.id ?? ""));
  const sheet = sheets.find((s) => s.id === chosen);
  const claim = claims.find((c) => c.id === chosen);
  const total = claim?.items.reduce((sum, i) => sum + i.amount, 0) ?? 0;
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-3xl text-muted-foreground">What to claim from a client for {monthName(month)}. {until && `Up to ${formatDate(until)}. `}Hours come from the timecards and can still change until a month is approved.</p>
        <MonthLinks month={month} path="/admin/claims/monthly" query={chosen && `sheet=${chosen}`} />
      </div>
      {sheets.length === 0 ? <p className="rounded-xl border bg-card px-5 py-8 text-center text-muted-foreground">There are no claim sheets yet. <Link href="/admin/claims/rates" className="underline underline-offset-4">Add one</Link></p>
        : !until || !sheet || !claim ? <p className="rounded-xl border bg-card px-5 py-8 text-center text-muted-foreground">No day of {monthName(month)} can be claimed. Claims start with December 2026, and each day comes in the day after.</p> : (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-64"><Choice label="Claim sheet" value={chosen} onChange={(e) => setChosen(e.target.value)} options={Object.fromEntries(sheets.map((s) => [s.id, s.name]))} /></div>
              <ExcelDownload name={`claim-${fileName(sheet.name)}-${month}`} of="item" count={claim.items.length} disabled={claim.items.length === 0} sheets={() => claimSheets(sheet.name, sheet.client, month, until, claim.items, claim.days)} />
            </div>
            {(claim.unsettled > 0 || claim.unpriced.length > 0) && (
              <ul aria-label="Not in this claim" className="max-w-3xl space-y-1 rounded-lg border border-caution bg-card px-4 py-3 text-sm">
                {claim.unsettled > 0 && <li><span className="font-semibold">{num(claim.unsettled)} worked {claim.unsettled === 1 ? "day is" : "days are"} not in this claim,</span> because the hours are not settled. <Link href={`/admin/timecards?month=${month}`} className="underline underline-offset-4">Settle them in Timecards</Link></li>}
                {claim.unpriced.map((u) => <li key={u.role}><span className="font-semibold">{u.role} has no price on this sheet:</span> {num(u.days)} worked {u.days === 1 ? "day" : "days"} not claimed. <Link href="/admin/claims/rates" className="underline underline-offset-4">Add a price</Link></li>)}
              </ul>
            )}
            <section aria-label={sheet.name} className="rounded-xl border bg-card">
              <div className="flex flex-wrap items-baseline justify-between gap-3 p-5">
                <div><h2 className="text-lg font-semibold">{sheet.name}</h2><p className="text-sm text-muted-foreground">{sheet.client}</p></div>
                <p className="text-2xl font-semibold tabular-nums">{money(total)} <span className="text-sm font-normal text-muted-foreground">before GST</span></p>
              </div>
              {claim.items.length === 0 ? <p className="border-t px-5 py-8 text-center text-muted-foreground">This sheet has no prices for {monthName(month)}.</p> : <Items items={claim.items} />}
            </section>
            <p className="max-w-3xl text-sm text-muted-foreground">&ldquo;Used so far&rdquo; counts every month up to this one, and what you entered as used before Site Pulse. The Excel file also lists each worker&apos;s days. It has no pay or cost in it, so it can go to the client.</p>
          </>
        )}
    </>
  );
}

const Items = ({ items }: { items: ClaimItem[] }) => (
  <Table>
    <TableHeader><TableRow><TableHead>Item</TableHead><TableHead className="text-right">Quantity</TableHead><TableHead className="text-right">Unit price</TableHead><TableHead className="text-right">Amount</TableHead><TableHead className="text-right">Ordered</TableHead><TableHead className="text-right">Used so far</TableHead><TableHead className="text-right">Left</TableHead></TableRow></TableHeader>
    <TableBody>
      {items.map((i) => {
        const left = i.ordered === null || i.used === null ? null : i.ordered - i.used;
        return (
          <TableRow key={i.key}>
            <TableCell><p className="font-medium">{i.name}</p>{i.code && <p className="text-muted-foreground">{i.code}</p>}</TableCell>
            <TableCell className="text-right whitespace-nowrap tabular-nums">{num(i.qty, 4)}<p className="text-muted-foreground">{i.unit}</p></TableCell>
            <TableCell className="text-right tabular-nums">{money(i.price)}</TableCell>
            <TableCell className="text-right font-medium tabular-nums">{money(i.amount)}</TableCell>
            <TableCell className="text-right tabular-nums">{i.ordered !== null && num(i.ordered)}</TableCell>
            <TableCell className="text-right tabular-nums">{i.used !== null && num(i.used)}</TableCell>
            <TableCell className={cn("text-right tabular-nums", left !== null && left < 0 && "font-medium text-destructive")}>{left !== null && num(left)}</TableCell>
          </TableRow>
        );
      })}
    </TableBody>
  </Table>
);
