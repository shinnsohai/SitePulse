"use client";

import { ArrowRight, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { FIX } from "@/components/admin/cost-report";
import { MoneyChart } from "@/components/admin/money-chart";
import { count, LINK, Money, MonthTop, NoDays, num, Right, Tile, Tiles } from "@/components/admin/money-parts";
import { Download, ExcelDownload } from "@/components/admin/pay-parts";
import { officeFile } from "@/app/admin/month-actions";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PROBLEMS, type Total } from "@/lib/claims";
import { dashboardSheets } from "@/lib/claims-excel";
import { formatDate, sgDate } from "@/lib/dates";
import { bossPdf } from "@/lib/boss-pdf";
import { marginShare, MONEY_GROUPS, type MoneyGroup, type MoneyMonth, type MonthSteps, shortfall, stepCounts } from "@/lib/money";
import { money } from "@/lib/pay";
import { cn } from "@/lib/utils";

type Props = {
  month: string;
  until: string | null;
  now: MoneyMonth | null;
  /** The same days of the month before. */
  before: { until: string; total: Total } | null;
  /** Where the claims, the pay and the subcontractors are. */
  steps?: MonthSteps | null;
  /** Active packages without a claim sheet. */
  noSheet: string[];
  /** Subcontractors whose bill is not entered, once the month is over. */
  noBill: string[];
};
const NAMES: Record<MoneyGroup, string> = { client: "Client", package: "Package", company: "Worker's company", worker: "Worker" };
const SHOWN = 20;

