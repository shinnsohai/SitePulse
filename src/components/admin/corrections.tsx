"use client";

import { ClipboardPen, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { decideCorrection } from "@/app/admin/actions";
import { Field } from "@/components/admin/form-dialog";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { recordsHref } from "@/lib/attendance-report";
import { correctionTimes } from "@/lib/corrections";
import type { CorrectionRow } from "@/lib/database.types";
import { formatDateTime, formatDay, formatTime } from "@/lib/dates";

const span = (from: string | null, to: string | null) => `${from ? formatTime(from) : "no clock in"} to ${to ? formatTime(to) : "no clock out"}`;

/** What workers have asked to correct, oldest first. `requests` is the first of `total`. */
export function Corrections({ requests, total }: { requests: CorrectionRow[]; total: number }) {
  const [reviewing, setReviewing] = useState<CorrectionRow | null>(null);
  if (total === 0) return null;
  return (
    <Card role="region" aria-label="Correction requests">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg font-semibold">
          <ClipboardPen aria-hidden className="size-5" /> Corrections to decide: {total}
        </CardTitle>
        <p className="text-muted-foreground">Nothing changes on a record until you approve it.</p>
      </CardHeader>
      <CardContent>
        <ul className="max-h-80 divide-y overflow-y-auto">
          {requests.map((q) => (
            <li key={q.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
              <div className="min-w-0">
                <p className="font-medium">{q.worker_name} ({q.worker_code}), {formatDay(q.attendance_date)}</p>
                <p className="text-muted-foreground">
                  {q.adds_day ? "No record on this day" : `Record: ${span(q.original_in_at, q.original_out_at)}`}. Asks for{" "}
                  {span(q.asked_in_at, q.asked_out_at)}. {q.reason}
                </p>
              </div>
              <Button variant="outline" size="sm" aria-label={`Review the request of ${q.worker_name}, ${formatDay(q.attendance_date)}`} onClick={() => setReviewing(q)}>
                Review
              </Button>
            </li>
          ))}
        </ul>
        {total > requests.length && <p className="pt-3 text-muted-foreground">Showing {requests.length} of {total}.</p>}
      </CardContent>
      {reviewing && <Review key={reviewing.id} request={reviewing} onClose={() => setReviewing(null)} />}
    </Card>
  );
}

function Review({ request: q, onClose }: { request: CorrectionRow; onClose: () => void }) {
  const { pending, run } = useAction();
  const [from, setFrom] = useState(formatTime(q.asked_in_at));
  const [to, setTo] = useState(formatTime(q.asked_out_at));
  const [note, setNote] = useState("");
  const times = correctionTimes({ date: q.attendance_date, shift: q.shift, from, to });
  const decide = (approve: boolean) =>
    run(() => decideCorrection({ id: q.id, approve, from, to, note }), approve ? "Approved. The record is updated" : "Rejected. The worker can see your note", onClose);
  const records = recordsHref("", { from: q.attendance_date, to: q.attendance_date, q: q.worker_code });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            decide(true);
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-xl font-semibold">{q.worker_name} ({q.worker_code})</DialogTitle>
            <DialogDescription>
              {formatDay(q.attendance_date)}, {q.shift} shift, {q.package_name}, {q.sub_package_name}. Asked on {formatDateTime(q.created_at)}.
            </DialogDescription>
          </DialogHeader>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">On record</dt>
            <dd className="font-medium">{q.adds_day ? "Nothing" : span(q.original_in_at, q.original_out_at)}</dd>
            <dt className="text-muted-foreground">Asked for</dt>
            <dd className="font-medium">{span(q.asked_in_at, q.asked_out_at)}</dd>
            <dt className="text-muted-foreground">Reason</dt>
            <dd className="break-words">{q.reason}</dd>
          </dl>
          {q.adds_day ? (
            <p className="flex items-start gap-2 font-medium">
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" /> There is no face photo or GPS for this day.
              Check with the site first.
            </p>
          ) : (
            <Link href={records} className="w-fit underline underline-offset-4">See the record and photos</Link>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Start to approve" type="time" required value={from} onChange={(e) => setFrom(e.target.value)} />
            <Field label="Finish to approve" type="time" required value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          {times && (
            <p role="status">
              {times.hours.toFixed(2)} hours{times.outDate !== q.attendance_date && `, finishing on ${formatDay(times.outDate)}`}
            </p>
          )}
          <Field label="Note to the worker" hint="Needed if you reject." maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          <DialogFooter>
            <Button type="button" variant="destructive" disabled={pending || !note.trim()} onClick={() => decide(false)}>Reject</Button>
            <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Approve"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
