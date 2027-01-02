"use client";

import { ArrowRight, LoaderCircle, Undo2 } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { CompanyFilter } from "@/components/admin/access";
import { Photo } from "@/components/admin/attendance-table";
import { BAD, GOOD } from "@/components/admin/badge-tones";
import { ExportMenu } from "@/components/admin/export-menu";
import { MultiSelect, named } from "@/components/admin/multi-select";
import { BringBackDialog } from "@/components/admin/record-dialogs";
import { useQuery } from "@/components/admin/use-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { changesTable, clockedWords, differences, hoursMoved, type ChangeFilters as Filters, KINDS } from "@/lib/attendance-changes";
import { recordsHref } from "@/lib/attendance-report";
import type { AttendanceChangeRow } from "@/lib/database.types";
import { formatDateTime } from "@/lib/dates";

const field = "min-w-36 flex-1 space-y-1.5 text-sm font-medium [&>span]:block";
const PAGE = 50;
const TONE = { Added: GOOD, Changed: "bg-secondary", Deleted: BAD, "Brought back": GOOD };
const signed = (hours: number) => `${hours > 0 ? "+" : ""}${hours.toFixed(2)} h`;

export function ChangeFilters({ filters, admins }: { filters: Filters; admins: string[] }) {
  const { current, pending, set } = useQuery();
  const chosen = (key: string) => current.getAll(key).filter(Boolean);
  const searchTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  return (
    <div className="relative flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4">
      <label className={field}>
        <span>Day worked, from</span>
        <Input type="date" className="px-2 text-sm" value={filters.from} onChange={(e) => e.target.value && set({ from: e.target.value, to: e.target.value > filters.to ? e.target.value : filters.to })} />
      </label>
      <label className={field}>
        <span>To</span>
        <Input type="date" className="px-2 text-sm" value={filters.to} onChange={(e) => e.target.value && set({ to: e.target.value, from: e.target.value < filters.from ? e.target.value : filters.from })} />
      </label>
      <MultiSelect label="What" all="All changes" className={field} options={KINDS.map(named)} value={chosen("kind")} onChange={(kind) => set({ kind })} />
      <MultiSelect label="Admin" all="All admins" className={field} options={admins.map(named)} value={chosen("admin")} onChange={(admin) => set({ admin })} />
      <CompanyFilter value={chosen("company")} onChange={(company) => set({ company })} className={field} />
      <label className={field}>
        <span>Search</span>
        <Input
          type="search" placeholder="Worker name or ID" defaultValue={filters.search}
          onChange={(e) => {
            const q = e.target.value;
            clearTimeout(searchTimer.current);
            searchTimer.current = setTimeout(() => set({ q }), 350);
          }}
        />
      </label>
      <label className="flex h-11 items-center gap-2 text-sm font-medium">
        <input type="checkbox" className="size-4 accent-primary" checked={current.get("own") === "yes"} onChange={(e) => set({ own: e.target.checked ? "yes" : "" })} />
        Hide what workers asked for
      </label>
      <LoaderCircle aria-hidden className={`absolute top-3 right-3 size-5 animate-spin transition-opacity ${pending ? "" : "opacity-0"}`} />
    </div>
  );
}

export const ChangesExport = ({ rows }: { rows: AttendanceChangeRow[] }) => (
  <ExportMenu name="attendance-changes" count={rows.length} of="change" sheet="Changes" rows={() => changesTable(rows)} />
);

export function ChangeList({ rows, photos, moved }: { rows: AttendanceChangeRow[]; photos: Record<string, string>; /** All hours added and taken off. */ moved: number }) {
  const [shown, setShown] = useState(PAGE);
  const [back, setBack] = useState<AttendanceChangeRow | null>(null);
  if (rows.length === 0) return <p className="rounded-xl border bg-card py-12 text-center text-muted-foreground">No changes on these days.</p>;
  return (
    <>
      <p role="status">{rows.length.toLocaleString("en-SG")} {rows.length === 1 ? "change" : "changes"}, {signed(moved)} on the clocked hours in all.</p>
      <ol className="divide-y rounded-xl border bg-card">
        {rows.slice(0, shown).map((c) => {
          const hours = hoursMoved(c);
          return (
            <li key={c.id} className="grid gap-x-6 gap-y-2 px-5 py-4 md:grid-cols-[13rem_1fr_auto]">
              <div className="space-y-1 text-sm">
                <p className="font-medium break-words">{c.admin_name}</p>
                <time dateTime={c.at} className="block text-muted-foreground tabular-nums">{formatDateTime(c.at)}</time>
                <Badge variant="outline" className={TONE[c.kind]}>{c.kind}</Badge>
                {c.asked && <p className="text-muted-foreground">The worker asked for it</p>}
              </div>
              <div className="min-w-0 space-y-1 text-sm break-words">
                <p>
                  <Link href={recordsHref("", { from: c.old_day && c.old_day < c.day ? c.old_day : c.day, to: c.old_day && c.old_day > c.day ? c.old_day : c.day, q: c.worker_code })} className="text-base font-medium underline-offset-4 hover:underline">{c.worker_name}</Link>{" "}
                  <span className="text-muted-foreground">{c.worker_code}</span>
                </p>
                <p className="text-muted-foreground">{clockedWords((c.after ?? c.before)!)}</p>
                {c.before && c.after && (
                  <dl className="space-y-0.5">
                    {differences(c.before, c.after).map(([what, from, to]) => (
                      <div key={what} className="flex flex-wrap items-center gap-x-2">
                        <dt className="w-20 text-muted-foreground">{what}</dt>
                        <dd className="flex flex-wrap items-center gap-x-2"><del className="text-muted-foreground">{from}</del> <ArrowRight aria-label="to" className="size-3.5" /> <ins className="font-medium no-underline">{to}</ins></dd>
                      </div>
                    ))}
                  </dl>
                )}
                {c.reason && <p>Reason: {c.reason}</p>}
                {c.undone_at && <p className="text-muted-foreground">Brought back {formatDateTime(c.undone_at)}.</p>}
              </div>
              <div className="flex items-start gap-3 md:justify-end">
                {c.photo_in && <Photo src={photos[c.photo_in]} alt="Photo at clock in" className="size-12 rounded-lg" />}
                {c.photo_out && <Photo src={photos[c.photo_out]} alt="Photo at clock out" className="size-12 rounded-lg" />}
                <p className="w-20 text-right font-semibold tabular-nums">{hours === 0 ? "–" : signed(hours)}</p>
                {c.kind === "Deleted" && !c.undone_at && (
                  <Button variant="outline" size="sm" aria-label={`Bring back the clocking of ${c.worker_name}`} onClick={() => setBack(c)}><Undo2 aria-hidden /> Bring back</Button>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {rows.length > shown && <Button variant="outline" onClick={() => setShown(shown + PAGE)}>Show more ({rows.length - shown})</Button>}
      {back && <BringBackDialog change={back} onClose={() => setBack(null)} />}
    </>
  );
}
