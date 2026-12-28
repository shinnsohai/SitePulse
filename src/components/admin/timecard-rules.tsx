"use client";

import { ArrowLeft, Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { addHoliday, removeHoliday, saveMealBreak } from "@/app/admin/timecard-actions";
import { SharedListNote, useAccess } from "@/components/admin/access";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { MealBreak, PublicHoliday } from "@/lib/database.types";
import { formatDate, formatDay } from "@/lib/dates";
import { FIRST_MONTH } from "@/lib/timecard";

type Props = {
  /** Newest first. */
  breaks: MealBreak[];
  holidays: PublicHoliday[];
  today: string;
};
const hours = (n: number) => `${Number(n)} ${Number(n) === 1 ? "hour" : "hours"}`;
/** The first row is as old as the app, so its date means nothing to anyone. */
const since = (date: string) => (date <= "2000-01-01" ? "from the start" : `from ${formatDate(date)}`);

export function TimecardRules({ breaks, holidays, today }: Props) {
  const { pending, run } = useAction();
  const canEdit = useAccess().allCompanies;
  const [open, setOpen] = useState<"meal" | "holiday" | PublicHoliday | null>(null);
  const close = () => setOpen(null);
  const years = [...new Set(holidays.map((h) => h.day.slice(0, 4)))];
  const nextYear = String(Number(today.slice(0, 4)) + 1);
  return (
    <>
      <Link href="/admin/timecards" className="inline-flex items-center gap-2 text-sm font-medium underline-offset-4 hover:underline"><ArrowLeft aria-hidden className="size-4" /> All timecards</Link>
      <h1 className="font-heading text-3xl font-semibold">Timecard rules</h1>
      <SharedListNote />
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle className="text-lg font-semibold">How a day is counted</CardTitle></CardHeader>
            <CardContent>
              <ol className="list-decimal space-y-2 pl-5">
                <li>Hours run from the package&apos;s start time to the real clock-out. Coming early adds nothing.</li>
                <li>A late clock-in counts from the real time, unless an admin accepts it with a reason.</li>
                <li>The meal break comes off once a day.</li>
                <li>The rest is rounded down to the half hour. The first 8 hours are NT, the next 2 are OT, and what is left is Bonus.</li>
              </ol>
              <p className="pt-3 text-muted-foreground">{canEdit ? "Set" : "See"} the start and end times of each package in <Link href="/admin/packages" className="underline underline-offset-4">Packages</Link>.</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center justify-between gap-3 text-lg font-semibold">
                Meal break {canEdit && <Button variant="outline" size="sm" onClick={() => setOpen("meal")}><Pencil aria-hidden /> Change</Button>}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="space-y-1">
                {breaks.map((b, i) => (
                  <li key={b.from_date} className={i > 0 ? "text-muted-foreground" : undefined}>{hours(b.break_hours)} off when the day is over {hours(b.meal_over)}, {since(b.from_date)}</li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between gap-3 text-lg font-semibold">
              Public holidays {canEdit && <Button variant="outline" size="sm" onClick={() => setOpen("holiday")}><Plus aria-hidden /> Add</Button>}
            </CardTitle>
            <p className="text-muted-foreground">
              As published by the <a href="https://www.mom.gov.sg/employment-practices/public-holidays" target="_blank" rel="noreferrer" className="underline underline-offset-4">Ministry of Manpower</a>. They only change the colour of the day.
              {!years.includes(nextYear) && ` ${nextYear} is not in the list yet.`}
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            {years.map((year) => (
              <section key={year} aria-label={year}>
                <h2 className="font-semibold">{year}</h2>
                <ul className="divide-y">
                  {holidays.filter((h) => h.day.startsWith(year)).map((h) => (
                    <li key={h.day} className="flex items-center justify-between gap-3 py-1.5">
                      <span><span className="inline-block w-24 text-muted-foreground tabular-nums">{formatDay(h.day)}</span> {h.name}</span>
                      {canEdit && <Button variant="ghost" size="icon" aria-label={`Remove ${h.name}, ${formatDay(h.day)}`} onClick={() => setOpen(h)}><Trash2 aria-hidden /></Button>}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </CardContent>
        </Card>
      </div>
      {open === "meal" && (
        <FormDialog
          title="Change the meal break" submitLabel="Save" pending={pending} onClose={close}
          description="Approved months stay as they are. Days that are already signed and change because of this are asked again."
          onSubmit={(v) => run(() => saveMealBreak({ from: v.from, hours: v.hours, over: v.over }), "Meal break saved", close)}
        >
          <Field label="Hours taken off" name="hours" type="number" step="0.25" min={0} max={4} required defaultValue={Number(breaks[0]?.break_hours ?? 1)} />
          <Field label="Only when the day is over (hours)" name="over" type="number" step="0.5" min={0} max={24} required defaultValue={Number(breaks[0]?.meal_over ?? 6)} />
          <Field label="Count from" name="from" type="date" required min={`${FIRST_MONTH}-01`} defaultValue={today} hint="Days before this keep the rule they had." />
        </FormDialog>
      )}
      {open === "holiday" && (
        <FormDialog title="Add a public holiday" submitLabel="Add" pending={pending} onClose={close} onSubmit={(v) => run(() => addHoliday({ day: v.day, name: v.name }), `${v.name} added`, close)}>
          <Field label="Date" name="day" type="date" required min={`${FIRST_MONTH}-01`} />
          <Field label="Name" name="name" required maxLength={80} hint="When a holiday falls on a Sunday, add the Monday too." />
        </FormDialog>
      )}
      {open !== null && typeof open === "object" && (
        <FormDialog
          title={`Remove ${open.name}?`} description={`${formatDate(open.day)} loses its colour on every timecard.`} submitLabel="Remove" destructive pending={pending} onClose={close}
          onSubmit={() => run(() => removeHoliday(open.day), `${open.name} removed`, close)}
        />
      )}
    </>
  );
}
