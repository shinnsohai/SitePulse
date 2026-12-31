"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { NO_TRADE } from "@/lib/attendance-report";
import { formatDay, formatTime } from "@/lib/dates";
import { GROUPS, type GroupKey, LOOK_BACK_DAYS, type NotClockedIn } from "@/lib/not-clocked-in";
import { cn } from "@/lib/utils";

const NO_PACKAGE = "No package";
const codesOf = (w: NotClockedIn) => (w.packages.length > 0 ? w.packages : [NO_PACKAGE]);
const FOCUS = "outline-none focus-visible:ring-3 focus-visible:ring-ring";

/** Who has no record on a day: how many of each kind, how many of each package, and their names. */
export function NotClockedInList({ workers, expected }: { workers: NotClockedIn[]; /** Everyone who matches the filters, clocked in or not. */ expected: number }) {
  const [group, setGroup] = useState<GroupKey>("yet");
  const [code, setCode] = useState<string | null>(null);
  const inGroup = workers.filter(GROUPS[group].has);
  const perPackage = [...new Set(inGroup.flatMap(codesOf))].sort().map((c) => ({ code: c, count: inGroup.filter((w) => codesOf(w).includes(c)).length }));
  // The package may have nobody left after a refresh or in another group.
  const picked = perPackage.some((p) => p.code === code) ? code : null;
  const shown = picked ? inGroup.filter((w) => codesOf(w).includes(picked)) : inGroup;

  return (
    <>
      <div role="group" aria-label="Who to show" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {(Object.keys(GROUPS) as GroupKey[]).map((key) => (
          <button
            key={key} type="button" aria-pressed={group === key} onClick={() => setGroup(key)}
            className={cn("rounded-xl border bg-card p-4 text-left transition-colors hover:bg-muted", FOCUS, group === key && "border-foreground ring-1 ring-foreground")}
          >
            <span className="block text-sm font-medium">{GROUPS[key].label}</span>{" "}
            <span className="mt-1 block font-heading text-3xl font-semibold tabular-nums">{workers.filter(GROUPS[key].has).length}</span>
          </button>
        ))}
      </div>
      <section aria-label="Workers without a clock-in" className="overflow-hidden rounded-xl border bg-card">
        <div className="space-y-3 p-4">
          <p aria-live="polite">
            <strong className="font-semibold">{shown.length} {shown.length === 1 ? "worker" : "workers"}</strong> <span className="text-muted-foreground">of {expected} active{picked && `, in ${picked}`}</span>
          </p>
          {perPackage.length > 1 && (
            <div role="group" aria-label="Package" className="flex flex-wrap gap-2">
              {perPackage.map((p) => (
                <button
                  key={p.code} type="button" aria-pressed={picked === p.code} onClick={() => setCode(picked === p.code ? null : p.code)}
                  className={cn("h-9 rounded-full border px-3 text-sm font-medium transition-colors", FOCUS, picked === p.code ? "bg-primary text-primary-foreground" : "hover:bg-muted")}
                >
                  {p.code} <span className="tabular-nums">{p.count}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        {shown.length === 0 ? (
          <p className="border-t py-12 text-center text-muted-foreground">Nobody here.</p>
        ) : (
          <Table className="border-t">
            <TableHeader>
              <TableRow><TableHead className="pl-4">Worker</TableHead><TableHead>Trade</TableHead><TableHead>Packages</TableHead><TableHead className="pr-4">Last clocked in</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((w) => (
                <TableRow key={w.id}>
                  <TableCell className="pl-4">
                    <Link href={`/admin/workers?q=${encodeURIComponent(w.worker_code)}`} className="block font-medium underline-offset-4 hover:underline">{w.full_name}</Link>
                    <span className="text-sm text-muted-foreground">{w.worker_code}</span> {w.leave && <Badge variant="outline">{w.leave}</Badge>}
                  </TableCell>
                  <TableCell>{w.trade ?? <span className="text-muted-foreground">{NO_TRADE}</span>}</TableCell>
                  <TableCell>{w.packages.join(", ")}</TableCell>
                  <TableCell className="pr-4"><Last record={w.last} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
    </>
  );
}

function Last({ record: r }: { record: NotClockedIn["last"] }) {
  if (!r) return <span className="text-muted-foreground">Not in the last {LOOK_BACK_DAYS} days</span>;
  return (
    <>
      <span className="block">{formatDay(r.attendance_date)}, {r.shift}</span>
      <span className="block text-sm text-muted-foreground">
        {r.package_code}, {formatTime(r.clock_in_at)} {r.clock_out_at ? `to ${formatTime(r.clock_out_at)}` : r.missed_clock_out ? "with no clock-out" : "and still clocked in"}
      </span>
    </>
  );
}
