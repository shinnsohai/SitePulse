"use client";

import Link from "next/link";
import { useState } from "react";
import { count, Items, LINK, MonthTop, NoDays, NotCounted, Nothing, Tile, Tiles } from "@/components/admin/money-parts";
import { Choice, ExcelDownload } from "@/components/admin/pay-parts";
import { claimTotal, type SheetClaim } from "@/lib/claim-sheets";
import { claimSheets } from "@/lib/claims-excel";
import { formatDate, monthName } from "@/lib/dates";
import { money } from "@/lib/pay";

/** "ABC-02" in the name of a file. */
export const fileName = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 60);
type Props = { month: string; until: string | null; sheets: { id: string; name: string; client: string }[]; claims: SheetClaim[]; sheet: string };

/** What goes to the client for a month, sheet by sheet. */
export function MonthlyClaim({ month, until, sheets, claims, sheet: first }: Props) {
  const [chosen, setChosen] = useState(sheets.some((s) => s.id === first) ? first : (sheets[0]?.id ?? ""));
  const sheet = sheets.find((s) => s.id === chosen);
  const claim = claims.find((c) => c.id === chosen);
  return (
    <>
      <MonthTop month={month} path="/admin/claims/monthly" query={chosen && `sheet=${chosen}`}>
        What to claim from a client for {monthName(month)}. {until && `Up to ${formatDate(until)}. `}Hours come from the timecards and can still change until a month is approved.
      </MonthTop>
      {sheets.length === 0 ? <Nothing>There are no claim sheets yet. <Link href="/admin/claims/rates" className={LINK}>Add one</Link></Nothing> : !until || !sheet || !claim ? <NoDays month={month} /> : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-64"><Choice label="Claim sheet" value={chosen} onChange={(e) => setChosen(e.target.value)} options={Object.fromEntries(sheets.map((s) => [s.id, s.name]))} /></div>
            <ExcelDownload name={`claim-${fileName(sheet.name)}-${month}`} of="item" count={claim.items.length} disabled={claim.items.length === 0} sheets={() => claimSheets(sheet.name, sheet.client, month, until, claim.items, claim.days)} />
          </div>
          <Tiles>
            <Tile name="This claim sheet" value={money(claimTotal(claim.items))} note="Before GST" />
            <Tile name="All claim sheets" value={money(claims.reduce((sum, c) => sum + claimTotal(c.items), 0))} note={`${count(sheets.length, "claim sheet")}, before GST`} />
          </Tiles>
          <NotCounted month={month} unsettled={claim.unsettled} unpriced={claim.unpriced} prices="/admin/claims/rates" />
          <section aria-label={sheet.name} className="rounded-xl border bg-card">
            <div className="p-5"><h2 className="text-lg font-semibold">{sheet.name}</h2><p className="text-sm text-muted-foreground">{sheet.client}</p></div>
            {claim.items.length === 0 ? <p className="border-t px-5 py-8 text-center text-muted-foreground">This sheet has no prices for {monthName(month)}.</p> : <Items items={claim.items} withOrder />}
          </section>
          <p className="max-w-3xl text-sm text-muted-foreground">&ldquo;Used so far&rdquo; counts every month up to this one, and what you entered as used before Site Pulse. The Excel file also lists each worker&apos;s days. It has no pay or cost in it, so it can go to the client.</p>
        </>
      )}
    </>
  );
}
