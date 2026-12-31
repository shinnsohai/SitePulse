"use client";

import { useState } from "react";
import type { saveSubPackage } from "@/app/admin/actions";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { HoursFields, HoursFrom, hoursWords, sameHours, shortHours } from "@/components/admin/hours-fields";
import { Switch } from "@/components/ui/switch";
import type { Package, ShiftTimes, SubPackage } from "@/lib/database.types";

type Values = Parameters<typeof saveSubPackage>[2];
type NewHours = Parameters<typeof saveSubPackage>[3];

export function SubPackageDialog(p: {
  pkg: Package;
  sub: SubPackage | null;
  /** Its own latest hours, or null when it follows the package. */
  own: ShiftTimes | null;
  packageHours: ShiftTimes;
  today: string;
  pending: boolean;
  onClose: () => void;
  onSubmit: (values: Values, hours: NewHours) => void;
}) {
  const was = p.own && shortHours(p.own);
  const [follows, setFollows] = useState(was === null);
  const [typed, setTyped] = useState(was ?? shortHours(p.packageHours));
  const hours = follows ? null : typed;
  const changed = !sameHours(hours, was);
  return (
    <FormDialog
      title={p.sub ? `Edit ${p.sub.name}` : `Add sub-package to ${p.pkg.name}`}
      submitLabel="Save"
      wide
      pending={p.pending}
      onClose={p.onClose}
      onSubmit={(v) =>
        p.onSubmit(
          { code: v.code, name: v.name },
          // A new sub-package has no days yet, so its hours count for all of them.
          changed ? { from: p.sub ? v.hours_from : "2000-01-01", hours } : null,
        )
      }
    >
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Field label="Name" name="name" required maxLength={120} defaultValue={p.sub?.name} hint="Zone or level, such as FAB B1" />
        <Field label="Code" name="code" required maxLength={40} defaultValue={p.sub?.code} />
      </div>
      <fieldset className="space-y-3">
        <legend className="mb-1 text-sm font-medium">Working hours</legend>
        <label className="flex min-h-9 w-fit cursor-pointer items-center gap-2.5 text-sm">
          <Switch checked={follows} onCheckedChange={setFollows} /> Same as the package
        </label>
        {follows ? (
          <p className="text-sm text-muted-foreground">{hoursWords(p.packageHours)}. They change with the package.</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">Timecards count from the start time, and up to the real clock-out.</p>
            <HoursFields hours={typed} onChange={setTyped} />
          </>
        )}
        {changed && p.sub && <HoursFrom today={p.today} />}
      </fieldset>
    </FormDialog>
  );
}
