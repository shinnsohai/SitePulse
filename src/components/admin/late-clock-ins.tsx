"use client";

import { ClockAlert } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { decideLate } from "@/app/admin/timecard-actions";
import { FormDialog } from "@/components/admin/form-dialog";
import { LateDialog } from "@/components/admin/timecard-detail";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { LateClockIn } from "@/lib/database.types";
import { formatDay, formatTime } from "@/lib/dates";

/** Late clock-ins that no admin has decided, oldest first. `late` is the first of `total`. */
export function LateClockIns({ late, total }: { late: LateClockIn[]; total: number }) {
  const { pending, run } = useAction();
  const [open, setOpen] = useState<LateClockIn | "all" | null>(null);
  if (total === 0) return null;
  return (
    <Card role="region" aria-label="Late clock-ins">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-lg font-semibold">
          <ClockAlert aria-hidden className="size-5" /> Late clock-ins to decide: {total}
          {late.length > 1 && <Button size="sm" variant="outline" className="ml-auto" onClick={() => setOpen("all")}>Accept none of these {late.length}</Button>}
        </CardTitle>
        <p className="text-muted-foreground">Their hours count from the real clock-in, unless you accept with a reason.</p>
      </CardHeader>
      <CardContent>
        <ul className="max-h-80 divide-y overflow-y-auto">
          {late.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
              <div className="min-w-0">
                <Link href={`/admin/timecards/${l.worker_id}?month=${l.attendance_date.slice(0, 7)}`} className="font-medium underline-offset-4 hover:underline">
                  {l.worker_name} ({l.worker_code}), {formatDay(l.attendance_date)}
                </Link>
                <p className="text-muted-foreground">
                  In at {formatTime(l.clock_in_at)}, {l.late_minutes} {l.late_minutes === 1 ? "minute" : "minutes"} after {formatTime(l.starts_at)}. {l.package_code}, {l.shift}
                </p>
              </div>
              <Button variant="outline" size="sm" aria-label={`Decide the late clock-in of ${l.worker_name}, ${formatDay(l.attendance_date)}`} onClick={() => setOpen(l)}>Decide</Button>
            </li>
          ))}
        </ul>
        {total > late.length && <p className="pt-3 text-muted-foreground">Showing {late.length} of {total}.</p>}
      </CardContent>
      {open === "all" && (
        <FormDialog
          title={`Accept none of these ${late.length}?`} submitLabel="Accept none" pending={pending} onClose={() => setOpen(null)}
          description="Their hours stay counted from the real clock-in, and they leave this list. You can still correct a day on its timecard."
          onSubmit={() => run(() => decideLate(late.map((l) => l.id), false, ""), "They count from the real clock-in", () => setOpen(null))}
        />
      )}
      {open !== null && open !== "all" && (
        <LateDialog names={`${open.worker_name}, ${formatDay(open.attendance_date)}`} logId={open.id} minutes={open.late_minutes} startsAt={open.starts_at} onClose={() => setOpen(null)} />
      )}
    </Card>
  );
}
