"use client";

import { Camera, FileText, ImageOff, Images, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ActionResult } from "@/lib/action-result";
import { isPdf } from "@/lib/certificates";
import { useTranslator } from "@/lib/i18n/client";
import { shrinkPhoto } from "@/lib/photo-client";
import { MAX_PHOTO_MB, MAX_PHOTOS } from "@/lib/photo-limits";
import { cn } from "@/lib/utils";

/** A new picture holds a blob; one that is already saved holds its path. */
type Photo = { key: string; url: string | null; blob?: Blob; path?: string; pdf?: boolean };

const savedPhoto = ({ path, url }: { path: string; url: string | null }): Photo => ({ key: path, path, url, pdf: isPdf(path) });

/** A certificate has small print, and goes straight to storage, so its photos may be bigger. */
const DOCUMENT = { maxSide: 2200, maxBytes: 2_500_000 };

/** Photos being put together before a form is submitted. Nothing is uploaded until then. */
export function usePhotoDraft(max = MAX_PHOTOS, saved: { path: string; url: string | null }[] = [], { pdf = false } = {}) {
  const { t } = useTranslator();
  const [photos, setPhotos] = useState<Photo[]>(() => saved.map(savedPhoto));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const urls = useRef<string[]>([]);
  useEffect(() => {
    const made = urls.current;
    return () => made.splice(0).forEach((url) => URL.revokeObjectURL(url));
  }, []);

  /** Adds the files, or puts the first one in place of `replaceKey`. */
  async function add(files: File[], replaceKey?: string) {
    const room = replaceKey ? 1 : max - photos.length;
    const tooMany = max === 1 ? t("You can add one photo.") : t(pdf ? "You can add up to {max} files." : "You can add up to {max} photos.", { max });
    const problems = files.length > room ? [tooMany] : [];
    setBusy(true);
    const made: Photo[] = [];
    // One at a time: large photos take a lot of memory on a phone.
    for (const file of files.slice(0, room)) {
      const isDocument = pdf && file.type === "application/pdf";
      const result = isDocument ? checkPdf(file) : await shrinkPhoto(file, pdf ? DOCUMENT : undefined);
      if ("error" in result) {
        problems.push(t(result.error, { name: file.name, mb: MAX_PHOTO_MB }));
        continue;
      }
      const url = URL.createObjectURL(result.blob);
      urls.current.push(url);
      made.push({ key: url, url, blob: result.blob, pdf: isDocument });
    }
    setPhotos((list) =>
      replaceKey ? list.map((p) => (p.key === replaceKey ? (made[0] ?? p) : p)) : [...list, ...made],
    );
    setError(problems.join(" ") || null);
    setBusy(false);
  }

  return {
    max,
    pdf,
    photos,
    busy,
    error,
    add,
    remove: (key: string) => setPhotos((list) => list.filter((p) => p.key !== key)),
    /** Starts from photos that are already saved. */
    load: (links: { path: string; url: string | null }[]) =>
      setPhotos(links.map(savedPhoto)),
    /** Adds new photos as "photos" and saved ones to keep as "keep". */
    appendTo(form: FormData) {
      for (const p of photos) {
        if (p.blob) form.append("photos", p.blob, "photo.jpg");
        else if (p.path) form.append("keep", p.path);
      }
    },
    /** Sends the new files straight to storage, and gives the paths of all of them in order. */
    async upload(start: (kinds: ("jpg" | "pdf")[]) => Promise<ActionResult<{ path: string; url: string }[]>>): Promise<ActionResult<string[]>> {
      const fresh = photos.filter((p) => p.blob);
      const links = fresh.length > 0 ? await start(fresh.map((p) => (p.pdf ? "pdf" : "jpg"))) : { ok: true as const, data: [] };
      if (!links.ok) return links;
      const sent = await Promise.all(
        fresh.map(async (p, i) => {
          const response = await fetch(links.data[i].url, {
            method: "PUT",
            headers: { "content-type": p.pdf ? "application/pdf" : "image/jpeg" },
            body: p.blob,
          }).catch(() => null);
          return response?.ok ?? false;
        }),
      );
      if (sent.includes(false)) return { ok: false, error: "A file did not arrive. Choose it again." };
      return { ok: true, data: photos.map((p) => p.path ?? links.data[fresh.indexOf(p)].path) };
    },
  };
}

