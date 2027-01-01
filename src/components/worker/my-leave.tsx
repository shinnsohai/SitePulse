"use client";

import { Ban, CalendarPlus, CircleCheck, FileImage, Hourglass, LoaderCircle, TriangleAlert } from "lucide-react";
import { useState, useTransition } from "react";
import type { MyLeaveRequest } from "@/app/worker/(portal)/leave/page";
import { askForLeave, withdrawLeave } from "@/app/worker/actions";
import { PhotoPicker, usePhotoDraft } from "@/components/photo-picker";
import { SuccessCheck } from "@/components/success-check";
import { useTranslator } from "@/lib/i18n/client";
import type { Phrase } from "@/lib/i18n/phrases";
import { ASK_KINDS, leaveDays } from "@/lib/leave";
import type { LeaveBalance } from "@/lib/leave-balance";

type Props = {
  /** Latest leave first. */
  requests: MyLeaveRequest[];
  /** Null until the office has entered when they started work. */
  balance: LeaveBalance | null;
  /** The first and last day that can be asked for. */
  earliest: string;
  latest: string;
};

export function MyLeave({ requests, balance, earliest, latest }: Props) {
  const { t } = useTranslator();
  const [asking, setAsking] = useState(false);
  const [sent, setSent] = useState(false);
  return (
    <div className="space-y-5">
      <h1 className="font-heading text-3xl font-semibold">{t("Leave and MC")}</h1>
      {sent && (
        <p role="status" className="flex items-center gap-3 rounded-xl border border-go bg-go/10 p-4 text-lg font-semibold">
          <SuccessCheck className="size-6" /> {t("Request sent. Look here for the answer.")}
        </p>
      )}
      {balance && <Balance balance={balance} />}
      {asking ? (
        <LeaveForm
          earliest={earliest}
          latest={latest}
          onClose={(done) => {
            setAsking(false);
            setSent(done);
            window.scrollTo({ top: 0 });
          }}
        />
      ) : (
        <button
          type="button"
          className="btn-big w-full bg-primary text-primary-foreground"
          onClick={() => {
            setSent(false);
            setAsking(true);
          }}
        >
          <CalendarPlus aria-hidden /> {t("Ask for leave")}
        </button>
      )}
      {requests.length === 0 && !asking && <p className="py-8 text-center text-lg text-muted-foreground">{t("You have not asked for leave yet.")}</p>}
      <ul className="space-y-4">{requests.map((r) => <Request key={r.id} request={r} />)}</ul>
    </div>
  );
}

function Balance({ balance: b }: { balance: LeaveBalance }) {
  const { t, date } = useTranslator();
  const days = (n: number) => (n === 1 ? t("1 day") : t("{days} days", { days: Math.max(0, n) }));
  const rows = [
    { name: "Annual leave", text: b.annual.from ? t("From {date}", { date: date(b.annual.from) }) : days(b.annual.left) },
    { name: "MC", text: days(b.sick.left) },
    { name: "Hospital leave", text: days(b.hospital.left) },
  ] satisfies { name: Phrase; text: string }[];
  return (
    <section aria-labelledby="balance-title" className="space-y-2 rounded-xl border bg-card p-5 text-lg">
      <h2 id="balance-title" className="text-xl font-semibold">{t("Paid leave you have left in {year}", { year: b.year })}</h2>
      <dl className="divide-y">
        {rows.map((r) => <div key={r.name} className="flex flex-wrap justify-between gap-x-4 py-2"><dt>{t(r.name)}</dt><dd className="font-semibold">{r.text}</dd></div>)}
      </dl>
      <p className="text-base text-muted-foreground">{t("Urgent leave uses your annual leave. Rest days and public holidays are not counted.")}</p>
    </section>
  );
}

const STATUS = {
  Pending: { icon: Hourglass, label: "Waiting for an answer" },
  Approved: { icon: CircleCheck, label: "Approved" },
  Rejected: { icon: TriangleAlert, label: "Not approved" },
  Cancelled: { icon: Ban, label: "Cancelled by your supervisor" },
} satisfies Record<MyLeaveRequest["status"], { icon: typeof Ban; label: Phrase }>;

