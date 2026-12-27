"use client";

import { CalendarOff, FileImage } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { decideLeave, getLeavePhotoViews } from "@/app/admin/actions";
import { BAD, GOOD } from "@/components/admin/badge-tones";
import { Field } from "@/components/admin/form-dialog";
import { useAction } from "@/components/admin/use-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { LeavePhotoView, LeaveRow } from "@/lib/database.types";
import { formatDate, formatDateTime, formatDay } from "@/lib/dates";
import { leaveDays } from "@/lib/leave";

const plural = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
const span = (l: LeaveRow) => (l.from_date === l.to_date ? formatDate(l.from_date) : `${formatDay(l.from_date)} to ${formatDate(l.to_date)}`);
const TONE = { Pending: undefined, Approved: GOOD, Rejected: BAD, Cancelled: BAD };

/** What waits for a decision, oldest first. `requests` is the first of `total`. */
export function PendingLeave({ requests, total }: { requests: LeaveRow[]; total: number }) {
  if (total === 0) return null;
  return (
    <Card role="region" aria-label="Leave requests">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg font-semibold">
          <CalendarOff aria-hidden className="size-5" /> Leave to decide: {total}
        </CardTitle>
        <p className="text-muted-foreground">The worker sees your answer under Leave and MC.</p>
      </CardHeader>
      <CardContent>
        <LeaveList requests={requests} />
        {total > requests.length && <p className="pt-3 text-muted-foreground">Showing {requests.length} of {total}.</p>}
      </CardContent>
    </Card>
  );
}

export function LeaveList({ requests, withPackages = false }: { requests: LeaveRow[]; withPackages?: boolean }) {
  const [open, setOpen] = useState<LeaveRow | null>(null);
  return (
    <>
      <ul className="max-h-[32rem] divide-y overflow-y-auto">
        {requests.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
            <div className="min-w-0">
              <p className="font-medium">{l.worker_name} ({l.worker_code})</p>
              <p className="text-muted-foreground">
                {l.kind}, {span(l)} ({plural(leaveDays(l))}){l.photo_path && ", with a photo"}
              </p>
              {withPackages && <p className="text-muted-foreground">{l.packages.join(", ") || "No package assigned"}</p>}
            </div>
            <div className="flex items-center gap-2">
              {l.status !== "Pending" && <Badge variant="outline" className={TONE[l.status]}>{l.status}</Badge>}
              <Button variant="outline" size="sm" aria-label={`${l.status === "Pending" ? "Review" : "See"} the leave of ${l.worker_name}, ${span(l)}`} onClick={() => setOpen(l)}>
                {l.status === "Pending" ? "Review" : "See"}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {open && <LeaveDialog key={open.id} leave={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function LeaveDialog({ leave: l, onClose }: { leave: LeaveRow; onClose: () => void }) {
  const { pending, run } = useAction();
  const [note, setNote] = useState("");
  const decide = (approve: boolean, done: string) => run(() => decideLeave({ id: l.id, approve, note }), done, onClose);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (l.status === "Pending") decide(true, "Approved. It is on both calendars");
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-xl font-semibold">{l.worker_name} ({l.worker_code})</DialogTitle>
            <DialogDescription>{l.kind}, {span(l)}, {plural(leaveDays(l))}. Asked on {formatDateTime(l.created_at)}.</DialogDescription>
          </DialogHeader>
          {l.note && <p className="break-words whitespace-pre-line">{l.note}</p>}
          {l.photo_path ? <Photo leaveId={l.id} /> : <p className="text-muted-foreground">{l.photo_deleted_at ? `The photo was deleted on ${formatDateTime(l.photo_deleted_at)}.` : "No photo was sent."}</p>}
          {l.decided_at && (
            <p>
              {l.status} on {formatDateTime(l.decided_at)}{l.decided_by_name && ` by ${l.decided_by_name}`}.
              {l.decision_note && ` ${l.decision_note}`}
            </p>
          )}
          <Link href={`/admin/workers?q=${encodeURIComponent(l.worker_code)}`} className="w-fit underline underline-offset-4">See the worker</Link>
          {(l.status === "Pending" || l.status === "Approved") && (
            <>
              <Field
                label="Note to the worker" hint={l.status === "Pending" ? "Needed if you reject." : "Needed to cancel this leave."}
                maxLength={300} value={note} onChange={(e) => setNote(e.target.value)}
              />
              <DialogFooter>
                {l.status === "Pending" ? (
                  <>
                    <Button type="button" variant="destructive" disabled={pending || !note.trim()} onClick={() => decide(false, "Rejected. The worker can see your note")}>Reject</Button>
                    <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Approve"}</Button>
                  </>
                ) : (
                  <Button type="button" variant="destructive" disabled={pending || !note.trim()} onClick={() => decide(false, "Leave cancelled. The worker can see your note")}>Cancel this leave</Button>
                )}
              </DialogFooter>
            </>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Opens the photo in a new tab, and lists who has done so. */
function Photo({ leaveId }: { leaveId: string }) {
  const [views, setViews] = useState<LeavePhotoView[] | null | "failed">(null);
  const [opened, setOpened] = useState(0);
  useEffect(() => {
    let current = true;
    const load = () =>
      getLeavePhotoViews(leaveId)
        .catch(() => "failed" as const)
        .then((loaded) => current && setViews(loaded));
    // After opening it, the new line is there a moment later.
    const timer = setTimeout(load, opened ? 1500 : 0);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [leaveId, opened]);
  return (
    <div className="space-y-2 rounded-lg border p-3">
      {/* Not a Link, which could open it, and write that down, before anyone clicks. */}
      <a
        href={`/admin/leave/${leaveId}/photo`} target="_blank" rel="noreferrer" onClick={() => setOpened((n) => n + 1)}
        className="flex w-fit items-center gap-2 font-medium underline underline-offset-4"
      >
        <FileImage aria-hidden className="size-4" /> Open the photo
      </a>
      <p className="text-xs text-muted-foreground">Private. Your name and the time are saved each time you open it. It is deleted 12 months after the last day.</p>
      {views === "failed" && <p role="alert">Could not load who opened it.</p>}
      {Array.isArray(views) && views.length > 0 && (
        <details>
          <summary className="cursor-pointer">Opened {views.length === 1 ? "once" : `${views.length} times`}{views.length === 100 && " or more"}</summary>
          <ul className="mt-1 max-h-40 overflow-y-auto text-muted-foreground">
            {views.map((v) => <li key={v.id}>{v.viewer_name ?? "Unknown"}{v.by_worker && " (the worker)"}, {formatDateTime(v.viewed_at)}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}
