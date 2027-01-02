"use client";

import { CalendarOff, ChevronLeft, ChevronRight, CircleCheck, Hourglass, LoaderCircle, Pencil, Signature, TriangleAlert } from "lucide-react";
import Link, { useLinkStatus } from "next/link";
import { useState, useTransition } from "react";
import type { LeaveDays, MyChange, MyRecord, MyRequest } from "@/app/worker/(portal)/attendance/page";
import { withdrawCorrection } from "@/app/worker/actions";
import { CorrectionForm } from "@/components/worker/correction-form";
import { FLAGS } from "@/lib/attendance-report";
import { CORRECTION_DAYS } from "@/lib/corrections";
import { addDays, formatTime, sgDate } from "@/lib/dates";
import { useTranslator } from "@/lib/i18n/client";
import type { Translator } from "@/lib/i18n/translator";
import { leaveOn } from "@/lib/leave";
import { type Cell, monthDays, monthGrid } from "@/lib/month-grid";
import { cn } from "@/lib/utils";
import type { ClockScope } from "@/lib/work-scope";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

const reasons = (r: MyRecord) =>
  Object.values(FLAGS).filter((f) => f.words.some((word) => r.flag_reason?.includes(word))).map((f) => f.label);

type Props = {
  month: string;
  today: string;
  records: MyRecord[];
  /** Newest first. */
  requests: MyRequest[];
  /** What admins changed without being asked, newest first. */
  changes?: MyChange[];
  scope: ClockScope;
  /** Waiting or approved, for any month. */
  leave?: LeaveDays[];
  /** The last month to go to: this one, or a later one with leave. */
  lastMonth?: string;
  /** The day to open with. */
  chosen?: string;
  hasTimecard?: boolean;
};

