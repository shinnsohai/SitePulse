"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { reviewDays } from "@/app/admin/timecard-actions";
import { NativeSelect } from "@/components/admin/native-select";
import { ReviewButton, undecidedLate } from "@/components/admin/review";
import { ReviewCell, SignCell, Times } from "@/components/admin/timecard-detail";
import { TimecardViews } from "@/components/admin/timecard-views";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { WorkerDay } from "@/lib/database.types";
import { addDays, formatDate, formatDay } from "@/lib/dates";
import { canReview, FIRST_MONTH, FIRST_MONTH_NAME, seenDays } from "@/lib/timecard";
import { cn } from "@/lib/utils";

const waits = (w: WorkerDay) => !w.approved && canReview(w.day) && !w.reviewed_by_name;
const isBlocked = (w: WorkerDay) => ["open", "waiting", "missed"].includes(w.day.state);
const SHOW = { all: () => true, review: waits, blocked: isBlocked };

/** One day of everyone, to check in one go. */
export function TimecardDays({ date, today, workers }: { date: string; today: string; workers: WorkerDay[] }) {
  const router = useRouter();
  const [find, setFind] = useState("");
  const [show, setShow] = useState<keyof typeof SHOW>("all");
  const words = find.trim().toLowerCase();
  const shown = workers.filter((w) => SHOW[show](w) && [w.worker_name, w.worker_code, w.trade ?? "", w.day.packages ?? ""].some((text) => text.toLowerCase().includes(words)));
  const started = date.slice(0, 7) >= FIRST_MONTH;
  // What is hidden is never included.
  const toReview = started ? shown.filter(waits) : [];
  const blocked = shown.filter(isBlocked).length;
  const href = (day: string) => `/admin/timecards/day?date=${day}`;
  const step = (day: string, Icon: typeof ChevronLeft) => (
    <Link href={href(day)} aria-label={formatDay(day)} className={cn(buttonVariants({ variant: "outline", size: "icon" }))}><Icon aria-hidden /></Link>
  );
  const hours = (n: number | null, digits: number) => n?.toFixed(digits) ?? "";

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Timecards, {formatDate(date)}</h1>
        <div className="flex flex-wrap items-center gap-3">
          <TimecardViews current="day" />
          <div className="flex items-center gap-2">
            {step(addDays(date, -1), ChevronLeft)}
            <Input type="date" aria-label="Day" className="h-10 w-auto" max={today} defaultValue={date} onChange={(e) => e.target.value && e.target.value >= "2020-01-01" && router.push(href(e.target.value))} />
            {date < today ? step(addDays(date, 1), ChevronRight) : <span className="size-9" />}
          </div>
        </div>
      </div>
      <p className="max-w-3xl text-muted-foreground">Everyone&apos;s hours of one day. Marking a day as reviewed locks nothing: if its hours change, it comes back here.</p>
      <section aria-label="Workers of this day" className="rounded-xl border bg-card">
        <div className="flex flex-wrap items-center gap-2 p-4 pb-3">
          <Input type="search" aria-label="Find a worker" placeholder="Find name, ID, trade or package" className="h-10 min-w-48 flex-1" value={find} onChange={(e) => setFind(e.target.value)} />
          <NativeSelect aria-label="Show" className="w-auto" value={show} onChange={(e) => setShow(e.target.value as typeof show)}>
            <option value="all">Everyone</option>
            <option value="review">To review</option>
            <option value="blocked">Not ready</option>
          </NativeSelect>
          <ReviewButton
            disabled={toReview.length === 0} late={undecidedLate(toReview.map((w) => w.day))}
            action={() => reviewDays(Object.fromEntries(toReview.map((w) => [w.id, seenDays([w.day])])))}
            success={`${toReview.length} ${toReview.length === 1 ? "worker" : "workers"} reviewed for ${formatDate(date)}`}
          >
            Mark all reviewed {toReview.length > 0 && toReview.length}
          </ReviewButton>
        </div>
        <p className="px-4 pb-3 text-sm text-muted-foreground" aria-live="polite">
          {shown.length} {shown.length === 1 ? "worker" : "workers"} shown.{" "}
          {!started ? `Timecards start with ${FIRST_MONTH_NAME}. This day can only be looked at.`
            : blocked > 0 ? `${blocked} cannot be reviewed yet: still clocked in, no clock-out, or a correction to decide.` : ""}
        </p>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Worker</TableHead><TableHead>In and out</TableHead><TableHead>Package</TableHead>
              {["NT", "OT", "Bonus", "Other"].map((h) => <TableHead key={h} className="text-right">{h}</TableHead>)}
              <TableHead>Sign</TableHead><TableHead className="pr-4">Review</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((w) => (
              <TableRow key={w.id}>
                <TableCell className="pl-4">
                  <Link href={`/admin/timecards/${w.id}?month=${date.slice(0, 7)}`} className="font-medium underline-offset-4 hover:underline">{w.worker_name}</Link>
                  <span className="block text-sm text-muted-foreground">{[w.worker_code, w.trade].filter(Boolean).join(", ")}</span>
                </TableCell>
                <TableCell>{w.day.records.map((r) => <Times key={r.id} record={r} />)}</TableCell>
                <TableCell className="whitespace-nowrap">{w.day.packages ?? (w.day.leave_kind && (w.day.leave_kind === "MC" ? "MC" : "Leave"))}</TableCell>
                <TableCell className="text-right tabular-nums">{hours(w.day.nt, 1)}</TableCell>
                <TableCell className="text-right tabular-nums">{hours(w.day.ot, 1)}</TableCell>
                <TableCell className="text-right tabular-nums">{hours(w.day.bonus, 2)}</TableCell>
                <TableCell className="max-w-48 text-right tabular-nums whitespace-normal">
                  {hours(w.day.other, 2)}
                  {w.day.other_reason && <span className="block text-xs text-muted-foreground">{w.day.other_reason} ({w.day.other_by})</span>}
                </TableCell>
                <TableCell className="max-w-56 text-sm whitespace-normal"><SignCell day={w.day} /></TableCell>
                <TableCell className="max-w-48 min-w-44 pr-4 text-sm whitespace-normal">
                  <ReviewCell
                    worker={w.id} day={w.day} canChange={started && !w.approved} of={w.worker_name}
                    review={w.reviewed_by_name ? { reviewed_by_name: w.reviewed_by_name, reviewed_at: w.reviewed_at! } : undefined}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {shown.length === 0 && <p className="py-12 text-center text-muted-foreground">{workers.length === 0 ? "Nobody has anything on this day." : "No workers match."}</p>}
      </section>
    </>
  );
}
