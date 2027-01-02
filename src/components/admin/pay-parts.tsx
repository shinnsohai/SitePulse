"use client";

import { Download as DownloadIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { recordExport } from "@/app/admin/log-actions";
import { Field, FormDialog, TextArea } from "@/components/admin/form-dialog";
import { NativeSelect } from "@/components/admin/native-select";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { sgDate } from "@/lib/dates";
import type { Sheets } from "@/lib/pay-excel";
import { excelSheets, readSheets, saveFile } from "@/lib/table-file";

/** The 1st of the month after this day. */
export function nextMonth(day: string): string {
  const [y, m] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
}

export function Choice({ label, options, hint, ...select }: { label: string; hint?: string; options: Record<string, string> } & React.ComponentProps<"select">) {
  const id = useId();
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect id={id} {...select}>{Object.entries(options).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</NativeSelect>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function Tick({ label, hint, ...input }: { label: string; hint?: string } & React.ComponentProps<"input">) {
  return (
    <label className="flex items-start gap-2.5 text-sm">
      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" {...input} />
      <span><span className="font-medium">{label}</span>{hint && <span className="block text-xs text-muted-foreground">{hint}</span>}</span>
    </label>
  );
}

/** What looks lower than MOM's minimum, and the reason that saving it then needs. */
export function LowPay({ warnings, reason, onReason }: { warnings: string[]; reason: string; onReason: (reason: string) => void }) {
  if (warnings.length === 0) return null;
  return (
    <div role="alert" className="space-y-3 rounded-lg border border-caution p-3 text-sm">
      <p className="font-semibold">This looks lower than the Ministry of Manpower allows</p>
      <ul className="max-h-40 list-disc space-y-1 overflow-y-auto pl-5">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
      <TextArea label="Reason for saving it anyway" rows={2} maxLength={300} required value={reason} onChange={(e) => onReason(e.target.value)} />
      <p className="text-muted-foreground">The reason goes to the Logs, with your name.</p>
    </div>
  );
}

type DownloadProps = { name: string; count: number; of: "worker" | "rule set" | "price" | "item"; disabled?: boolean };
/** Writes the download in the Logs, makes the file and saves it. */
export function Download({ name, count, of, disabled, ending, make, children }: DownloadProps & { ending: string; make: () => Promise<Blob>; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const download = async () => {
    const file = `${name}-${sgDate(new Date())}.${ending}`;
    setBusy(true);
    try {
      const kept = await recordExport(file, count, of);
      if (!kept.ok) return void toast.error(kept.error);
      saveFile(await make(), file);
    } catch (e) {
      console.error("Download failed", e);
      toast.error("Could not make the file. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return <Button variant="outline" disabled={busy || disabled} onClick={download}><DownloadIcon aria-hidden /> {busy ? "Making the file…" : children}</Button>;
}
export const ExcelDownload = ({ sheets, label = "Download Excel", ...p }: DownloadProps & { sheets: () => Sheets | Promise<Sheets>; label?: string }) =>
  <Download {...p} ending="xlsx" make={async () => excelSheets(await sheets())}>{label}</Download>;

type Read = { errors: string[]; /** What would change, by name. */ changes: { name: string; changes: string[] }[]; warnings: string[]; note?: string };
type UploadProps<T extends Read> = {
  title: string;
  description: string;
  read: (sheets: Sheets) => T;
  /** The day that the changes start, when the file does not say it. */
  from?: { value: string; onChange: (day: string) => void; min: string };
  /** Checks the file again when what it depends on changes. */
  pending: boolean;
  onSave: (read: T, reason: string) => void;
  onClose: () => void;
};
/** Chooses an Excel file and shows its mistakes, or what it would change, before anything is saved. */
export function ExcelUpload<T extends Read>({ title, description, read, from, pending, onSave, onClose }: UploadProps<T>) {
  const [file, setFile] = useState<Sheets | "unreadable" | null>(null);
  const [reason, setReason] = useState("");
  const found = Array.isArray(file) ? read(file) : null;
  const ready = found !== null && found.errors.length === 0 && found.changes.length > 0;
  return (
    <FormDialog
      wide title={title} description={description} submitLabel={ready ? "Save these changes" : "Save"} pending={pending} disabled={!ready} onClose={onClose}
      onSubmit={() => ready && onSave(found, reason)}
    >
      <Field
        label="Excel file" type="file" accept=".xlsx" required
        onChange={async (e) => {
          const chosen = e.currentTarget.files?.[0];
          setFile(null);
          if (chosen) setFile(await readSheets(chosen).catch(() => "unreadable" as const));
        }}
      />
      {from && <Field label="These rules start on" type="date" required min={from.min} value={from.value} onChange={(e) => from.onChange(e.target.value)} hint="Days before it keep the old rules." />}
      {file === "unreadable" && <p role="alert" className="rounded-lg border border-destructive p-3">This file cannot be read. Save it in Excel as an Excel Workbook (.xlsx), and choose it again.</p>}
      {found && found.errors.length > 0 && (
        <div role="alert" className="rounded-lg border border-destructive p-3 text-sm">
          <p className="font-semibold">{found.errors.length} {found.errors.length === 1 ? "mistake" : "mistakes"} to correct. Nothing is saved until the file has none.</p>
          <ul className="mt-1 max-h-60 list-disc space-y-1 overflow-y-auto pl-5">{found.errors.slice(0, 100).map((e, i) => <li key={i}>{e}</li>)}</ul>
        </div>
      )}
      {found && found.errors.length === 0 && (
        <div role="status" className="space-y-2 rounded-lg border p-3 text-sm">
          <p className="font-semibold">{found.changes.length === 0 ? "This file changes nothing." : "This will change"}</p>
          {found.changes.length > 0 && (
            <ul className="max-h-72 space-y-3 overflow-y-auto">
              {found.changes.map((c) => <li key={c.name}><p className="font-medium">{c.name}</p><Lines lines={c.changes} /></li>)}
            </ul>
          )}
          {found.note && <p className="text-muted-foreground">{found.note}</p>}
        </div>
      )}
      {ready && <LowPay warnings={found.warnings} reason={reason} onReason={setReason} />}
    </FormDialog>
  );
}
const Lines = ({ lines }: { lines: ReactNode[] }) => <ul className="list-disc pl-5 text-muted-foreground">{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>;