/** The month's money at a glance. Every number opens the days behind it. */
export function MoneyDashboard({ month, until, now, before, steps, noSheet, noBill }: Props) {
  const [group, setGroup] = useState<MoneyGroup>("client");
  const [all, setAll] = useState(false);
  const days = (more: Record<string, string> = {}) => `/admin/money/days?${new URLSearchParams({ month, ...more })}`;
  const top = (
    <MonthTop month={month} path="/admin/money">
      What is claimed from clients, what the workers cost, and what is left. {until && `Up to ${formatDate(until)}. `}Before GST.
    </MonthTop>
  );
  if (!now || !until) return <>{top}<NoDays month={month} /></>;
  const { total: t } = now;
  const list = now.by[group];
  const was = (key: "claimed" | "pay" | "sub" | "cost" | "difference") => (before ? `${money(before.total[key])} last month` : undefined);
  const problems: ReactNode[] = [
    ...now.missing.map(({ problem: p, rows }) => <><Link href={days({ problem: p })} className={LINK}>{PROBLEMS[p]}: {count(rows, "row")}</Link>. <Link href={p === "hours" ? `${FIX[p][0]}?month=${month}` : FIX[p][0]} className={LINK}>{FIX[p][1]}</Link></>),
    ...(noSheet.length > 0 ? [<>{noSheet.length === 1 ? "Package" : "Packages"} without a claim sheet: {noSheet.join(", ")}. <Link href="/admin/claims/rates" className={LINK}>Choose the claim sheet</Link></>] : []),
    ...(noBill.length > 0 ? [<>No bill entered yet: {noBill.join(", ")}. <Link href={`/admin/pay/subcontractors?month=${month}`} className={LINK}>Enter the bill</Link></>] : []),
  ];
  const short = steps ? shortfall(steps.claims) : 0;
  return (
    <>
      {top}
      {steps && (
        <div className="flex flex-wrap gap-2">
          <Download
            name={`money-report-${month}`} ending="pdf" count={t.workers} of="worker"
            make={async () => new Blob([(await bossPdf({
              month, until, now, before, steps, today: sgDate(new Date()),
              missing: [...(noSheet.length > 0 ? [`packages without a claim sheet: ${noSheet.join(", ")}`] : []), ...(noBill.length > 0 ? [`no bill yet from ${noBill.join(", ")}`] : [])],
            })) as BlobPart], { type: "application/pdf" })}
          >
            Short report (PDF)
          </Download>
          <ExcelDownload label="Office file (Excel)" name={`office-${month}`} of="worker" count={t.workers} sheets={async () => { const file = await officeFile(month); if (!file.ok) throw new Error(file.error); return file.data; }} />
        </div>
      )}
      <Tiles>
        <Tile name="Claimed" value={money(t.claimed)} note={was("claimed")} />
        <Tile name="Own workers' pay" value={money(t.pay)} note={was("pay")} />
        <Tile name="Subcontractors" value={money(t.sub)} note={was("sub")} />
        <Tile name="Company cost" value={money(t.cost)} note={was("cost")} />
        <Tile name={`Margin${t.missing > 0 ? ", not complete" : ""}`} value={money(t.difference)} note={[marginShare(t) && `${marginShare(t)} of the claim`, was("difference")].filter(Boolean).join(". ")} bad={t.difference < 0} />
      </Tiles>
      {before && <p className="text-sm text-muted-foreground">Last month is up to {formatDate(before.until)}{before.total.missing > 0 && `, without ${count(before.total.missing, "row")} that ${before.total.missing === 1 ? "misses" : "miss"} something`}.</p>}

      {steps && (
        <section aria-label="Status" className="rounded-xl border bg-card p-5 text-sm">
          <h2 className="mb-2 text-lg font-semibold">Status of the month</h2>
          <ul className="divide-y">
            {([
              ["Claims", stepCounts(steps.claims) || "Nothing to claim yet", "/admin/claims/monthly", short > 0 ? `The clients certified ${money(short)} less than was claimed` : short < 0 ? `The clients certified ${money(-short)} more than was claimed` : null],
              ["Own workers' pay", steps.pay.status, "/admin/pay/month", null],
              ["Subcontractors", stepCounts(steps.subs) || "Nothing to pay yet", "/admin/pay/subcontractors", null],
            ] as const).map(([name, status, href, note]) => (
              <li key={name} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
                <Link href={`${href}?month=${month}`} className="inline-flex items-center gap-1.5 font-medium underline-offset-4 hover:underline">{name} <ArrowRight aria-hidden className="size-4" /></Link>
                <span className="text-right">{status}{note && <span className="block text-muted-foreground">{note}</span>}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {problems.length > 0 && (
        <section aria-label="What is missing" className="space-y-2 rounded-xl border border-caution bg-card p-4 text-sm">
          <h2 className="flex items-center gap-2 font-semibold"><TriangleAlert aria-hidden className="size-4 shrink-0" /> What is missing</h2>
          {t.missing > 0 && <p>{count(t.missing, "row")} {t.missing === 1 ? "is" : "are"} left out of the money above, both the claim and the cost, so they can be lower than on the Claims and Pay pages. A row is one worker at one place on one day.</p>}
          <ul className="list-disc space-y-1 pl-5">{problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
        </section>
      )}

      <section aria-label="Day by day" className="rounded-xl border bg-card p-5">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-lg font-semibold">Claimed and costs, day by day</h2><Link href={days()} className={cn(LINK, "text-sm")}>See every worker and day</Link></div>
        <MoneyChart days={now.days} />
        <p className="mt-2 text-xs text-muted-foreground">Without fixed monthly charges.</p>
      </section>

      <section aria-label="Margin" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="Add up by" className="flex flex-wrap gap-1 rounded-3xl border bg-card p-1">
            {MONEY_GROUPS.map((g) => (
              <button
                key={g} type="button" aria-pressed={group === g} onClick={() => { setGroup(g); setAll(false); }}
                className={cn("h-9 rounded-full px-4 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring", group === g ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground")}
              >
                {NAMES[g]}
              </button>
            ))}
          </div>
          <ExcelDownload name={`money-${month}`} of="worker" count={t.workers} sheets={() => dashboardSheets(MONEY_GROUPS.map((g) => [NAMES[g], now.by[g]]), t)} />
        </div>
        <div className="rounded-xl border bg-card">
          <Table>
            <TableHeader><TableRow><TableHead>{NAMES[group]}</TableHead><Right>Claimed</Right><Right>Workers&apos; pay</Right><Right>Subcontractors</Right><Right>Company cost</Right><Right>Margin</Right></TableRow></TableHeader>
            <TableBody>
              {(all ? list : list.slice(0, SHOWN)).map((x) => (
                <TableRow key={x.name}>
                  <TableCell>
                    <Link href={days({ [group === "worker" ? "q" : group]: x.name })} className="font-medium underline-offset-4 hover:underline">{x.name}</Link>
                    {x.missing > 0 && <p className="text-muted-foreground">{count(x.missing, "row")} left out</p>}
                  </TableCell>
                  <Money>{x.claimed}</Money><Money>{x.pay}</Money><Money>{x.sub}</Money><Money>{x.cost}</Money>
                  <TableCell className={cn("text-right font-medium tabular-nums", x.difference < -0.004 && "text-destructive")}>{money(x.difference)}<p className="font-normal text-muted-foreground">{marginShare(x)}</p></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {list.length === 0 && <p className="px-5 py-8 text-center text-muted-foreground">Nothing to show.</p>}
          {!all && list.length > SHOWN && <div className="border-t p-3 text-center"><Button variant="outline" onClick={() => setAll(true)}>Show all {num(list.length)}</Button></div>}
        </div>
        <p className="text-sm text-muted-foreground">The lowest margin comes first. Levy, dormitory and insurance come from the cost groups, or from the worker&apos;s own amounts under Workers&apos; pay. The company&apos;s CPF counts once it is entered under Monthly pay.</p>
      </section>
    </>
  );
}
