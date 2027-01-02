"use client";

import { ArrowLeft, CalendarCheck, CircleCheck, GraduationCap, LockOpen, Pencil, Signature } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { recordExport } from "@/app/admin/log-actions";
import { adjustTimecard, approveTimecards, cancelEarlyClosing, correctTimes, decideLate, loadTimecardSheets, reopenTimecard, reviewDays, signOnBehalf, undoReview } from "@/app/admin/timecard-actions";
import { DayMarksDialog } from "@/components/admin/day-marks";
import { EarlyClosingDialog, earlyWords } from "@/components/admin/early-closing";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { ReviewButton, undecidedLate } from "@/components/admin/review";
import { MonthLinks } from "@/components/admin/month-links";
import { ExtraHours, StateBadge, Warning } from "@/components/admin/timecard-state";
import { useAction } from "@/components/admin/use-action";
import { TimecardSheet } from "@/components/timecard-sheets";
import { recordsHref } from "@/lib/attendance-report";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { DayMark, PublicHoliday, Timecard, TimecardApproval, TimecardDay, TimecardEarlyClosing, TimecardRecord, TimecardReview, TimecardSign } from "@/lib/database.types";
import { formatDateTime, formatDay, formatTime } from "@/lib/dates";
import { monthDays } from "@/lib/month-grid";
import { countedOut, canReview, FIRST_MONTH, FIRST_MONTH_NAME, seenDays, toSign } from "@/lib/timecard";
import { cn } from "@/lib/utils";

type Props = {
  card: Timecard;
  /** YYYY-MM */
  month: string;
  today: string;
  holidays: PublicHoliday[];
  isSuper: boolean;
  /** The admin has drawn their own e-sign. */
  hasSignature: boolean;
  /** Every signing, newest first. */
  signs: TimecardSign[];
  /** Every review, newest first. */
  reviews: TimecardReview[];
  approvals: TimecardApproval[];
  closings: TimecardEarlyClosing[];
  /** Course and downtime days. */
  marks?: DayMark[];
};
type Open =
  | { name: "behalf" | "approve" | "reopen" | "early" }
  | { name: "mark"; day: string; marked: boolean }
  | { name: "other"; day: string; now: TimecardDay | undefined }
  | { name: "times"; day: string; record: TimecardRecord }
  | { name: "late"; day: string; record: TimecardRecord }
  | null;

const fixed = (hours: number | null | undefined, digits: number) => (hours === null || hours === undefined ? "" : hours.toFixed(digits));
const REASON = { label: "Reason", name: "reason", required: true, maxLength: 300, hint: "The worker sees this before signing." };

