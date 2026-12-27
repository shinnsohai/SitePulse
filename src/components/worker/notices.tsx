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

/** Every notice for this worker: to read first, then those read, then those that have ended. */
export function MyNotices({ shown, past }: { shown: WorkerNotice[]; past: WorkerNotice[] }) {
  const { t } = useTranslator();
  const read = shown.filter((n) => n.read_at);
  return (
    <div className="space-y-6">
      <h1 className="font-heading text-3xl font-semibold">{t("Notices")}</h1>
      {shown.length + past.length === 0 && <p className="text-lg text-muted-foreground">{t("There are no notices for you.")}</p>}
      <UnreadNotices notices={shown.filter((n) => !n.read_at)} />
      <NoticeList title={t("Notices you have read")} notices={read} />
      <NoticeList title={t("Old notices")} notices={past} />
    </div>
  );
}

function NoticeList({ title, notices }: { title: string; notices: WorkerNotice[] }) {
  if (notices.length === 0) return null;
  return (
    <section className="space-y-3">
      <h2 className="text-xl font-semibold">{title}</h2>
      <ul className="divide-y rounded-xl border bg-card px-5">
        {notices.map((n) => <li key={n.id} className="space-y-3 py-4"><Posted notice={n} /><Content notice={n} /></li>)}
      </ul>
    </section>
  );
}

function Posted({ notice: n }: { notice: WorkerNotice }) {
  const { t, dateTime } = useTranslator();
  return (
    <p className="text-base text-muted-foreground">
      {n.edited_at ? t("Changed {date}", { date: dateTime(n.edited_at) }) : dateTime(n.created_at)}
    </p>
  );
}

function Content({ notice: n }: { notice: WorkerNotice }) {
  const { t } = useTranslator();
  return (
    <>
      <p lang={n.language} className="text-lg break-words whitespace-pre-line">{n.body}</p>
      {n.photos.map((src, i) => (
        <a key={src} href={src} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border bg-muted">
          {/* eslint-disable-next-line @next/next/no-img-element -- a private link that expires, so it cannot be optimised */}
          <img src={src} alt={t("Photo {n}", { n: i + 1 })} loading="lazy" className="max-h-96 w-full object-contain" />
        </a>
      ))}
    </>
  );
}

function NoticeCard({ notice: n }: { notice: WorkerNotice }) {
  const { t, say } = useTranslator();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const read = () =>
    start(async () => {
      setError(null);
      try {
        const result = await markNoticeRead(n.id, n.edited_at);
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
        <Posted notice={n} />
      </div>
      <Content notice={n} />
      {error && <p role="alert" className="notice-bad">{say(error)}</p>}
      <button type="button" disabled={pending} onClick={read} className="btn-big w-full border-2 border-foreground bg-card">
        {pending ? <LoaderCircle aria-hidden className="animate-spin" /> : <Check aria-hidden />} {t("I have read this")}
      </button>
    </article>
  );
}
