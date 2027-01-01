"use client";

import { CloudOff, CloudUpload, TriangleAlert } from "lucide-react";
import { useTranslator } from "@/lib/i18n/client";
import { forgetWaiting, type Waiting } from "@/lib/offline-client";

/** The clockings on this phone that the server does not have, or that an admin must look at. */
export function WaitingNote({ waiting, names }: { waiting: Waiting[]; names?: boolean }) {
  const { t, dateTime } = useTranslator();
  const line = (w: Waiting) => {
    const what = t(w.type === "in" ? "Clock in, {time}" : "Clock out, {time}", { time: dateTime(new Date(w.savedAt).toISOString()) });
    return names ? `${w.name}: ${what}` : what;
  };
  const unsent = waiting.filter((w) => !w.answer);
  const LINES = 5;
  return (
    <>
      {unsent.length > 0 && (
        <section role="status" className="space-y-2 rounded-xl border-2 border-caution bg-card p-5">
          <h2 className="flex items-center gap-2 text-lg font-semibold"><CloudUpload aria-hidden className="size-6 shrink-0" /> {t("Waiting to send: {count}", { count: unsent.length })}</h2>
          <ul className="text-base">{unsent.slice(-LINES).map((w) => <li key={w.key}>{line(w)}</li>)}</ul>
          <p className="text-base">{t("Sent by itself when there is internet. Do not clear the data of this browser.")}</p>
        </section>
      )}
      {waiting.filter((w) => w.answer).map((w) => (
        <section key={w.key} role="alert" className="space-y-3 rounded-xl border-2 border-caution bg-card p-5">
          <p className="flex items-center gap-2 text-lg font-semibold"><TriangleAlert aria-hidden className="size-6 shrink-0" /> {line(w)}</p>
          <p className="text-base">{t(w.answer === "held" ? "This does not fit your other times. Your supervisor will check it." : "This could not be sent. Tell your supervisor the time.")}</p>
          <button type="button" className="btn-big w-full border border-input bg-card" onClick={() => void forgetWaiting(w.key)}>{t("OK")}</button>
        </section>
      ))}
    </>
  );
}

export const NoInternet = () => {
  const { t } = useTranslator();
  return (
    <p role="status" className="flex items-center justify-center gap-2 bg-caution px-5 py-3 text-lg font-semibold">
      <CloudOff aria-hidden className="size-6 shrink-0" /> {t("No internet. You can still clock in and out.")}
    </p>
  );
};

/** After a clocking that stays on the phone for now. */
export function SavedHere({ type, at, who, onDone }: { type: "in" | "out"; at: number; who?: string; onDone: () => void }) {
  const { t, dateTime } = useTranslator();
  return (
    <div className="space-y-5">
      <div role="status" className="space-y-3 rounded-xl border-2 border-caution bg-card p-5">
        <h1 className="flex items-center gap-3 font-heading text-3xl font-semibold"><CloudUpload aria-hidden className="size-10 shrink-0" /> {t("Saved on this phone")}</h1>
        {who && <p className="font-heading text-2xl font-semibold">{who}</p>}
        <p className="text-xl font-semibold">{t(type === "in" ? "Clock in, {time}" : "Clock out, {time}", { time: dateTime(new Date(at).toISOString()) })}</p>
        <p className="text-lg">{t("Sent by itself when there is internet. Do not clear the data of this browser.")}</p>
        <p className="text-lg">{t("On an iPhone, open this app again when you have internet.")}</p>
      </div>
      <button type="button" className="btn-big w-full bg-primary text-primary-foreground" onClick={onDone}>{t("Done")}</button>
    </div>
  );
}
