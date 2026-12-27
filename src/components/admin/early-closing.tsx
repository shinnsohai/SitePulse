"use client";

import { CalendarCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { closeEarly } from "@/app/admin/timecard-actions";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { NativeSelect } from "@/components/admin/native-select";
import { StateBadge } from "@/components/admin/timecard-state";
import { useAction } from "@/components/admin/use-action";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { EarlyKind, Timecard } from "@/lib/database.types";
import { formatDate } from "@/lib/dates";
import { monthDays } from "@/lib/month-grid";
import type { EarlyClosing } from "@/lib/timecards";

const KINDS: Record<EarlyKind, string> = { Leave: "Going on leave", Resigned: "Resigned", Other: "Other" };
/** "Last day 12 Jan 2027, resigned" */
export const earlyWords = (c: Pick<Timecard, "early_last_day" | "early_kind" | "early_note">) =>
  c.early_last_day && c.early_kind
    ? `Last day ${formatDate(c.early_last_day)}, ${[c.early_kind !== "Other" && KINDS[c.early_kind].toLowerCase(), c.early_note].filter(Boolean).join(": ")}`
    : null;

type DialogProps = {
  workers: { id: string; name: string }[];
  /** YYYY-MM */
  month: string;
  today: string;
  now?: Pick<Timecard, "early_last_day" | "early_kind" | "early_note">;
  onClose: () => void;
  onDone?: () => void;
};

/** Asks for the last day and why, for one worker or several who leave on the same day. */
export function EarlyClosingDialog({ workers, month, today, now, onClose, onDone }: DialogProps) {
  const { pending, run } = useAction();
  const [kind, setKind] = useState<EarlyKind>(now?.early_kind ?? "Leave");
  const days = monthDays(month);
  const who = workers.length === 1 ? workers[0].name : `${workers.length} workers`;
  return (
    <FormDialog
      title={`Close the month early for ${who}?`} submitLabel="Close early" pending={pending} onClose={onClose}
      description="After the last day the worker signs the month, and you can approve it right away. Nobody is stopped from clocking in: if they work again this month, it opens by itself."
      onSubmit={(v) =>
        run(() => closeEarly(workers.map((w) => w.id), { last_day: v.last_day, kind, note: v.note }), "The month closes early", () => {
          onDone?.();
          onClose();
        })
      }
    >
      {workers.length > 1 && <p className="max-h-24 overflow-y-auto text-sm text-muted-foreground">{workers.map((w) => w.name).join(", ")}</p>}
      <Field
        label="Last working day" name="last_day" type="date" required min={days[0]} max={days[days.length - 1]}
        defaultValue={now?.early_last_day ?? (days.includes(today) ? today : undefined)}
      />
      <div className="space-y-2">
        <label htmlFor="early-kind" className="text-sm font-medium">Why</label>
        <NativeSelect id="early-kind" value={kind} onChange={(e) => setKind(e.target.value as EarlyKind)}>
          {Object.entries(KINDS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </NativeSelect>
      </div>
      <Field
        label={kind === "Other" ? "Reason" : "Note (optional)"} name="note" required={kind === "Other"} maxLength={300}
        defaultValue={now?.early_note ?? undefined} hint="Only admins see why. The worker sees the last day."
      />
    </FormDialog>
  );
}

/** On the Overview: months closed early that nobody has approved, the earliest last day first. */
export function EarlyClosings({ closings, total }: { closings: EarlyClosing[]; total: number }) {
  if (total === 0) return null;
  return (
    <Card role="region" aria-label="Timecards closed early">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg font-semibold"><CalendarCheck aria-hidden className="size-5" /> Timecards closed early to review: {total}</CardTitle>
        <p className="text-muted-foreground">These workers go on leave or resign, so do not wait for the end of the month.</p>
      </CardHeader>
      <CardContent>
        <ul className="max-h-80 divide-y overflow-y-auto">
          {closings.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
              <div className="min-w-0">
                <Link href={`/admin/timecards/${c.worker_id}?month=${c.month.slice(0, 7)}`} className="font-medium underline-offset-4 hover:underline">
                  {c.worker_name} ({c.worker_code})
                </Link>
                <p className="text-muted-foreground">{earlyWords({ early_last_day: c.last_day, early_kind: c.kind, early_note: c.note })}</p>
              </div>
              {c.state === "running" ? <span className="text-muted-foreground">Still working</span> : <StateBadge state={c.state} />}
            </li>
          ))}
        </ul>
        {total > closings.length && <p className="pt-3 text-muted-foreground">Showing {closings.length} of {total}.</p>}
      </CardContent>
    </Card>
  );
}
