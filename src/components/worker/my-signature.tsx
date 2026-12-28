"use client";

import { LoaderCircle, Signature } from "lucide-react";
import { useState, useTransition } from "react";
import { saveMySignature } from "@/app/worker/actions";
import { SignaturePad, type TakeSignature } from "@/components/signature-pad";
import { SuccessCheck } from "@/components/success-check";
import { useTranslator } from "@/lib/i18n/client";

/** Workers draw their e-sign once. Signing a timecard uses it. */
export function MySignature({ url }: { url: string | null }) {
  const { t, say } = useTranslator();
  const [drawing, setDrawing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [take, setTake] = useState<TakeSignature | null>(null);
  const [cleared, setCleared] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const open = (on: boolean) => {
    setDrawing(on);
    setSaved(false);
    setTake(null);
    setError(null);
  };
  const save = () =>
    start(async () => {
      try {
        const picture = await take?.();
        if (!picture) return setError("The e-sign could not be read. Draw it again.");
        const form = new FormData();
        form.set("signature", picture, "signature.png");
        const result = await saveMySignature(form);
        if (!result.ok) return setError(result.error);
        open(false);
        setSaved(true);
      } catch {
        setError("No signal. Try again.");
      }
    });

  return (
    <section aria-labelledby="signature-title" className="space-y-4 rounded-xl border bg-card p-5 text-lg">
      <h2 id="signature-title" className="flex items-center gap-2 text-xl font-semibold"><Signature aria-hidden className="size-6 shrink-0" /> {t("My e-sign")}</h2>
      {drawing ? (
        <>
          <p>{t("Sign in the box with your finger.")}</p>
          <SignaturePad key={cleared} label={t("Box for your e-sign")} onChange={(next) => setTake(() => next)} />
          <button
            type="button" disabled={pending} className="block min-h-12 font-semibold underline underline-offset-4"
            onClick={() => {
              setCleared(cleared + 1);
              setTake(null);
              setError(null);
            }}
          >
            {t("Clear and draw again")}
          </button>
          {error && <p role="alert" className="notice-bad">{say(error)}</p>}
          <button type="button" disabled={!take || pending} onClick={save} className="btn-big w-full bg-primary text-primary-foreground">
            {pending && <LoaderCircle aria-hidden className="animate-spin" />} {t("Save my e-sign")}
          </button>
          <button type="button" disabled={pending} onClick={() => open(false)} className="btn-big w-full border border-input bg-card">{t("Back")}</button>
        </>
      ) : (
        <>
          {url ? (
            // eslint-disable-next-line @next/next/no-img-element -- a private link that expires, so it cannot be optimised
            <img src={url} alt={t("Your e-sign")} className="h-28 w-full rounded-lg border bg-white object-contain p-3" />
          ) : (
            <p>{t("You have no e-sign yet.")}</p>
          )}
          <p>{t("You draw it once. It is used only when you sign your timecard.")}</p>
          {saved && (
            <p role="status" className="flex items-center gap-3 rounded-xl border border-go bg-go/10 p-4 font-semibold">
              <SuccessCheck className="size-6" /> {t("Your e-sign is saved.")}
            </p>
          )}
          <button type="button" onClick={() => open(true)} className="btn-big w-full border-2 border-input bg-card">
            {t(url ? "Draw a new e-sign" : "Draw my e-sign")}
          </button>
        </>
      )}
    </section>
  );
}
