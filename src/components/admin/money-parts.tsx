"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { MonthLinks } from "@/components/admin/month-links";
import { ViewLinks } from "@/components/admin/view-switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ClaimItem } from "@/lib/claim-sheets";
import { monthName } from "@/lib/dates";
import { money } from "@/lib/pay";
import { cn } from "@/lib/utils";

// What the pages of Money, Claims and Pay have in common, so that they look and work the same.

export const num = (n: number, places = 2) => n.toLocaleString("en-SG", { maximumFractionDigits: places });
export const count = (n: number, one: string) => `${num(n)} ${one}${n === 1 ? "" : "s"}`;
export const LINK = "underline underline-offset-4";

/** The title of a section with its pages. The month that is chosen stays when the page changes. */
export function Section({ title, pages }: { title: string; pages: { label: string; href: string; /** Other pages that belong to it. */ also?: string }[] }) {
  const path = usePathname();
  const month = useSearchParams().get("month");
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="font-heading text-3xl font-semibold">{title}</h1>
      <ViewLinks views={pages.map((p) => ({ label: p.label, href: month ? `${p.href}?month=${encodeURIComponent(month)}` : p.href, current: path === p.href || path === p.also }))} />
    </div>
  );
}

/** What a page is for, and its month. */
export const MonthTop = ({ children, ...month }: { children: ReactNode; month: string; path: string; query?: string }) => (
  <div className="flex flex-wrap items-start justify-between gap-3">
    <p className="max-w-3xl text-muted-foreground">{children}</p>
    <MonthLinks {...month} />
  </div>
);
export const Nothing = ({ children }: { children: ReactNode }) => <p className="rounded-xl border bg-card px-5 py-8 text-center text-muted-foreground">{children}</p>;
export const NoDays = ({ month }: { month: string }) => <Nothing>No day of {monthName(month)} can be shown. The money starts with December 2026, and each day comes in the day after.</Nothing>;

export const Tiles = ({ children }: { children: ReactNode }) => <dl className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(12.5rem,1fr))]">{children}</dl>;
export const Tile = ({ name, value, note, bad }: { name: string; value: string; note?: ReactNode; bad?: boolean }) => (
  <div className="rounded-xl border bg-card p-4">
    <dt className="text-sm text-muted-foreground">{name}</dt>
    <dd className={cn("text-lg font-semibold tabular-nums sm:text-2xl", bad && "text-destructive")}>{value}<span className="block text-xs font-normal text-muted-foreground">{note}</span></dd>
  </div>
);
/** Null: something is missing. */
export const Money = ({ children: n, strong }: { children: number | null; strong?: boolean }) => (
  <TableCell className={cn("text-right tabular-nums", strong && "font-medium", strong && n !== null && n < -0.004 && "text-destructive")}>{n === null ? <span className="text-muted-foreground" aria-label="Missing">–</span> : money(n)}</TableCell>
);
export const Right = ({ children }: { children: ReactNode }) => <TableHead className="text-right">{children}</TableHead>;

/** The same in words, for a question before the month is kept. */
export const notCounted = ({ unsettled, unpriced }: { unsettled: number; unpriced: { role: string; days: number }[] }) => [
  ...(unsettled > 0 ? [`${count(unsettled, "worked day")} without settled hours`] : []),
  ...unpriced.map((u) => `${count(u.days, "worked day")} of ${u.role}, which has no price`),
];
/** What keeps worked days out of a month's money. */
export function NotCounted({ month, unsettled, unpriced, prices }: { month: string; unsettled: number; unpriced: { role: string; days: number }[]; /** The page with the prices. */ prices: string }) {
  if (unsettled === 0 && unpriced.length === 0) return null;
  return (
    <ul aria-label="Not counted" className="max-w-3xl space-y-1 rounded-lg border border-caution bg-card px-4 py-3 text-sm">
      {unsettled > 0 && <li><span className="font-semibold">{num(unsettled)} worked {unsettled === 1 ? "day is" : "days are"} not in this amount,</span> because the hours are not settled. <Link href={`/admin/timecards?month=${month}`} className={LINK}>Settle them in Timecards</Link></li>}
      {unpriced.map((u) => <li key={u.role}><span className="font-semibold">{u.role} has no price here:</span> {num(u.days)} worked {u.days === 1 ? "day" : "days"} not counted. <Link href={prices} className={LINK}>Add a price</Link></li>)}
    </ul>
  );
}

/** Quantity x price, line by line. */
export const Items = ({ items, withOrder }: { items: ClaimItem[]; /** With what was ordered and used. */ withOrder?: boolean }) => (
  <Table>
    <TableHeader><TableRow><TableHead>Item</TableHead><Right>Quantity</Right><Right>Unit price</Right><Right>Amount</Right>{withOrder && <><Right>Ordered</Right><Right>Used so far</Right><Right>Left</Right></>}</TableRow></TableHeader>
    <TableBody>
      {items.map((i) => {
        const left = i.ordered === null || i.used === null ? null : i.ordered - i.used;
        return (
          <TableRow key={i.key}>
            <TableCell><p className="font-medium">{i.name}</p>{i.code && <p className="text-muted-foreground">{i.code}</p>}</TableCell>
            <TableCell className="text-right whitespace-nowrap tabular-nums">{num(i.qty, 4)}<p className="text-muted-foreground">{i.unit}</p></TableCell>
            <TableCell className="text-right tabular-nums">{money(i.price)}</TableCell>
            <TableCell className="text-right font-medium tabular-nums">{money(i.amount)}</TableCell>
            {withOrder && (
              <>
                <TableCell className="text-right tabular-nums">{i.ordered !== null && num(i.ordered)}</TableCell>
                <TableCell className="text-right tabular-nums">{i.used !== null && num(i.used)}</TableCell>
                <TableCell className={cn("text-right tabular-nums", left !== null && left < 0 && "font-medium text-destructive")}>{left !== null && num(left)}</TableCell>
              </>
            )}
          </TableRow>
        );
      })}
    </TableBody>
  </Table>
);
