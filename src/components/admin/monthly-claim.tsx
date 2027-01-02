"use client";

import Link from "next/link";
import { useState } from "react";
import { MonthStatus } from "@/components/admin/month-status";
import { count, Items, LINK, MonthTop, NoDays, NotCounted, notCounted, Nothing, Tile, Tiles } from "@/components/admin/money-parts";
import { Choice, ExcelDownload } from "@/components/admin/pay-parts";
import { claimTotal, type SheetClaim } from "@/lib/claim-sheets";
import { claimSheets } from "@/lib/claims-excel";
import type { MonthState } from "@/lib/database.types";
import { formatDate, monthName } from "@/lib/dates";
import { countedAmount, shortBy } from "@/lib/month-states";
import { money } from "@/lib/pay";

/** "ABC-02" in the name of a file. */
export const fileName = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 60);
type Props = { month: string; until: string | null; sheets: { id: string; name: string; client: string }[]; claims: SheetClaim[]; /** What is submitted, and its figures of that moment. */ states?: MonthState[]; kept?: SheetClaim[]; sheet: string };

/** What goes to the client for a month, sheet by sheet. */
export function MonthlyClaim({ month, until, sheets, claims, states = [], kept = [], sheet: first }: Props) {
  const [chosen, setChosen] = useState(sheets.some((s) => s.id === first) ? first : (sheets[0]?.id ?? ""));
  const sheet = sheets.find((s) => s.id === chosen);
  const live = claims.find((c) => c.id === chosen);
  const state = states.find((s) => s.sheet_id === chosen);
  const claim = (state && kept.find((c) => c.id === chosen)) ?? live;
  const all = claims.reduce((sum, c) => { const s = states.find((x) => x.sheet_id === c.id); return sum + (s ? countedAmount(s) : claimTotal(c.items)); }, 0);
  return (
    <>
      <MonthTop month={month} path="/admin/claims/monthly" query={chosen && `sheet=${chosen}`}>
        What to claim from a client for {monthName(month)}. {until && `Up to ${formatDate(until)}. `}Hours come from the timecards. A claim that is submitted keeps its figures.
      </MonthTop>
      {sheets.length === 0 ? <Nothing>There are no claim sheets yet. <Link href="/admin/claims/rates" className={LINK}>Add one</Link></Nothing> : !until || !sheet || !claim || !live ? <NoDays month={month} /> : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-64"><Choice label="Claim sheet" value={chosen} onChange={(e) => setChosen(e.target.value)} options={Object.fromEntries(sheets.map((s) => [s.id, s.name]))} /></div>
            <ExcelDownload name={`claim-${fileName(sheet.name)}-${month}`} of="item" count={claim.items.length} disabled={claim.items.length === 0} sheets={() => claimSheets(sheet.name, sheet.client, month, until, claim.items, claim.days)} />
          </div>
          <Tiles>
            <Tile name="This claim sheet" value={money(claimTotal(claim.items))} note={state ? "As submitted, before GST" : "Before GST"} />
            {state?.certified != null && <Tile name="Certified" value={money(Number(state.certified))} note={shortBy(state) > 0 ? `${money(shortBy(state))} less than claimed` : shortBy(state) < 0 ? `${money(-shortBy(state))} more than claimed` : "The same as claimed"} bad={shortBy(state) > 0} />}
            <Tile name="All claim sheets" value={money(all)} note={`${count(sheets.length, "claim sheet")}, before GST${states.some((s) => s.certified !== null) ? ", certified where known" : ""}`} />
          </Tiles>
          <MonthStatus key={chosen} kind="claim" refId={chosen} name={sheet.name} month={month} until={until} state={state} now={claimTotal(live.items)} kept={state ? claimTotal(claim.items) : null} missing={notCounted(live)} />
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
