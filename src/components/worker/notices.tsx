"use client";

import { Check, LoaderCircle, Megaphone } from "lucide-react";
import { useState, useTransition } from "react";
import { markNoticeRead } from "@/app/worker/actions";
import { useTranslator } from "@/lib/i18n/client";
import type { WorkerNotice } from "@/lib/notices";

/** Notices the worker has not read yet. Clocking in works without reading them. */
export function UnreadNotices({ notices }: { notices: WorkerNotice[] }) {
  const { t } = useTranslator();
  if (notices.length === 0) return null;
  return (
    <section aria-label={t("Notice")} className="space-y-3">
      {notices.map((n) => <NoticeCard key={n.id} notice={n} />)}
    </section>
  );
}

function NoticeCard({ notice: n }: { notice: WorkerNotice }) {
  const { t, say, dateTime } = useTranslator();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const read = () =>
    start(async () => {
      setError(null);
      try {
        const result = await markNoticeRead(n.id);
        if (!result.ok) setError(result.error);
      } catch {
        setError("No signal. Try again.");
      }
    });
  return (
    <article className="space-y-3 rounded-xl border-2 border-foreground bg-card p-5">
      <div className="flex flex-wrap items-center gap-x-2">
        <Megaphone aria-hidden className="size-6 shrink-0" />
        <h2 className="text-lg font-semibold">{t("Notice")}</h2>
        <p className="text-base text-muted-foreground">{dateTime(n.created_at)}</p>
      </div>
      <p lang={n.language} className="text-lg break-words whitespace-pre-line">{n.body}</p>
      {error && <p role="alert" className="notice-bad">{say(error)}</p>}
      <button type="button" disabled={pending} onClick={read} className="btn-big w-full border-2 border-foreground bg-card">
        {pending ? <LoaderCircle aria-hidden className="animate-spin" /> : <Check aria-hidden />} {t("I have read this")}
      </button>
    </article>
  );
}
