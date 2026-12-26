"use client";

import { LoaderCircle, MessageSquareWarning } from "lucide-react";
import { useState, useTransition } from "react";
import { reportWrongDetails } from "@/app/worker/actions";
import { ExpiryText } from "@/components/worker/expiry-warnings";
import type { DetailReport } from "@/lib/database.types";
import { isUrgent } from "@/lib/expiry";
import { useTranslator } from "@/lib/i18n/client";
import type { WorkerNotice } from "@/lib/notices";
import { cn } from "@/lib/utils";

type Props = {
  details: {
    full_name: string;
    worker_code: string;
    trade: string | null;
    permits: { name: string; expires_on: string | null }[];
    /** Each package with its site and the worker's areas. */
    packages: string[];
    sites: string[];
    /** Mostly hidden: only the end of the number. */
    work_permit: string | null;
    wp_expires_on: string | null;
  };
  /** The latest report that something is wrong. */
  report: Pick<DetailReport, "note" | "created_at" | "resolved_at" | "reply"> | null;
  /** Notices that the worker has read and that still count. */
  notices: WorkerNotice[];
  today: string;
  /** Shown after the details. */
  children?: React.ReactNode;
};

export function MyDetails({ details: d, report, notices, today, children }: Props) {
  const { t, dateTime } = useTranslator();
  const [writing, setWriting] = useState(false);
  const none = <span className="font-normal text-muted-foreground">{t("Not recorded")}</span>;
  const expiry = (date: string | null) =>
    date && <p className={cn("text-base font-normal", isUrgent(date, today) && "font-semibold text-destructive")}><ExpiryText date={date} today={today} /></p>;
  const list = (items: string[]) => (items.length > 0 ? <ul className="space-y-1">{items.map((i) => <li key={i}>{i}</li>)}</ul> : none);

  return (
    <div className="space-y-6">
      <h1 className="font-heading text-3xl font-semibold">{t("My details")}</h1>
      <dl className="divide-y rounded-xl border bg-card px-5 py-1">
        <Row label={t("Name")}>{d.full_name}</Row>
        <Row label={t("Worker ID")}><span className="font-mono">{d.worker_code}</span></Row>
        <Row label={t("Trade")}>{d.trade ?? none}</Row>
        <Row label={t("Permits for work")}>
          {d.permits.length > 0 ? (
            <ul className="space-y-2">{d.permits.map((p) => <li key={p.name}>{p.name}{expiry(p.expires_on)}</li>)}</ul>
          ) : none}
        </Row>
        {(d.work_permit || d.wp_expires_on) && (
          <Row label={t("Work permit")}><span className="font-mono">{d.work_permit}</span>{expiry(d.wp_expires_on)}</Row>
        )}
        <Row label={t("Site")}>{list(d.sites)}</Row>
        <Row label={t("Packages")}>{list(d.packages)}</Row>
      </dl>

      {report && (
        <section role="status" className="space-y-1 rounded-xl border bg-card p-5 text-lg">
          <h2 className="font-semibold">{t(report.resolved_at ? "Your supervisor has checked your report" : "Report sent. Your supervisor will check it.")}</h2>
          <p className="text-base text-muted-foreground">{dateTime(report.resolved_at ?? report.created_at)}</p>
          <p className="break-words">{report.note}</p>
          {report.reply && <p className="break-words"><strong className="font-semibold">{t("Answer:")}</strong> {report.reply}</p>}
        </section>
      )}
      {writing ? (
        <ReportForm onClose={() => setWriting(false)} />
      ) : (
        (!report || report.resolved_at) && (
          <button type="button" className="btn-big w-full border-2 border-input bg-card" onClick={() => setWriting(true)}>
            <MessageSquareWarning aria-hidden /> {t("Something is wrong")}
          </button>
        )
      )}

      {children}

      {notices.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-xl font-semibold">{t("Notices you have read")}</h2>
          <ul className="divide-y rounded-xl border bg-card px-5">
            {notices.map((n) => (
              <li key={n.id} className="py-4">
                <p className="text-base text-muted-foreground">{dateTime(n.created_at)}</p>
                <p lang={n.language} className="text-lg break-words whitespace-pre-line">{n.body}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="py-3">
      <dt className="text-base text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold break-words">{children}</dd>
    </div>
  );
}

function ReportForm({ onClose }: { onClose: () => void }) {
  const { t, say } = useTranslator();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="space-y-4 rounded-xl border bg-card p-5"
      // Not the action prop, which would empty the form after an error.
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        setError(null);
        start(async () => {
          try {
            const result = await reportWrongDetails(form);
            if (result.ok) onClose();
            else setError(result.error);
          } catch {
            setError("No signal. Refresh the page to see if it was sent.");
          }
        });
      }}
    >
      <label className="block">
        <span className="field-label">{t("What is wrong?")}</span>
        <textarea name="note" required maxLength={300} rows={3} placeholder={t("My trade is not correct")} className="input-big h-auto py-3" />
      </label>
      {error && <p role="alert" className="notice-bad">{say(error)}</p>}
      <button type="submit" disabled={pending} className="btn-big w-full bg-primary text-primary-foreground">
        {pending && <LoaderCircle aria-hidden className="animate-spin" />} {t("Send")}
      </button>
      <button type="button" className="btn-big w-full border border-input bg-card" onClick={onClose}>{t("Back")}</button>
    </form>
  );
}