function checkPdf(file: File): { blob: Blob } | { error: "{name} is larger than {mb} MB." } {
  return file.size > MAX_PHOTO_MB * 1024 * 1024 ? { error: "{name} is larger than {mb} MB." } : { blob: file };
}

type Props = {
  label: string;
  draft: ReturnType<typeof usePhotoDraft>;
  hint?: string;
  /** Bigger text and buttons for workers, and a button that opens the phone's camera. */
  large?: boolean;
};

export function PhotoPicker({ label, draft, hint, large }: Props) {
  const { t } = useTranslator();
  const control = cn(
    "flex cursor-pointer items-center justify-center gap-2 rounded-full border border-input font-semibold focus-within:ring-3 focus-within:ring-ring",
    draft.busy && "pointer-events-none opacity-50",
  );
  const small = cn(control, "flex-1", large ? "min-h-12 text-base" : "min-h-9 text-sm");
  return (
    <fieldset className="space-y-3">
      <legend className={cn("mb-2", large ? "text-lg font-semibold" : "text-sm font-medium")}>
        {t("{label} ({n} of {max})", { label, n: draft.photos.length, max: draft.max })}
      </legend>
      {draft.photos.length > 0 && (
        <ul className="grid grid-cols-2 gap-3">
          {draft.photos.map((p, i) => (
            <li key={p.key} className="space-y-2">
              <div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-lg bg-muted">
                {p.pdf ? (
                  <a href={p.url ?? undefined} target="_blank" rel="noreferrer" className="flex flex-col items-center gap-1 font-semibold underline underline-offset-4">
                    <FileText aria-hidden className="size-8" /> PDF {i + 1}
                  </a>
                ) : p.url ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a local preview or a private link
                  <img src={p.url} alt={t("Photo {n}", { n: i + 1 })} className="size-full object-contain" />
                ) : (
                  <ImageOff aria-hidden className="size-8 text-muted-foreground/60" />
                )}
              </div>
              <div className="flex gap-2">
                <label className={small}>
                  <RefreshCw aria-hidden className="size-4" />
                  <span className="sr-only">{t("Change photo {n}", { n: i + 1 })}</span>
                  <FileInput pdf={draft.pdf} onFiles={(files) => draft.add(files, p.key)} />
                </label>
                <button
                  type="button"
                  aria-label={t("Remove photo {n}", { n: i + 1 })}
                  className={cn(small, "text-destructive outline-none focus-visible:ring-3 focus-visible:ring-ring")}
                  onClick={() => draft.remove(p.key)}
                >
                  <Trash2 aria-hidden className="size-4" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {draft.photos.length < draft.max && (
        <div className="space-y-3">
          {/* Some phones offer only the gallery unless the camera is asked for. */}
          {large && (
            <label className={cn(control, "min-h-14 text-lg")}>
              <Camera aria-hidden className="size-5 shrink-0" /> {t("Take photo")}
              <FileInput camera onFiles={(files) => draft.add(files)} />
            </label>
          )}
          <label className={cn(control, large ? "min-h-14 py-2 text-lg" : "min-h-10 text-sm")}>
            <Images aria-hidden className="size-5 shrink-0" /> {t(draft.busy ? "Reading photos…" : draft.pdf ? "Choose photos or PDF" : large ? "Choose photos" : "Add photos")}
            <FileInput pdf={draft.pdf} multiple={draft.max > 1} onFiles={(files) => draft.add(files)} />
          </label>
        </div>
      )}
      <p className={cn("text-muted-foreground", large ? "text-base" : "text-xs")}>
        {hint} {t("Up to {mb} MB each.", { mb: MAX_PHOTO_MB })}
      </p>
      {draft.error && <p role="alert" className="font-semibold text-destructive">{draft.error}</p>}
    </fieldset>
  );
}

function FileInput({ multiple, camera, pdf, onFiles }: { multiple?: boolean; camera?: boolean; pdf?: boolean; onFiles: (files: File[]) => void }) {
  return (
    <input
      type="file"
      accept={pdf ? "image/*,application/pdf" : "image/*"}
      multiple={multiple}
      capture={camera ? "environment" : undefined}
      className="sr-only"
      onChange={(e) => {
        const files = [...(e.target.files ?? [])];
        e.target.value = ""; // so that the same photo can be chosen again
        if (files.length > 0) onFiles(files);
      }}
    />
  );
}
