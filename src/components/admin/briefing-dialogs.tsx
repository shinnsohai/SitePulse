"use client";

import { savePackageBriefing, saveRosterNote } from "@/app/admin/roster-actions";
import { Field, FormDialog, TextArea } from "@/components/admin/form-dialog";
import { useAction } from "@/components/admin/use-action";
import type { Package, PackageBriefing, RosterNote } from "@/lib/database.types";
import { formatDay } from "@/lib/dates";

type Named = Pick<Package, "id" | "name">;

/** What stays the same from day to day. */
export function BriefingDialog({ pkg, briefing: b, onClose }: { pkg: Named; briefing?: PackageBriefing; onClose: () => void }) {
  const { pending, run } = useAction();
  return (
    <FormDialog
      title={`Briefing for ${pkg.name}`} submitLabel="Save briefing" pending={pending} onClose={onClose}
      description="Every worker on the roster for this package gets this. Days that are already published change for them only when you publish again."
      onSubmit={(v) => run(() => savePackageBriefing(pkg.id, v), "Briefing saved", onClose)}
    >
      <Field label="Where to go" name="place" maxLength={300} defaultValue={b?.place ?? ""} hint="Such as: Gate 3, then level 2 of Block B." />
      <Field label="Contact person" name="contact" maxLength={120} defaultValue={b?.contact ?? ""} hint="Name and phone number. Workers can tap the number to call." />
      <TextArea label="PPE and precautions" name="precautions" rows={4} maxLength={1000} defaultValue={b?.precautions ?? ""} />
      <Translations open={Boolean(b?.precautions_bn || b?.precautions_ta || b?.precautions_zh)}>
        <TextArea label="Bengali" name="precautions_bn" lang="bn" maxLength={1000} defaultValue={b?.precautions_bn ?? ""} />
        <TextArea label="Tamil" name="precautions_ta" lang="ta" maxLength={1000} defaultValue={b?.precautions_ta ?? ""} />
        <TextArea label="Chinese" name="precautions_zh" lang="zh" maxLength={1000} defaultValue={b?.precautions_zh ?? ""} />
      </Translations>
    </FormDialog>
  );
}

/** For everyone in one package on one day. */
export function DayNoteDialog({ day, pkg, note: n, onClose }: { day: string; pkg: Named; note?: RosterNote; onClose: () => void }) {
  const { pending, run } = useAction();
  return (
    <FormDialog
      title={`${pkg.name}, ${formatDay(day)}`} submitLabel="Save note" pending={pending} onClose={onClose}
      description="Everyone in this package sees it on this day only, once you publish. Leave it empty to take it away."
      onSubmit={(v) => run(() => saveRosterNote(day, pkg.id, v), "Note saved", onClose)}
    >
      <TextArea label="Note for the day" name="note" defaultValue={n?.note} />
      <Translations open={Boolean(n?.note_bn || n?.note_ta || n?.note_zh)}>
        <TextArea label="Bengali" name="note_bn" lang="bn" defaultValue={n?.note_bn ?? ""} />
        <TextArea label="Tamil" name="note_ta" lang="ta" defaultValue={n?.note_ta ?? ""} />
        <TextArea label="Chinese" name="note_zh" lang="zh" defaultValue={n?.note_zh ?? ""} />
      </Translations>
    </FormDialog>
  );
}

function Translations({ open, children }: { open: boolean; children: React.ReactNode }) {
  return (
    <details className="rounded-lg border p-3" open={open}>
      <summary className="cursor-pointer font-medium">Add your own translations</summary>
      <p className="my-2 text-muted-foreground">Optional. Workers who use a language without a translation see the English.</p>
      <div className="space-y-3">{children}</div>
    </details>
  );
}
