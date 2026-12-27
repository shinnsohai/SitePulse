"use client";

import { LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { enrollFace, sendNewFace } from "@/app/worker/actions";
import { FaceCamera } from "@/components/worker/face-camera";
import type { Capture } from "@/lib/face-client";
import { useTranslator } from "@/lib/i18n/client";

/** Registers the first face, or with `change` sends a new one to be checked. */
export function EnrollFace({ change }: { change?: boolean }) {
  const { t, say } = useTranslator();
  const router = useRouter();
  const [shot, setShot] = useState<{ capture: Capture; url: string } | null>(null);
  const [error, setError] = useState("");
  const [saving, startSaving] = useTransition();

  useEffect(() => {
    if (shot) return () => URL.revokeObjectURL(shot.url);
  }, [shot]);

  if (!shot) {
    return (
      <FaceCamera
        mode="enroll"
        onCapture={(capture) => {
          setError("");
          setShot({ capture, url: URL.createObjectURL(capture.photo) });
        }}
      />
    );
  }

  const save = () =>
    startSaving(async () => {
      const form = new FormData();
      form.set("photo", shot.capture.photo, "photo.jpg");
      form.set("descriptor", JSON.stringify(shot.capture.descriptor));
      try {
        const result = await (change ? sendNewFace : enrollFace)(form);
        if (result.ok) router.replace(change ? "/worker/details" : "/worker");
        else setError(result.error);
      } catch {
        setError("No connection. Check your signal, then try again.");
      }
    });

  return (
    <div className="space-y-4">
      {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
      <img
        src={shot.url}
        alt={t("Your photo")}
        className="mx-auto aspect-square w-full max-w-sm -scale-x-100 rounded-3xl object-cover"
      />
      <p className="text-center font-heading text-2xl font-semibold">{t("Is your face clear?")}</p>
      {error && <p role="alert" className="notice-bad">{say(error)}</p>}
      <button
        type="button"
        disabled={saving}
        className="btn-big w-full bg-go text-go-foreground"
        onClick={save}
      >
        {saving && <LoaderCircle aria-hidden className="animate-spin" />}
        {t(saving ? "Saving…" : change ? "Yes, send it" : "Yes, save it")}
      </button>
      <button
        type="button"
        disabled={saving}
        className="btn-big w-full border border-input bg-card"
        onClick={() => setShot(null)}
      >
        {t("Take it again")}
      </button>
    </div>
  );
}