function Request({ request: r }: { request: MyLeaveRequest }) {
  const { t, say, date } = useTranslator();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const { icon: Icon, label } = STATUS[r.status];
  const days = leaveDays(r);
  return (
    <li className="space-y-2 rounded-xl border bg-card p-5 text-lg">
      <p className="flex items-center gap-2 font-semibold"><Icon aria-hidden className="size-6 shrink-0" /> {t(label)}</p>
      <h2 className="text-xl font-semibold">{t(r.kind)}</h2>
      <p>
        {days === 1 ? date(r.from_date) : t("{from} to {to}", { from: date(r.from_date), to: date(r.to_date) })}{" "}
        <span className="text-muted-foreground">({days === 1 ? t("1 day") : t("{days} days", { days })})</span>
      </p>
      {r.unpaid_days > 0 && <p>{t("Unpaid days: {days}", { days: r.unpaid_days })}</p>}
      {r.note && <p className="break-words whitespace-pre-line">{r.note}</p>}
      {r.decision_note && <p className="break-words"><strong className="font-semibold">{t("Answer:")}</strong> {r.decision_note}</p>}
      {r.hasPhoto && (
        // Not a Link, which would open it, and write that down, before anyone taps.
        <a href={`/worker/leave/${r.id}/photo`} target="_blank" rel="noreferrer" className="inline-flex min-h-12 items-center gap-2 font-semibold underline underline-offset-4">
          <FileImage aria-hidden className="size-5" /> {t("See the photo")}
        </a>
      )}
      {r.photo_deleted_at && <p className="text-base text-muted-foreground">{t("The photo was deleted after 12 months.")}</p>}
      {error && <p role="alert" className="notice-bad">{say(error)}</p>}
      {r.status === "Pending" && (
        <button
          type="button"
          disabled={pending}
          className="block min-h-12 font-semibold underline underline-offset-4 disabled:opacity-50"
          onClick={() =>
            start(async () => {
              const result = await withdrawLeave(r.id).catch(() => ({ ok: false as const, error: "No signal. Try again." }));
              setError(result.ok ? null : result.error);
            })
          }
        >
          {t("Cancel this request")}
        </button>
      )}
    </li>
  );
}

function LeaveForm({ earliest, latest, onClose }: { earliest: string; latest: string; onClose: (sent: boolean) => void }) {
  const { t, say } = useTranslator();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const draft = usePhotoDraft(1);
  const days = from && to && to >= from ? leaveDays({ from_date: from, to_date: to }) : null;
  return (
    <form
      aria-label={t("Ask for leave")}
      className="space-y-5 rounded-xl border bg-card p-5"
      // Not the action prop, which would empty the form after an error.
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        draft.appendTo(form);
        setError(null);
        start(async () => {
          try {
            const result = await askForLeave(form);
            if (result.ok) onClose(true);
            else setError(result.error);
          } catch {
            setError("No signal. Refresh the page to see if it was sent.");
          }
        });
      }}
    >
      <label className="block">
        <span className="field-label">{t("Type of leave")}</span>
        <select name="kind" required className="select-big" defaultValue="">
          <option value="">{t("Choose type")}</option>
          {ASK_KINDS.map((kind) => <option key={kind} value={kind}>{t(kind)}</option>)}
        </select>
      </label>
      <label className="block">
        <span className="field-label">{t("First day")}</span>
        <input
          type="date" name="from_date" required min={earliest} max={latest} className="input-big" value={from}
          onChange={(e) => {
            // Most leave is one day, so the last day follows until it is later.
            if (!to || to < e.target.value) setTo(e.target.value);
            setFrom(e.target.value);
          }}
        />
      </label>
      <label className="block">
        <span className="field-label">{t("Last day")}</span>
        <input type="date" name="to_date" required min={from || earliest} max={latest} className="input-big" value={to} onChange={(e) => setTo(e.target.value)} />
      </label>
      {days && <p role="status" className="text-lg font-semibold">{days === 1 ? t("1 day") : t("{days} days", { days })}</p>}
      <label className="block">
        <span className="field-label">{t("Note")}</span>
        <textarea name="note" maxLength={300} rows={2} className="input-big h-auto py-3" />
        <span className="mt-1 block text-base text-muted-foreground">{t("You can leave this empty. You do not need to say what illness you have.")}</span>
      </label>
      <PhotoPicker
        large
        label={t("Photo of your MC or letter")}
        hint={t("You can leave this empty. Only you and the office can see it. It is deleted 12 months after your leave.")}
        draft={draft}
      />
      {error && <p role="alert" className="notice-bad">{say(error)}</p>}
      <button type="submit" disabled={pending || draft.busy} className="btn-big w-full bg-primary text-primary-foreground">
        {pending && <LoaderCircle aria-hidden className="animate-spin" />} {t("Send")}
      </button>
      <button type="button" disabled={pending} className="btn-big w-full border border-input bg-card" onClick={() => onClose(false)}>{t("Back")}</button>
    </form>
  );
}
