"use client";

import { Hourglass, ScanFace, TriangleAlert } from "lucide-react";
import Link from "next/link";
import type { FaceChange } from "@/lib/database.types";
import { useTranslator } from "@/lib/i18n/client";

type Props = {
  /** A link to the face that clocking uses now. */
  photo: string | null;
  /** The latest new face they sent. */
  change: Pick<FaceChange, "status" | "decision_note"> | null;
};

export function MyFace({ photo, change }: Props) {
  const { t } = useTranslator();
  return (
    <section aria-labelledby="face-title" className="space-y-4 rounded-xl border bg-card p-5 text-lg">
      <h2 id="face-title" className="flex items-center gap-2 text-xl font-semibold"><ScanFace aria-hidden className="size-6 shrink-0" /> {t("My face")}</h2>
      {photo && (
        // eslint-disable-next-line @next/next/no-img-element -- a private link that expires, so it cannot be optimised
        <img src={photo} alt={t("Your photo")} className="size-32 rounded-2xl border object-cover" />
      )}
      {change?.status === "Waiting" ? (
        <p role="status" className="flex items-start gap-2 font-semibold">
          <Hourglass aria-hidden className="mt-1 size-5 shrink-0" /> {t("New face sent. Your old face works until your supervisor has checked it.")}
        </p>
      ) : (
        <>
          {change?.status === "Rejected" && (
            <div className="space-y-1">
              <p className="flex items-center gap-2 font-semibold text-destructive"><TriangleAlert aria-hidden className="size-5 shrink-0" /> {t("Your new face was not accepted")}</p>
              {change.decision_note && <p className="break-words"><strong className="font-semibold">{t("Answer:")}</strong> {change.decision_note}</p>}
            </div>
          )}
          <p>{t("If the face check often fails, send a new photo of your face.")}</p>
          <Link href="/worker/face" className="btn-big w-full border-2 border-input bg-card">{t("Change my face")}</Link>
        </>
      )}
    </section>
  );
}