export function TimecardDetail({ card, month, today, holidays, isSuper, hasSignature, signs, reviews, approvals, closings, marks = [] }: Props) {
  const { pending, run } = useAction();
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const byDay = new Map(card.days.map((d) => [d.day, d]));
  const waiting = toSign(card.days);
  const canChange = card.state !== "approved" && month >= FIRST_MONTH;
  const canApprove = card.state === "ready" || card.state === "worker";
  const isOver = month < today.slice(0, 7);
  const pastClosings = closings.filter((c) => c.cancelled_at);
  const old = signs.filter((s) => byDay.get(s.day)?.content !== s.content);
  // Only the newest review of a day counts, and only while the hours are the same.
  const newest = new Map(reviews.toReversed().map((r) => [r.day, r]));
  const reviewOf = (d: TimecardDay) => {
    const r = newest.get(d.day);
    return r && !r.undone_at && r.content === d.content ? r : undefined;
  };
  const toReview = canChange ? card.days.filter((d) => canReview(d) && !reviewOf(d)) : [];
  const oldReviews = reviews.filter((r) => r.undone_at || byDay.get(r.day)?.content !== r.content);
  const reopened = approvals.filter((a) => a.reopened_at);

  return (
    <>
      <Link href={`/admin/timecards?month=${month}`} className="inline-flex items-center gap-2 text-sm font-medium underline-offset-4 hover:underline"><ArrowLeft aria-hidden className="size-4" /> All timecards</Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-heading text-3xl font-semibold">{card.worker_name}</h1>
          <p className="text-muted-foreground">{[card.worker_code, card.trade, card.payout_company && `paid by ${card.payout_company}`].filter(Boolean).join(", ")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Link href={recordsHref("", { from: `${month}-01`, to: monthDays(month).at(-1)!, q: card.worker_code })} className={cn(buttonVariants({ variant: "outline" }))}>Clock records</Link>
          <MonthLinks month={month} path={`/admin/timecards/${card.id}`} />
        </div>
      </div>

      <Card>
        <CardContent className="space-y-4">
          <dl className="grid grid-cols-3 gap-x-4 gap-y-3 sm:grid-cols-6">
            {([["NT", card.nt.toFixed(1)], ["OT", card.ot.toFixed(1)], ["Bonus", card.bonus.toFixed(2)], ["Other", card.other.toFixed(2)], ["Days recorded", card.days_recorded], ["Over 8 a day", <ExtraHours key="x" card={card} />]] as const).map(([label, value]) => (
              <div key={label}><dt className="text-sm text-muted-foreground">{label}</dt><dd className="font-heading text-2xl font-semibold tabular-nums">{value}</dd></div>
            ))}
          </dl>
          <div className="flex flex-wrap items-center gap-3 border-t pt-4">
            <StateBadge state={card.state} />
            <p className="min-w-0 flex-1 text-sm text-muted-foreground">
              {card.approved_at ? `Approved by ${card.admin_name}, ${formatDateTime(card.approved_at)}. Nothing in this month can change.` : card.worker_signed_at ? `The worker signed the month on ${formatDateTime(card.worker_signed_at)}.` : month < FIRST_MONTH ? `You can look at these hours, but signing starts with ${FIRST_MONTH_NAME}.` : ""}
            </p>
            {toReview.length > 0 && (
              <ReviewButton
                late={undecidedLate(toReview)} action={() => reviewDays({ [card.id]: seenDays(toReview) })}
                success={`${toReview.length} ${toReview.length === 1 ? "day" : "days"} reviewed`}
              >
                Mark all reviewed {toReview.length}
              </ReviewButton>
            )}
            {canChange && waiting.length > 0 && <Button variant="outline" disabled={!hasSignature} onClick={() => setOpen({ name: "behalf" })}><Signature aria-hidden /> Sign for the worker</Button>}
            {canChange && !isOver && (
              <Button variant="outline" onClick={() => setOpen({ name: "early" })}><CalendarCheck aria-hidden /> {card.early_last_day ? "Change early closing" : "Close early"}</Button>
            )}
            {canApprove && <Button disabled={!hasSignature} onClick={() => setOpen({ name: "approve" })}><CircleCheck aria-hidden /> Approve</Button>}
            {card.state === "approved" && isSuper && <Button variant="outline" onClick={() => setOpen({ name: "reopen" })}><LockOpen aria-hidden /> Open again</Button>}
          </div>
          {card.early_last_day && (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span><strong className="font-semibold">Closed early by {card.early_by}.</strong> {earlyWords(card)}.</span>
              {canChange && !isOver && (
                <Button variant="link" className="h-auto p-0" disabled={pending} onClick={() => run(() => cancelEarlyClosing(card.id, month), "The month runs to its end again")}>Undo early closing</Button>
              )}
            </p>
          )}
          {!hasSignature && canChange && (
            <p className="text-sm">You have no e-sign yet, so you cannot approve or sign. <Link href="/admin/account" className="font-medium underline underline-offset-4">Draw it in My account</Link>.</p>
          )}
        </CardContent>
      </Card>

      <section aria-label="Days" className="rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Day</TableHead><TableHead>In and out</TableHead><TableHead>Package</TableHead>
              {["NT", "OT", "Bonus", "Other"].map((h) => <TableHead key={h} className="text-right">{h}</TableHead>)}
              <TableHead>Sign</TableHead><TableHead>Review</TableHead><TableHead className="pr-4"><span className="sr-only">Change</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {monthDays(month).map((date) => {
              const d = byDay.get(date);
              const holiday = holidays.find((h) => h.day === date);
              const mark = marks.find((m) => m.day === date);
              const weekday = formatDay(date).slice(0, 3);
              return (
                <TableRow key={date} className={cn(holiday || weekday === "Sun" ? "bg-[#ffc7ce]/35 hover:bg-[#ffc7ce]/50" : weekday === "Sat" && "bg-[#ffeb9c]/35 hover:bg-[#ffeb9c]/50")}>
                  <TableCell className="pl-4 whitespace-nowrap">
                    <span className="font-medium">{formatDay(date)}</span>
                    {holiday && <span className="block text-xs">{holiday.name}</span>}
                  </TableCell>
                  <TableCell>{d?.records.map((r) => <Times key={r.id} record={r} />)}</TableCell>
                  <TableCell className="whitespace-nowrap">{d?.packages ?? mark?.kind ?? (d?.leave_kind && (d.leave_kind === "MC" ? "MC" : "Leave"))}{!d?.packages && mark?.note && <span className="block max-w-48 text-xs whitespace-normal text-muted-foreground">{mark.note}</span>}</TableCell>
                  <TableCell className="text-right tabular-nums">{fixed(d?.nt, 1)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fixed(d?.ot, 1)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fixed(d?.bonus, 2)}</TableCell>
                  <TableCell className="max-w-48 text-right tabular-nums whitespace-normal">
                    {fixed(d?.other, 2)}
                    {d?.other_reason && <span className="block text-xs text-muted-foreground">{d.other_reason} ({d.other_by})</span>}
                  </TableCell>
                  <TableCell className="max-w-56 text-sm whitespace-normal">{d && <SignCell day={d} />}</TableCell>
                  <TableCell className="max-w-48 min-w-44 text-sm whitespace-normal">
                    {d && <ReviewCell worker={card.id} day={d} review={reviewOf(d)} canChange={canChange} of={formatDay(date)} />}
                  </TableCell>
                  <TableCell className="space-x-2 pr-4 text-right whitespace-nowrap">
                    {canChange && d?.records.map((r) => (
                      <span key={r.id} className="space-x-2">
                        {r.late_minutes !== null && r.late_accepted === null && <Button size="sm" variant="outline" onClick={() => setOpen({ name: "late", day: date, record: r })}>Decide late</Button>}
                        {d.state !== "open" && d.state !== "waiting" && (
                          <Button size="sm" variant="outline" aria-label={`Correct the times of ${formatDay(date)}, ${formatTime(r.in)}`} onClick={() => setOpen({ name: "times", day: date, record: r })}><Pencil aria-hidden /> Times</Button>
                        )}
                      </span>
                    ))}
                    {canChange && !d?.records.length && <Button size="sm" variant="outline" aria-label={`Course or downtime on ${formatDay(date)}`} onClick={() => setOpen({ name: "mark", day: date, marked: mark !== undefined })}><GraduationCap aria-hidden /> Course</Button>}
                    {canChange && date <= today && <Button size="sm" variant="outline" aria-label={`Change Other of ${formatDay(date)}`} onClick={() => setOpen({ name: "other", day: date, now: d })}><Pencil aria-hidden /> Other</Button>}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </section>

      <Card>
        <CardHeader><CardTitle className="text-lg font-semibold">Monthly Timesheet</CardTitle></CardHeader>
        <CardContent>
          <TimecardSheet
            load={() => loadTimecardSheets(month, [card.id])} beforeSave={(file) => recordExport(file, 1)}
            file={`Timecard ${card.worker_code} ${month}`}
            version={`${card.content} ${card.state} ${waiting.length} ${card.worker_signed_at}`} buttonClassName={cn(buttonVariants({ variant: "outline" }))}
          />
        </CardContent>
      </Card>

      {(old.length > 0 || oldReviews.length > 0 || reopened.length > 0 || pastClosings.length > 0) && (
        <Card>
          <CardHeader><CardTitle className="text-lg font-semibold">History</CardTitle></CardHeader>
          <CardContent>
            <ul className="divide-y">
              {reopened.map((a) => (
                <li key={a.id} className="py-2.5">Approved by {a.admin_name}, {formatDateTime(a.approved_at)}. Opened again by {a.reopened_by_name}, {formatDateTime(a.reopened_at!)}: {a.reopen_reason}</li>
              ))}
              {pastClosings.map((c) => (
                <li key={c.id} className="py-2.5">
                  Closed early by {c.closed_by_name}, {formatDateTime(c.closed_at)}. {earlyWords({ early_last_day: c.last_day, early_kind: c.kind, early_note: c.note })}. Ended by {c.cancelled_by_name}, {formatDateTime(c.cancelled_at!)}.
                </li>
              ))}
              {oldReviews.map((r) => (
                <li key={r.id} className="py-2.5">
                  {formatDay(r.day)} was reviewed by {r.reviewed_by_name}, {formatDateTime(r.reviewed_at)}, with {Number(r.nt)} NT, {Number(r.ot)} OT, {Number(r.bonus)} Bonus, {Number(r.other)} Other. {r.undone_at ? `Undone by ${r.undone_by_name}, ${formatDateTime(r.undone_at)}.` : "The hours changed after that."}
                </li>
              ))}
              {old.map((s) => (
                <li key={s.id} className="py-2.5">
                  {formatDay(s.day)} was signed{s.on_behalf_name && ` on behalf by ${s.on_behalf_name}`}, {formatDateTime(s.signed_at)}, for {Number(s.nt)} NT, {Number(s.ot)} OT, {Number(s.bonus)} Bonus, {Number(s.other)} Other{s.packages && ` on ${s.packages}`}. The hours changed after that.
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {open?.name === "mark" && <DayMarksDialog workers={[{ id: card.id, name: card.worker_name }]} month={month} day={open.day} marked={open.marked} onClose={close} />}
      {open?.name === "late" && <LateDialog names={`${card.worker_name}, ${formatDay(open.day)}`} logId={open.record.id} minutes={open.record.late_minutes ?? 0} startsAt={null} onClose={close} />}
      {open?.name === "times" && (
        <FormDialog
          title={`Correct ${formatDay(open.day)}`} submitLabel="Save times" pending={pending} onClose={close}
          description={`${open.record.shift} shift on ${open.record.package}. A finish at or before the start is on the next day. If this day was signed, it is asked again.`}
          onSubmit={(v) => run(() => correctTimes(open.record.id, v.from, v.to, v.reason), "Times corrected", close)}
        >
          <div className="grid grid-cols-2 gap-4">
            <Field label="Start" name="from" type="time" required defaultValue={formatTime(open.record.in)} />
            <Field label="Finish" name="to" type="time" required defaultValue={open.record.out ? formatTime(open.record.out) : undefined} />
          </div>
          <Field {...REASON} />
        </FormDialog>
      )}
      {open?.name === "other" && (
        <FormDialog
          title={`Other hours, ${formatDay(open.day)}`} submitLabel="Save" pending={pending} onClose={close}
          description="Hours to add, or to take off with a minus. If this day was signed, it is asked again. 0 removes it."
          onSubmit={(v) => run(() => adjustTimecard(card.id, open.day, v.hours, v.reason), "Other hours saved", close)}
        >
          <Field label="Hours" name="hours" type="number" step="0.25" min={-24} max={24} required autoFocus defaultValue={open.now?.other ?? undefined} />
          <Field {...REASON} defaultValue={open.now?.other_reason ?? undefined} />
        </FormDialog>
      )}
      {open?.name === "behalf" && (
        <FormDialog
          title={`Sign for ${card.worker_name}?`} submitLabel="Sign with my e-sign" destructive pending={pending} onClose={close}
          onSubmit={(v, form) => {
            const days = form.getAll("day");
            run(() => signOnBehalf(card.id, seenDays(waiting.filter((d) => days.includes(d.day))), v.reason), "Signed on behalf", close);
          }}
        >
          <Warning>The worker has not confirmed these hours. The sheet shows your own e-sign marked “on behalf”, with your name, and the worker sees the reason. Do this only when they cannot sign.</Warning>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Days</legend>
            <div className="grid max-h-60 gap-2 overflow-y-auto sm:grid-cols-2">
              {waiting.map((d) => (
                <label key={d.day} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="day" value={d.day} defaultChecked className="size-4 accent-primary" />
                  {formatDay(d.day)}, {(d.nt ?? 0) + (d.ot ?? 0) + (d.bonus ?? 0) + (d.other ?? 0)} h
                </label>
              ))}
            </div>
          </fieldset>
          <Field {...REASON} hint="Such as: has left the company." />
        </FormDialog>
      )}
      {open?.name === "approve" && (
        <FormDialog
          title="Approve this month?" submitLabel="Approve and sign" pending={pending} onClose={close}
          description="Your e-sign goes on the timecard. After that nothing in the month can change, unless a Super Admin opens it again."
          onSubmit={() => run(() => approveTimecards(month, { [card.id]: card.content! }), "Timecard approved", close)}
        >
          {!isOver && <p className="text-sm">The month is not over. If this worker clocks in again before it ends, it opens by itself and needs a new approval.</p>}
          {card.state === "worker" && <Warning>The worker signed every day but not the month. The Employee Signature box will be empty.</Warning>}
          {toReview.length > 0 && <Warning>{toReview.length} {toReview.length === 1 ? "day was" : "days were"} not reviewed. Approving accepts {toReview.length === 1 ? "it" : "them"} as shown.</Warning>}
          {card.late > 0 && <Warning>{card.late === 1 ? "1 late clock-in is not decided. It counts" : `${card.late} late clock-ins are not decided. They count`} from the real clock-in.</Warning>}
        </FormDialog>
      )}
      {open?.name === "early" && <EarlyClosingDialog workers={[{ id: card.id, name: card.worker_name }]} month={month} today={today} now={card} onClose={close} />}
      {open?.name === "reopen" && (
        <FormDialog
          title="Open this month again?" submitLabel="Open again" destructive pending={pending} onClose={close}
          description="The approval goes and hours can change. An admin must approve the month again. The old approval stays in the history."
          onSubmit={(v) => run(() => reopenTimecard(card.id, month, v.reason), "The month is open again", close)}
        >
          <Field {...REASON} hint={undefined} />
        </FormDialog>
      )}
    </>
  );
}

/** Asks for the reason to accept a late clock-in, or leaves it as it is. */
export function LateDialog(p: { names: string; logId: string; minutes: number; startsAt: string | null; onClose: () => void }) {
  const { pending, run } = useAction();
  return (
    <FormDialog
      title="Accept this late clock-in?" submitLabel="Accept" pending={pending} onClose={p.onClose}
      description={`${p.names}: ${p.minutes} ${p.minutes === 1 ? "minute" : "minutes"} late. Accepted, the hours count from ${p.startsAt ? formatTime(p.startsAt) : "the start time"}.`}
      onSubmit={(v) => run(() => decideLate([p.logId], true, v.reason), "Late clock-in accepted", p.onClose)}
    >
      <Field {...REASON} autoFocus />
      <Button type="button" variant="outline" disabled={pending} onClick={() => run(() => decideLate([p.logId], false, ""), "It counts from the real clock-in", p.onClose)}>
        Do not accept: count from the real clock-in
      </Button>
    </FormDialog>
  );
}

export function Times({ record: r }: { record: TimecardRecord }) {
  const until = countedOut(r);
  return (
    <div className="whitespace-nowrap">
      {formatTime(r.in)} to {r.out ? formatTime(r.out) : "?"} <span className="text-muted-foreground">{r.shift}</span>
      {until && <span className="block text-xs text-muted-foreground">Clock-out counts as {formatTime(until)}</span>}
      {r.late_minutes !== null && (
        <span className={cn("block text-xs whitespace-normal", r.late_accepted === null && "font-semibold text-destructive")}>
          {r.late_minutes} min late{r.late_accepted ? `, accepted by ${r.late_decided_by}: ${r.late_reason}` : r.late_accepted === false ? ", not accepted" : ""}
        </span>
      )}
    </div>
  );
}

/** Who reviewed the day, or the button to do it. */
export function ReviewCell(p: { worker: string; day: TimecardDay; review: Pick<TimecardReview, "reviewed_by_name" | "reviewed_at"> | undefined; canChange: boolean; /** Which day or worker this is. */ of: string }) {
  const { pending, run } = useAction();
  if (!canReview(p.day)) return null;
  if (!p.review) {
    return p.canChange ? (
      <ReviewButton size="sm" label={`Mark reviewed: ${p.of}`} late={undecidedLate([p.day])} action={() => reviewDays({ [p.worker]: seenDays([p.day]) })} success="Day reviewed">Mark reviewed</ReviewButton>
    ) : <span className="text-muted-foreground">Not reviewed</span>;
  }
  return (
    <>
      Reviewed by {p.review.reviewed_by_name}, {formatDateTime(p.review.reviewed_at)}
      {p.canChange && <Button variant="link" aria-label={`Undo the review: ${p.of}`} className="ml-2 h-auto p-0" disabled={pending} onClick={() => run(() => undoReview(p.worker, p.day.day), "Review undone")}>Undo</Button>}
    </>
  );
}

export function SignCell({ day: d }: { day: TimecardDay }) {
  if (d.state === "open") return "Still clocked in";
  if (d.state === "waiting") return <Link href="/admin" className="font-medium underline underline-offset-4">Correction to decide</Link>;
  if (d.state === "missed") return <span className="font-semibold text-destructive">No clock-out: correct the times</span>;
  if (d.state === "leave") return null;
  if (d.state === "unsigned") return <span className="text-muted-foreground">Not signed</span>;
  return d.on_behalf_name ? `On behalf, ${d.on_behalf_name}: ${d.on_behalf_reason}` : `Signed ${formatDateTime(d.signed_at!)}`;
}
