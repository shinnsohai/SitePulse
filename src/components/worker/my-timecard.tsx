"use client";

import { CalendarCheck, ChevronLeft, ChevronRight, CircleCheck, Hourglass, ListChecks, LoaderCircle, Lock, Signature, TriangleAlert } from "lucide-react";
import Link, { useLinkStatus } from "next/link";
import { useState, useTransition } from "react";
import { loadMySheet, signMyDays, signMyMonth } from "@/app/worker/actions";
import { SuccessCheck } from "@/components/success-check";
import { TimecardSheet } from "@/components/timecard-sheets";
import { MySignature } from "@/components/worker/my-signature";
import type { ActionResult } from "@/lib/action-result";
import type { Timecard, TimecardDay } from "@/lib/database.types";
import { addDays, formatTime, sgDate } from "@/lib/dates";
import { useTranslator } from "@/lib/i18n/client";
import type { Phrase } from "@/lib/i18n/phrases";
import { ON_TRIAL } from "@/lib/i18n/translator";
import { monthDays } from "@/lib/month-grid";
import { countedOut, FIRST_MONTH, seenDays, toSign } from "@/lib/timecard";

type Props = {
  card: Timecard;
  /** Days that an admin has reviewed. */
  checked: string[];
  /** YYYY-MM */
  month: string;
  thisMonth: string;
  signature: string | null;
  hasSignature: boolean;
};

const KINDS = [["nt", "Normal hours"], ["ot", "Overtime"], ["bonus", "Bonus hours"], ["other", "Other hours"]] as const;
const figure = (hours: number | null, sign = false) => `${sign && hours && hours > 0 ? "+" : ""}${(hours ?? 0).toFixed(hours && !Number.isInteger(hours * 2) ? 2 : 1)}`;

/**
 * Text that a worker signs. While a language is on trial its English stands below it, so that
 * nobody signs words that only an unchecked translation gives.
 */
function Signed({ phrase, className }: { phrase: Phrase; className?: string }) {
  const { t, language } = useTranslator();
  return (
    <span className={className}>
      {t(phrase)}
      {ON_TRIAL.includes(language) && <span lang="en" className="block text-base font-normal">{phrase}</span>}
    </span>
  );
}

