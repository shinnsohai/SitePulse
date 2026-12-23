"use client";

import { Camera, CircleCheck, ImageOff, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState, useTransition } from "react";
import { reportDamagedPpe } from "@/app/worker/actions";
import type { PpeReportRow } from "@/lib/database.types";
import { formatDate, formatDateTime } from "@/lib/dates";
import { preparePhoto } from "@/lib/photo-client";
import { cn } from "@/lib/utils";

type Item = Pick<
  PpeReportRow,
  "id" | "item_name" | "sub_item_name" | "issued_on" | "status" | "damage_note" | "damage_reported_at"
> & { photo: string | null };

const BIG = "flex min-h-14 w-full items-center justify-center gap-2 rounded-full px-5 text-lg font-semibold disabled:opacity-50";

export function PpeList({ items }: { items: Item[] }) {
  const [reporting, setReporting] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  return (
    <div className="space-y-5">
      <h1 className="font-heading text-3xl font-semibold">My PPE</h1>
      {sent && (
        <p role="status" className="flex items-center gap-3 rounded-xl border border-go bg-go/10 p-4 text-lg font-semibold">
          <CircleCheck aria-hidden className="size-6 shrink-0" /> Report sent. Do not use the damaged item.
        </p>
      )}
      {items.length === 0 && (
        <p className="py-10 text-center text-lg text-muted-foreground">
          No PPE is recorded for you. Ask your supervisor if you were given any.
        </p>
      )}
      <ul className="space-y-5">
        {items.map((item) => (
          <li key={item.id} className={cn("overflow-hidden rounded-xl border bg-card", item.status === "Damaged" && "border-stop")}>
            <div className="flex aspect-[4/3] items-center justify-center bg-muted">
              {item.photo ? (
                // eslint-disable-next-line @next/next/no-img-element -- a private link that expires, so it cannot be optimised
                <img src={item.photo} alt={`Proof photo of ${item.item_name}`} className="size-full object-contain" />
              ) : (
                <p className="flex flex-col items-center gap-2 text-base text-muted-foreground">
                  <ImageOff aria-hidden className="size-8" /> No photo
                </p>
              )}
            </div>
            <div className="space-y-4 p-4">
              <div>
                <h2 className="text-xl font-semibold">{item.item_name}</h2>
                {item.sub_item_name && <p className="text-lg">{item.sub_item_name}</p>}
                <p className="text-lg text-muted-foreground">
                  {item.issued_on ? `Issued ${formatDate(item.issued_on)}` : "Issue date not recorded"}
                </p>
              </div>
              {item.status === "Damaged" ? (
                <div className="rounded-lg bg-stop/10 p-3 text-base">
                  <p className="flex items-center gap-2 font-semibold">
                    <TriangleAlert aria-hidden className="size-5 shrink-0 text-stop" /> Damage reported
                  </p>
                  {item.damage_reported_at && <p>{formatDateTime(item.damage_reported_at)}</p>}
                  <p className="mt-1 break-words whitespace-pre-line">{item.damage_note}</p>
                </div>
              ) : reporting === item.id ? (
                <ReportForm
                  id={item.id}
                  onCancel={() => setReporting(null)}
                  onSent={() => {
                    setReporting(null);
                    setSent(true);
                    window.scrollTo({ top: 0 });
                  }}
                />
              ) : (
                <button
                  type="button"
                  className={cn(BIG, "border border-stop text-stop")}
                  onClick={() => {
                    setSent(false);
                    setReporting(item.id);
                  }}
                >
                  <TriangleAlert aria-hidden className="size-5" /> Report damage
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReportForm({ id, onCancel, onSent }: { id: string; onCancel: () => void; onSent: () => void }) {
  const router = useRouter();
  const noteId = useId();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        form.set("issue_id", id);
        setError(null);
        start(async () => {
          try {
            if (!(await preparePhoto(form))) return setError("The photo could not be read. Take it again.");
            const result = await reportDamagedPpe(form);
            if (!result.ok) return setError(result.error);
            router.refresh();
            onSent();
          } catch {
            setError("No connection. Your report was not confirmed. Try again.");
          }
        });
      }}
    >
      <div className="space-y-2">
        <label htmlFor={noteId} className="text-lg font-semibold">What is wrong?</label>
        <textarea
          id={noteId}
          name="note"
          required
          maxLength={300}
          rows={3}
          placeholder="For example: strap is torn"
          className="w-full rounded-lg border border-input bg-card p-3 text-lg outline-none focus-visible:ring-3 focus-visible:ring-ring"
        />
      </div>
      {preview && (
        // eslint-disable-next-line @next/next/no-img-element -- a local preview
        <img src={preview} alt="Your photo of the damage" className="max-h-60 w-full rounded-lg bg-muted object-contain" />
      )}
      <label className={cn(BIG, "cursor-pointer border border-input focus-within:ring-3 focus-within:ring-ring")}>
        <Camera aria-hidden className="size-5" /> {preview ? "Change photo" : "Add photo of damage"}
        <input
          type="file"
          name="photo"
          accept="image/*"
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            setPreview(file ? URL.createObjectURL(file) : null);
          }}
        />
      </label>
      {error && <p role="alert" className="text-lg font-semibold text-stop">{error}</p>}
      <button type="submit" disabled={pending} className={cn(BIG, "bg-stop text-stop-foreground")}>
        {pending ? "Sending…" : "Send report"}
      </button>
      <button type="button" disabled={pending} onClick={onCancel} className={cn(BIG, "border border-input")}>Cancel</button>
    </form>
  );
}