/** One month of the signed-in worker's own records, and what they asked to correct. */
export function MyAttendance({ month, today, records, requests, changes = [], scope, leave = [], lastMonth = today.slice(0, 7), chosen: opened, hasTimecard = false }: Props) {
  const translator = useTranslator();
  const { t, day: dayName, month: monthName } = translator;
  const days = monthDays(month);
  const grid = monthGrid(records, month);
  const mine = grid.workers[0];
  const [day, setDay] = useState(opened ?? (today.startsWith(month) ? today : (records.at(-1)?.attendance_date ?? days[0])));
  /** The record being corrected, or the day being added. */
  const [asking, setAsking] = useState<string | null>(null);
  const chosen = records.filter((r) => r.attendance_date === day);
  const forDay = requests.find((q) => q.attendance_date === day && q.log_id === null);
  const away = leaveOn(leave, day);
  // The latest of each record. One that went to another day, or was deleted, shows on the day it was on.
  const changed = changes.filter((c, i) => (c.day === day || c.old_day === day) && changes.findIndex((x) => x.log_id === c.log_id) === i);
  const canAsk = day <= today && day >= addDays(today, -CORRECTION_DAYS);
  const waiting = new Set(requests.filter((q) => q.status === "Pending").map((q) => q.attendance_date));
  const blanks = (new Date(`${days[0]}T00:00:00Z`).getUTCDay() + 6) % 7; // weeks start on Monday
  const next = addDays(days[days.length - 1], 1).slice(0, 7);

  return (
    <div className="space-y-5">
      <h1 className="font-heading text-3xl font-semibold">{t("My attendance")}</h1>
      <div className="flex items-center justify-between gap-2">
        <MonthLink month={addDays(days[0], -1).slice(0, 7)} label={t("Month before")}><ChevronLeft aria-hidden className="size-7" /></MonthLink>
        <h2 className="text-xl font-semibold">{monthName(days[0])}</h2>
        {next <= lastMonth ? (
          <MonthLink month={next} label={t("Month after")}><ChevronRight aria-hidden className="size-7" /></MonthLink>
        ) : (
          <span className="size-14" />
        )}
      </div>

      <dl className="grid grid-cols-3 gap-2 text-center">
        <Figure label={t("Days")}>{grid.headcount.filter(Boolean).length}</Figure>
        <Figure label={t("Hours")}>{(mine?.hours ?? 0).toFixed(1)}</Figure>
        <Figure label={t("To check")} alert={Boolean(mine?.flagged)}>{mine?.flagged ?? 0}</Figure>
      </dl>

      <div className="grid grid-cols-7 gap-1">
        {WEEKDAYS.map((name) => (
          <span key={name} className="text-center text-sm font-medium text-muted-foreground">{t(name)}</span>
        ))}
        {Array.from({ length: blanks }, (_, i) => <span key={i} />)}
        {days.map((date, i) => {
          const cell = mine?.cells[i] ?? null;
          const off = leaveOn(leave, date);
          const isWaiting = waiting.has(date) || (!cell && off?.status === "Pending");
          return (
            <button
              key={date}
              type="button"
              aria-pressed={day === date}
              aria-current={date === today ? "date" : undefined}
              aria-label={`${dayName(date)}: ${[cell || !off ? spoken(cell, translator) : "", off && t(off.kind)].filter(Boolean).join(", ")}${isWaiting ? `, ${t("waiting for an answer")}` : ""}`}
              onClick={() => {
                setDay(date);
                setAsking(null);
              }}
              className={cn(
                "flex h-16 flex-col items-center justify-center rounded-lg border text-lg leading-tight outline-offset-2 outline-ring focus-visible:outline-4",
                !cell && !off && "border-transparent text-muted-foreground",
                !cell && off && "border-dashed border-foreground/60 bg-muted font-semibold",
                cell?.state === "done" && "border-go bg-go-soft/40 font-semibold",
                cell?.state === "open" && "border-2 border-go font-semibold",
                cell?.state === "missed" && "border-destructive bg-[#fbe9e9] font-semibold",
                date === today && "underline underline-offset-4",
                day === date && "ring-3 ring-foreground",
              )}
            >
              {i + 1}
              {isWaiting ? <Hourglass aria-hidden className="size-4" /> : !cell && off ? <CalendarOff aria-hidden className="size-4" /> : cell && (
                <span className="flex items-center gap-0.5 text-sm font-medium no-underline">
                  {cell.flag && <TriangleAlert aria-hidden className="size-3.5 text-destructive" />}
                  {cell.state === "done" ? cell.hours?.toFixed(1) : cell.state === "open" ? t("Now") : !cell.flag && "?"}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <section aria-live="polite" className="space-y-3">
        <h2 className="text-xl font-semibold">{dayName(day)}</h2>
        {away && (
          <div className="rounded-xl border bg-card p-5 text-lg">
            <p className="flex items-center gap-2 font-semibold">
              {away.status === "Pending" ? <Hourglass aria-hidden className="size-6 shrink-0" /> : <CalendarOff aria-hidden className="size-6 shrink-0" />}
              {t(away.kind)}: {t(away.status === "Pending" ? "Waiting for an answer" : "Approved")}
            </p>
            {away.from_date !== away.to_date && <p>{t("{from} to {to}", { from: dayName(away.from_date), to: dayName(away.to_date) })}</p>}
          </div>
        )}
        {chosen.length === 0 && !away && <p className="text-lg text-muted-foreground">{t("No attendance on this day.")}</p>}
        {chosen.map((r) => {
          const request = requests.find((q) => q.log_id === r.id);
          const isOpen = !r.clock_out_at && !r.missed_clock_out;
          return (
            <div key={r.id} className="space-y-3">
              <Record record={r} />
              {request && <Request request={request} />}
              {asking === r.id ? (
                <CorrectionForm date={day} record={r} scope={scope} onClose={() => setAsking(null)} />
              ) : (
                canAsk && !isOpen && request?.status !== "Pending" && <AskButton onClick={() => setAsking(r.id)}>{t("Times are wrong")}</AskButton>
              )}
            </div>
          );
        })}
        {forDay && <Request request={forDay} />}
        {changed.map((c) => <Changed key={c.id} change={c} />)}
        {asking === day ? (
          <CorrectionForm key={day} date={day} record={null} scope={scope} onClose={() => setAsking(null)} />
        ) : (
          canAsk && chosen.length === 0 && forDay?.status !== "Pending" && <AskButton onClick={() => setAsking(day)}>{t("I worked on this day")}</AskButton>
        )}
      </section>
      {hasTimecard && (
        <Link href={`/worker/timecard?month=${month}`} className="btn-big w-full border-2 border-input bg-card">
          <Signature aria-hidden /> {t("My timecard")}
        </Link>
      )}
      <Link href="/worker/leave" className="btn-big w-full border-2 border-input bg-card">
        <CalendarOff aria-hidden /> {t("Leave and MC")}
      </Link>
      <p className="text-base text-muted-foreground">
        {t("Hours are from clock in to clock out. They are not your paid hours. You can ask to correct the last {days} days. For an older day, tell your supervisor.", { days: CORRECTION_DAYS })}
      </p>
    </div>
  );
}

const spoken = (c: Cell | null, { t }: Translator) => {
  if (!c) return t("no attendance");
  const state = c.state === "done" ? t("{hours} hours", { hours: c.hours?.toFixed(1) ?? "" }) : t(c.state === "open" ? "at work now" : "no clock out");
  return [state, c.flag && t("to check")].filter(Boolean).join(", ");
};

const AskButton = ({ onClick, children }: { onClick: () => void; children: React.ReactNode }) => (
  <button type="button" onClick={onClick} className="btn-big w-full border border-input bg-card">
    <Pencil aria-hidden /> {children}
  </button>
);

/** What became of the worker's latest request about a record or a day. */
function Request({ request: q }: { request: MyRequest }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const { t, say } = useTranslator();
  const span = (from: string | null, to: string | null) => ({
    from: from ? formatTime(from) : t("no time"),
    to: to ? formatTime(to) : t("no time"),
  });
  const Icon = { Pending: Hourglass, Approved: CircleCheck, Rejected: TriangleAlert }[q.status];
  return (
    <div className="space-y-2 rounded-xl border bg-card p-5 text-lg">
      <p className="flex items-center gap-2 font-semibold">
        <Icon aria-hidden className="size-6 shrink-0" />
        {t(({ Pending: "Waiting for an answer", Approved: q.adds_day ? "This day was added for you" : "These times were corrected", Rejected: "Not approved" } as const)[q.status])}
      </p>
      <p>{t("You asked for {from} to {to}.", span(q.asked_in_at, q.asked_out_at))} {q.reason}</p>
      {q.status === "Approved" && !q.adds_day && <p>{t("Before, it was {from} to {to}.", span(q.original_in_at, q.original_out_at))}</p>}
      {q.decision_note && <p><span className="text-muted-foreground">{t("Answer:")}</span> {q.decision_note}</p>}
      {error && <p role="alert" className="notice-bad">{say(error)}</p>}
      {q.status === "Pending" && (
        <button
          type="button"
          disabled={pending}
          className="min-h-12 font-semibold underline underline-offset-4 disabled:opacity-50"
          onClick={() =>
            start(async () => {
              const result = await withdrawCorrection(q.id).catch(() => ({ ok: false as const, error: "No signal. Try again." }));
              setError(result.ok ? null : result.error);
            })
          }
        >
          {t("Cancel this request")}
        </button>
      )}
    </div>
  );
}

/** What an admin did to a record of the worker. */
function Changed({ change: c }: { change: MyChange }) {
  const { t, day } = useTranslator();
  const words = (x: NonNullable<MyChange["before"]>) =>
    [day(x.day), `${x.clock_in ? formatTime(x.clock_in) : t("no time")} - ${x.clock_out ? formatTime(x.clock_out) : t("no time")}`, x.package].join(", ");
  const title = ({ Added: "Your supervisor added this", Changed: "Your supervisor changed this", Deleted: "Your supervisor deleted a record", "Brought back": "Your supervisor brought this back" } as const)[c.kind];
  return (
    <div className="space-y-2 rounded-xl border bg-card p-5 text-lg">
      <p className="flex items-center gap-2 font-semibold"><Pencil aria-hidden className="size-6 shrink-0" /> {t(title)}</p>
      {c.after && <p>{words(c.after)}</p>}
      {c.before && <p className="text-muted-foreground">{t("Before: {record}", { record: words(c.before) })}</p>}
      {c.reason && <p>{c.reason}</p>}
    </div>
  );
}

function Record({ record: r }: { record: MyRecord }) {
  const { t, day, language } = useTranslator();
  const check = reasons(r).map((reason) => t(reason)).join(", ");
  const time = (iso: string) => {
    const date = sgDate(new Date(iso));
    return date === r.attendance_date ? formatTime(iso) : `${formatTime(iso)}, ${day(date)}`;
  };
  return (
    <div className="space-y-3 rounded-xl border bg-card p-5 text-lg">
      <dl className="space-y-2">
        <Line label={t("In")}>{time(r.clock_in_at)}</Line>
        <Line label={t("Out")}>{r.clock_out_at ? time(r.clock_out_at) : t(r.missed_clock_out ? "Not clocked out" : "At work now")}</Line>
        {r.total_hours !== null && <Line label={t("Hours")}>{r.total_hours.toFixed(1)}</Line>}
        <Line label={t("Shift")}>{t(r.shift)}</Line>
        <Line label={t("Package")}>{r.package_name}</Line>
        <Line label={t("Area")}>{r.sub_package_name}</Line>
      </dl>
      {r.status === "Flagged" && (
        <p className="flex items-start gap-2 border-t pt-3 font-semibold">
          <TriangleAlert aria-hidden className="mt-0.5 size-6 shrink-0 text-destructive" />
          <span>{t("To check: {reasons}", { reasons: (language === "en" ? check.toLowerCase() : check) || t("ask your supervisor") })}</span>
        </p>
      )}
    </div>
  );
}

const Line = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="flex justify-between gap-4">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="text-right font-semibold">{children}</dd>
  </div>
);

const Figure = ({ label, alert, children }: { label: string; alert?: boolean; children: React.ReactNode }) => (
  <div className="flex flex-col-reverse rounded-xl border bg-card px-2 py-3">
    <dt className="text-base text-muted-foreground [&:lang(ta)]:text-xs">{label}</dt>
    <dd className={cn("font-heading text-2xl font-semibold", alert && "text-destructive")}>{children}</dd>
  </div>
);

function MonthLink({ month, label, children }: { month: string; label: string; children: React.ReactNode }) {
  return (
    <Link href={`/worker/attendance?month=${month}`} scroll={false} aria-label={label} className="flex size-14 items-center justify-center rounded-full border border-input">
      <Waiting>{children}</Waiting>
    </Link>
  );
}
const Waiting = ({ children }: { children: React.ReactNode }) =>
  useLinkStatus().pending ? <LoaderCircle aria-hidden className="size-7 animate-spin" /> : children;