export function MyTimecard({ card, checked, month, thisMonth, signature, hasSignature }: Props) {
  const { t, say, day: dayName, month: monthName, dateTime } = useTranslator();
  const [pending, start] = useTransition();
  /** Which button was pressed: a day, "all" or "month". */
  const [pressed, setPressed] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const dates = monthDays(month);
  const waiting = toSign(card.days);
  const blocked = card.days.filter((d) => ["open", "waiting", "missed"].includes(d.state));
  const signed = card.days.filter((d) => d.state === "signed");

  const sign = (what: string, action: () => Promise<ActionResult>) => {
    setPressed(what);
    setDone(false);
    start(async () => {
      const result = await action().catch(() => ({ ok: false as const, error: "No signal. Try again." }));
      setError(result.ok ? null : result.error);
      setDone(result.ok);
      if (!result.ok || what !== "all") return;
      window.scrollTo({ top: 0 });
    });
  };
  const spinner = (what: string) => (pending && pressed === what ? <LoaderCircle aria-hidden className="animate-spin" /> : <Signature aria-hidden />);

  return (
    <div className="space-y-5">
      <h1 className="font-heading text-3xl font-semibold">{t("My timecard")}</h1>
      <div className="flex items-center justify-between gap-2">
        {month > FIRST_MONTH ? (
          <MonthLink month={addDays(dates[0], -1).slice(0, 7)} label={t("Month before")}><ChevronLeft aria-hidden className="size-7" /></MonthLink>
        ) : <span className="size-14" />}
        <h2 className="text-xl font-semibold">{monthName(dates[0])}</h2>
        {month < thisMonth ? (
          <MonthLink month={addDays(dates[dates.length - 1], 1).slice(0, 7)} label={t("Month after")}><ChevronRight aria-hidden className="size-7" /></MonthLink>
        ) : <span className="size-14" />}
      </div>

      {thisMonth < FIRST_MONTH ? (
        <p className="rounded-xl border bg-card p-5 text-lg">{t("Timecards start in December 2026.")}</p>
      ) : (
        <>
          <Hours of={card} />
          {error && <p role="alert" className="notice-bad">{say(error)}</p>}
          {done && !error && (
            <p role="status" className="flex items-center gap-3 rounded-xl border border-go bg-go/10 p-4 text-lg font-semibold">
              <SuccessCheck className="size-6" /> {t("Signed. Thank you.")}
            </p>
          )}
          {card.state === "approved" && (
            <p className="flex items-start gap-3 rounded-xl border border-go bg-go/10 p-4 text-lg">
              <Lock aria-hidden className="mt-0.5 size-6 shrink-0" />
              <span>{t("Approved by {name}, {time}.", { name: card.admin_name ?? "", time: dateTime(card.approved_at!) })}</span>
            </p>
          )}
          {card.early_last_day && card.state !== "approved" && (
            <p className="flex items-start gap-3 rounded-xl border-2 border-foreground bg-card p-4 text-lg">
              <CalendarCheck aria-hidden className="mt-0.5 size-6 shrink-0" />
              <span>{t("This month closes early for you. Last day: {date}. Sign all your days, then the month.", { date: dayName(card.early_last_day) })}</span>
            </p>
          )}
          {!hasSignature && (waiting.length > 0 || card.state === "worker") && (
            <>
              <p className="text-lg font-semibold">{t("Draw your e-sign first. Then you can sign.")}</p>
              <MySignature url={signature} />
            </>
          )}

          {card.state === "worker" && hasSignature && (
            <section aria-labelledby="month-title" className="space-y-4 rounded-xl border-2 border-foreground bg-card p-5 text-lg">
              <h2 id="month-title" className="text-xl font-semibold">{t("Sign the whole month")}</h2>
              <Signed phrase="I confirm that the hours of this month are right." className="block font-semibold" />
              <button type="button" disabled={pending} className="btn-big w-full bg-primary text-primary-foreground" onClick={() => sign("month", () => signMyMonth(month, card.content!))}>
                {spinner("month")} {t("Sign the month")}
              </button>
            </section>
          )}
          {card.state === "ready" && (
            <p className="flex items-start gap-3 rounded-xl border bg-card p-4 text-lg">
              <Hourglass aria-hidden className="mt-0.5 size-6 shrink-0" /> {t("You signed this month. Your supervisor approves it next.")}
            </p>
          )}

          {waiting.length > 0 && (
            <section aria-labelledby="waiting-title" className="space-y-4">
              <h2 id="waiting-title" className="text-xl font-semibold">{t("Days to sign: {days}", { days: waiting.length })}</h2>
              {hasSignature && (
                <>
                  <Signed phrase="By signing I confirm that these hours are right." className="block text-lg" />
                  {waiting.length > 1 && (
                    <button type="button" disabled={pending} className="btn-big w-full bg-primary text-primary-foreground" onClick={() => sign("all", () => signMyDays(seenDays(waiting)))}>
                      {spinner("all")} {t("Sign all {days} days", { days: waiting.length })}
                    </button>
                  )}
                </>
              )}
              <ul className="space-y-4">
                {waiting.map((d) => (
                  <li key={d.day} className="space-y-3 rounded-xl border bg-card p-5 text-lg">
                    <h3 className="text-xl font-semibold">{dayName(d.day)}</h3>
                    {checked.includes(d.day) && <Checked />}
                    <Facts day={d} />
                    <Hours of={d} />
                    {hasSignature && (
                      <button
                        type="button" disabled={pending} aria-label={`${t("Sign this day")}: ${dayName(d.day)}`}
                        className="btn-big w-full border-2 border-primary bg-card" onClick={() => sign(d.day, () => signMyDays(seenDays([d])))}
                      >
                        {spinner(d.day)} {t("Sign this day")}
                      </button>
                    )}
                    <CorrectLink day={d.day}>{t("Times are wrong")}</CorrectLink>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {blocked.length > 0 && (
            <section aria-labelledby="blocked-title" className="space-y-3">
              <h2 id="blocked-title" className="text-xl font-semibold">{t("Cannot be signed yet")}</h2>
              <ul className="space-y-3">
                {blocked.map((d) => (
                  <li key={d.day} className="space-y-1 rounded-xl border bg-card p-5 text-lg">
                    <h3 className="font-semibold">{dayName(d.day)}</h3>
                    <p className="flex items-start gap-2">
                      {d.state === "missed" ? <TriangleAlert aria-hidden className="mt-0.5 size-6 shrink-0 text-destructive" /> : <Hourglass aria-hidden className="mt-0.5 size-6 shrink-0" />}
                      {t(({ open: "At work now", waiting: "Waiting for an answer", missed: "Not clocked out" } as const)[d.state as "open"])}
                    </p>
                    {d.state === "missed" && <CorrectLink day={d.day}>{t("Correct the times")}</CorrectLink>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {signed.length > 0 && (
            <section aria-labelledby="signed-title" className="space-y-3">
              <h2 id="signed-title" className="text-xl font-semibold">{t("Signed days: {days}", { days: signed.length })}</h2>
              <ul className="divide-y rounded-xl border bg-card px-5 text-lg">
                {signed.map((d) => (
                  <li key={d.day} className="space-y-1 py-3">
                    <p className="flex items-center justify-between gap-3">
                      <span className="flex items-center gap-2 font-semibold"><CircleCheck aria-hidden className="size-5 shrink-0" /> {dayName(d.day)}</span>
                      <span className="text-right">{t("{hours} hours", { hours: figure((d.nt ?? 0) + (d.ot ?? 0) + (d.bonus ?? 0) + (d.other ?? 0)) })}</span>
                    </p>
                    {checked.includes(d.day) && <Checked />}
                    {d.on_behalf_name && <p className="text-base">{t("Signed for you by {name}: {reason}", { name: d.on_behalf_name, reason: d.on_behalf_reason ?? "" })}</p>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {card.days.length === 0 && <p className="text-lg text-muted-foreground">{t("No attendance in this month.")}</p>}

          <TimecardSheet
            load={() => loadMySheet(month)} file={`Timecard ${card.worker_code} ${month}`} version={`${card.content} ${card.state} ${signed.length}`}
            buttonClassName="btn-big w-full border border-input bg-card"
          />
        </>
      )}
    </div>
  );
}

function Checked() {
  const { t } = useTranslator();
  return <p className="flex items-center gap-2 text-base text-muted-foreground"><ListChecks aria-hidden className="size-5 shrink-0" /> {t("Checked by your supervisor")}</p>;
}

/** The four numbers, with the short names that are on the sheet. */
function Hours({ of }: { of: Pick<Timecard | TimecardDay, "nt" | "ot" | "bonus" | "other"> }) {
  const { t } = useTranslator();
  return (
    <dl className="grid grid-cols-4 gap-1.5 text-center">
      {KINDS.map(([key, label]) => (
        <div key={key} className="flex flex-col-reverse justify-end rounded-lg border bg-card px-1 py-2">
          <dt className="text-sm leading-tight text-muted-foreground [&:lang(ta)]:text-xs"><span lang="en" className="block font-semibold">{{ nt: "NT", ot: "OT", bonus: "Bonus", other: "Other" }[key]}</span>{t(label)}</dt>
          <dd className="font-heading text-xl font-semibold tabular-nums">{figure(of[key], key === "other")}</dd>
        </div>
      ))}
    </dl>
  );
}

function Facts({ day: d }: { day: TimecardDay }) {
  const { t, day: dayName } = useTranslator();
  const time = (iso: string) => {
    const date = sgDate(new Date(iso));
    return date === d.day ? formatTime(iso) : `${formatTime(iso)}, ${dayName(date)}`;
  };
  return (
    <div className="space-y-1">
      {d.records.map((r) => (
        <div key={r.id}>
          <p>{t("{from} to {to}", { from: time(r.in), to: r.out ? time(r.out) : "?" })} <span className="text-muted-foreground">({r.package}, {t(r.shift)})</span></p>
          {countedOut(r) && <p className="text-base">{t("Your clock-out counts as {time}.", { time: time(countedOut(r)!) })}</p>}
          {r.late_minutes !== null && (
            <p className="text-base">
              {r.late_accepted ? t("Late, but accepted: {reason}", { reason: r.late_reason ?? "" }) : t("{minutes} minutes late. Counted from when you clocked in.", { minutes: r.late_minutes })}
            </p>
          )}
        </div>
      ))}
      {d.other !== null && (
        <p><strong className="font-semibold">{t("Other hours")} {figure(d.other, true)}:</strong> {d.other_reason} {d.other_by && <span className="text-muted-foreground">({d.other_by})</span>}</p>
      )}
    </div>
  );
}

const CorrectLink = ({ day, children }: { day: string; children: React.ReactNode }) => (
  <Link href={`/worker/attendance?date=${day}`} className="flex min-h-12 items-center font-semibold underline underline-offset-4">{children}</Link>
);

function MonthLink({ month, label, children }: { month: string; label: string; children: React.ReactNode }) {
  return (
    <Link href={`/worker/timecard?month=${month}`} scroll={false} aria-label={label} className="flex size-14 items-center justify-center rounded-full border border-input">
      <Waiting>{children}</Waiting>
    </Link>
  );
}
const Waiting = ({ children }: { children: React.ReactNode }) =>
  useLinkStatus().pending ? <LoaderCircle aria-hidden className="size-7 animate-spin" /> : children;
