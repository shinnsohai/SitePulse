"use client";

import { Camera, ImageOff, Plus, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { registerPpe, reportDamagedPpe, submitPpePhotos } from "@/app/worker/actions";
import { PhotoPicker, usePhotoDraft } from "@/components/photo-picker";
import { SuccessCheck } from "@/components/success-check";
import type { ListItem, PpeReportRow, PpeSubItem } from "@/lib/database.types";
import { useTranslator } from "@/lib/i18n/client";
import type { Phrase } from "@/lib/i18n/phrases";
import { cn } from "@/lib/utils";

type Item = Pick<
  PpeReportRow,
  "id" | "item_name" | "sub_item_name" | "issued_on" | "status" | "damage_note" | "damage_reported_at"
> & {
  /** Links, or null for a photo that could not be loaded. */
  photos: (string | null)[];
};
type Kind = "damage" | "proof";
type Types = {
  items: Pick<ListItem, "id" | "name">[];
  subItems: Pick<PpeSubItem, "id" | "name" | "ppe_item_id">[];
};

const SENT: Record<Kind | "added", Phrase> = {
  damage: "Report sent. Do not use the damaged item.",
  proof: "Photos sent.",
  added: "PPE added to your list.",
};

const BIG = "flex min-h-14 w-full items-center justify-center gap-2 rounded-full px-5 text-lg font-semibold disabled:opacity-50";

/** `types` is what the worker may add: the active PPE types and sub-categories that admins keep. */
export function PpeList({ items, types, today }: { items: Item[]; types: Types; today: string }) {
  const { t, date, dateTime } = useTranslator();
  const [adding, setAdding] = useState(false);
  const [reporting, setReporting] = useState<{ id: string; kind: Kind } | null>(null);
  const [sent, setSent] = useState<Kind | "added" | null>(null);
  const open = (id: string, kind: Kind) => {
    setSent(null);
    setAdding(false);
    setReporting({ id, kind });
  };

  return (
    <div className="space-y-5">
      <h1 className="font-heading text-3xl font-semibold">{t("My PPE")}</h1>
      {sent && (
        <p role="status" className="flex items-center gap-3 rounded-xl border border-go bg-go/10 p-4 text-lg font-semibold">
          <SuccessCheck className="size-6" />{t(SENT[sent])}
        </p>
      )}
      {adding ? (
        <AddForm
          types={types}
          today={today}
          onCancel={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            setSent("added");
            window.scrollTo({ top: 0 });
          }}
        />
      ) : (
        types.items.length > 0 && (
          <button
            type="button"
            className={cn(BIG, "bg-primary text-primary-foreground")}
            onClick={() => {
              setSent(null);
              setReporting(null);
              setAdding(true);
            }}
          >
            <Plus aria-hidden className="size-5" /> {t("Add my PPE")}
          </button>
        )
      )}
      {items.length === 0 && !adding && (
        <p className="py-10 text-center text-lg text-muted-foreground">
          {t(types.items.length > 0 ? "No PPE is recorded for you. Add the items you have now." : "No PPE is recorded for you. Ask your supervisor if you were given any.")}
        </p>
      )}
      <ul className="space-y-5">
        {items.map((item) => (
          <li key={item.id} className={cn("overflow-hidden rounded-xl border bg-card", item.status === "Damaged" && "border-stop")}>
            {item.photos.length === 0 ? (
              <p className="flex aspect-[4/3] flex-col items-center justify-center gap-2 bg-muted text-base text-muted-foreground">
                <ImageOff aria-hidden className="size-8" /> {t("No photo")}
              </p>
            ) : (
              <ul className={cn("grid gap-0.5 bg-muted", item.photos.length > 1 && "grid-cols-2")}>
                {item.photos.map((url, i) => (
                  <li key={i} className="flex aspect-[4/3] items-center justify-center">
                    {url ? (
                      <a href={url} target="_blank" rel="noreferrer" className="size-full">
                        {/* eslint-disable-next-line @next/next/no-img-element -- a private link that expires, so it cannot be optimised */}
                        <img src={url} alt={t("Proof photo {n} of {item}", { n: i + 1, item: item.item_name })} className="size-full object-contain" />
                      </a>
                    ) : (
                      <ImageOff aria-hidden className="size-8 text-muted-foreground" />
                    )}
                  </li>
                ))}
              </ul>
            )}
            <div className="space-y-4 p-4">
              <div>
                <h2 className="text-xl font-semibold">{item.item_name}</h2>
                {item.sub_item_name && <p className="text-lg">{item.sub_item_name}</p>}
                <p className="text-lg text-muted-foreground">
                  {item.issued_on ? t("Issued {date}", { date: date(item.issued_on) }) : t("Issue date not recorded")}
                </p>
              </div>
              {item.status === "Damaged" ? (
                <div className="rounded-lg bg-stop/10 p-3 text-base">
                  <p className="flex items-center gap-2 font-semibold">
                    <TriangleAlert aria-hidden className="size-5 shrink-0 text-stop" /> {t("Damage reported")}
                  </p>
                  {item.damage_reported_at && <p>{dateTime(item.damage_reported_at)}</p>}
                  <p className="mt-1 break-words whitespace-pre-line">{item.damage_note}</p>
                </div>
              ) : reporting?.id === item.id ? (
                <PhotoForm
                  key={reporting.kind}
                  id={item.id}
                  kind={reporting.kind}
                  onCancel={() => setReporting(null)}
                  onSent={() => {
                    setReporting(null);
                    setSent(reporting.kind);
                    window.scrollTo({ top: 0 });
                  }}
                />
              ) : (
                <div className="space-y-3">
                  {item.photos.length === 0 && (
                    <button type="button" className={cn(BIG, "border border-input")} onClick={() => open(item.id, "proof")}>
                      <Camera aria-hidden className="size-5" /> {t("Add photos")}
                    </button>
                  )}
                  <button type="button" className={cn(BIG, "border border-stop text-stop")} onClick={() => open(item.id, "damage")}>
                    <TriangleAlert aria-hidden className="size-5" /> {t("Report damage")}
                  </button>
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AddForm(p: { types: Types; today: string; onCancel: () => void; onAdded: () => void }) {
  const { t, say } = useTranslator();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [itemId, setItemId] = useState("");
  const draft = usePhotoDraft();
  const subItems = p.types.subItems.filter((s) => s.ppe_item_id === itemId);

  return (
    <form
      aria-label={t("Add my PPE")}
      className="space-y-5 rounded-xl border bg-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        draft.appendTo(form);
        setError(null);
        start(async () => {
          try {
            const result = await registerPpe(form);
            if (!result.ok) return setError(result.error);
            router.refresh();
            p.onAdded();
          } catch {
            setError("No connection. Your PPE was not confirmed. Try again.");
          }
        });
      }}
    >
      <h2 className="text-xl font-semibold">{t("Add my PPE")}</h2>
      <label className="block">
        <span className="field-label">{t("PPE")}</span>
        <select name="ppe_item_id" required className="select-big" value={itemId} onChange={(e) => setItemId(e.target.value)}>
          <option value="">{t("Choose PPE")}</option>
          {p.types.items.map((i) => (
            <option key={i.id} value={i.id}>{i.name}</option>
          ))}
        </select>
      </label>
      {subItems.length > 0 ? (
        <label className="block">
          <span className="field-label">{t("Type or size")}</span>
          <select key={itemId} name="ppe_sub_item_id" required className="select-big">
            <option value="">{t("Choose type or size")}</option>
            {subItems.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </label>
      ) : (
        <input type="hidden" name="ppe_sub_item_id" value="" />
      )}
      <label className="block">
        <span className="field-label">{t("Date you got it")}</span>
        <input type="date" name="issued_on" max={p.today} className="select-big" />
        <span className="mt-1 block text-base text-muted-foreground">{t("Leave empty if you do not know.")}</span>
      </label>
      <PhotoPicker large label={t("Photos of this PPE")} hint={t("At least one. You cannot change them after sending.")} draft={draft} />
      {error && <p role="alert" className="text-lg font-semibold text-stop">{say(error)}</p>}
      <button
        type="submit"
        disabled={pending || draft.busy || draft.photos.length === 0}
        className={cn(BIG, "bg-primary text-primary-foreground")}
      >
        {t(pending ? "Sending…" : "Add to my PPE")}
      </button>
      <button type="button" disabled={pending} onClick={p.onCancel} className={cn(BIG, "border border-input")}>{t("Cancel")}</button>
    </form>
  );
}

function PhotoForm({ id, kind, onCancel, onSent }: { id: string; kind: Kind; onCancel: () => void; onSent: () => void }) {
  const { t, say } = useTranslator();
  const router = useRouter();
  const noteId = useId();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const draft = usePhotoDraft();
  const damage = kind === "damage";

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        form.set("issue_id", id);
        draft.appendTo(form);
        setError(null);
        start(async () => {
          try {
            const result = await (damage ? reportDamagedPpe(form) : submitPpePhotos(form));
            if (!result.ok) return setError(result.error);
            router.refresh();
            onSent();
          } catch {
            setError(damage ? "No connection. Your report was not confirmed. Try again." : "No connection. Your photos were not confirmed. Try again.");
          }
        });
      }}
    >
      {damage && (
        <div className="space-y-2">
          <label htmlFor={noteId} className="text-lg font-semibold">{t("What is wrong?")}</label>
          <textarea
            id={noteId}
            name="note"
            required
            maxLength={300}
            rows={3}
            placeholder={t("For example: strap is torn")}
            className="w-full rounded-lg border border-input bg-card p-3 text-lg outline-none focus-visible:ring-3 focus-visible:ring-ring"
          />
        </div>
      )}
      <PhotoPicker
        large
        label={t(damage ? "Photos of the damage" : "Photos of this PPE")}
        hint={damage ? undefined : t("Check them first: you cannot change them after sending.")}
        draft={draft}
      />
      {error && <p role="alert" className="text-lg font-semibold text-stop">{say(error)}</p>}
      <button
        type="submit"
        disabled={pending || draft.busy || (!damage && draft.photos.length === 0)}
        className={cn(BIG, damage ? "bg-stop text-stop-foreground" : "bg-primary text-primary-foreground")}
      >
        {t(pending ? "Sending…" : damage ? "Send report" : "Send photos")}
      </button>
      <button type="button" disabled={pending} onClick={onCancel} className={cn(BIG, "border border-input")}>{t("Cancel")}</button>
    </form>
  );
}
