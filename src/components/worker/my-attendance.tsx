"use client";

import { ChevronLeft, ChevronRight, CircleCheck, Hourglass, LoaderCircle, Pencil, TriangleAlert } from "lucide-react";
import Link, { useLinkStatus } from "next/link";
import { useState, useTransition } from "react";
import type { MyRecord, MyRequest } from "@/app/worker/(portal)/attendance/page";
import { withdrawCorrection } from "@/app/worker/actions";
import { CorrectionForm } from "@/components/worker/correction-form";
import { FLAGS } from "@/lib/attendance-report";
import { CORRECTION_DAYS } from "@/lib/corrections";
import { addDays, formatDay, formatTime, sgDate } from "@/lib/dates";
import { type Cell, monthDays, monthGrid } from "@/lib/month-grid";
import { cn } from "@/lib/utils";
import type { ClockScope } from "@/lib/work-scope";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const monthName = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long", year: "numeric" });

const reasons = (r: MyRecord) =>
  Object.values(FLAGS).filter((f) => f.words.some((word) => r.flag_reason?.includes(word))).map((f) => f.label);

type Props = {
  month: string;
  today: string;
  records: MyRecord[];
  /** Newest first. */
  requests: MyRequest[];
  scope: ClockScope;
};

/** One month of the signed-in worker's own records, and what they asked to correct. */
export function MyAttendance({ month, today, records, requests, scope }: Props) {
  const days = monthDays(month);
  const grid = monthGrid(records, month);
  const mine = grid.workers[0];
  const [day, setDay] = useState(today.startsWith(month) ? today : (records.at(-1)?.attendance_date ?? days[0]));
  /** The record being corrected, or the day being added. */
  const [asking, setAsking] = useState<string | null>(null);
  const chosen = records.filter((r) => r.attendance_date === day);
  const forDay = requests.find((q) => q.attendance_date === day && q.log_id === null);
  const canAsk = day <= today && day >= addDays(today, -CORRECTION_DAYS);
  const waiting = new Set(requests.filter((q) => q.status === "Pending").map((q) => q.attendance_date));
  const blanks = (new Date(`${days[0]}T00:00:00Z`).getUTCDay() + 6) % 7; // weeks start on Monday
  const next = addDays(days[days.length - 1], 1).slice(0, 7);

  return (
    <div className="space-y-5">
      <h1 className="font-heading text-3xl font-semibold">My attendance</h1>
      <div className="flex items-center justify-between gap-2">
        <MonthLink month={addDays(days[0], -1).slice(0, 7)} label="Month before"><ChevronLeft aria-hidden className="size-7" /></MonthLink>
        <h2 className="text-xl font-semibold">{monthName.format(new Date(`${days[0]}T00:00:00Z`))}</h2>
        {next <= today.slice(0, 7) ? (
          <MonthLink month={next} label="Month after"><ChevronRight aria-hidden className="size-7" /></MonthLink>
        ) : (
          <span className="size-14" />
        )}
      </div>

      <dl className="grid grid-cols-3 gap-2 text-center">
        <Figure label="Days">{grid.headcount.filter(Boolean).length}</Figure>
        <Figure label="Hours">{(mine?.hours ?? 0).toFixed(1)}</Figure>
        <Figure label="To check" alert={Boolean(mine?.flagged)}>{mine?.flagged ?? 0}</Figure>
      </dl>

      <div className="grid grid-cols-7 gap-1">
        {WEEKDAYS.map((name) => (
          <span key={name} className="text-center text-sm font-medium text-muted-foreground">{name}</span>
        ))}
        {Array.from({ length: blanks }, (_, i) => <span key={i} />)}
        {days.map((date, i) => {
          const cell = mine?.cells[i] ?? null;
          return (
            <button
              key={date}
              type="button"
              aria-pressed={day === date}
              aria-current={date === today ? "date" : undefined}
              aria-label={`${formatDay(date)}: ${spoken(cell)}${waiting.has(date) ? ", waiting for an answer" : ""}`}
              onClick={() => {
                setDay(date);
                setAsking(null);
              }}
              className={cn(
                "flex h-16 flex-col items-center justify-center rounded-lg border text-lg leading-tight outline-offset-2 outline-ring focus-visible:outline-4",
                !cell && "border-transparent text-muted-foreground",
                cell?.state === "done" && "border-go bg-go-soft/40 font-semibold",
                cell?.state === "open" && "border-2 border-go font-semibold",
                cell?.state === "missed" && "border-destructive bg-[#fbe9e9] font-semibold",
                date === today && "underline underline-offset-4",
                day === date && "ring-3 ring-foreground",
              )}
            >
              {i + 1}
              {waiting.has(date) ? <Hourglass aria-hidden className="size-4" /> : cell && (
                <span className="flex items-center gap-0.5 text-sm font-medium no-underline">
                  {cell.flag && <TriangleAlert aria-hidden className="size-3.5 text-destructive" />}
                  {cell.state === "done" ? cell.hours?.toFixed(1) : cell.state === "open" ? "Now" : !cell.flag && "?"}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <section aria-live="polite" className="space-y-3">
        <h2 className="text-xl font-semibold">{formatDay(day)}</h2>
        {chosen.length === 0 && <p className="text-lg text-muted-foreground">No attendance on this day.</p>}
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
                canAsk && !isOpen && request?.status !== "Pending" && <AskButton onClick={() => setAsking(r.id)}>Times are wrong</AskButton>
              )}
            </div>
          );
        })}
        {forDay && <Request request={forDay} />}
        {asking === day ? (
          <CorrectionForm key={day} date={day} record={null} scope={scope} onClose={() => setAsking(null)} />
        ) : (
          canAsk && chosen.length === 0 && forDay?.status !== "Pending" && <AskButton onClick={() => setAsking(day)}>I worked on this day</AskButton>
        )}
      </section>
      <p className="text-base text-muted-foreground">
        Hours are from clock in to clock out. They are not your paid hours. You can ask to correct the last {CORRECTION_DAYS} days. For an older day, tell your supervisor.
      </p>
    </div>
  );
}

const spoken = (c: Cell | null) =>
  !c ? "no attendance" : [c.state === "done" ? `${c.hours?.toFixed(1)} hours` : c.state === "open" ? "at work now" : "no clock out", c.flag && "to check"].filter(Boolean).join(", ");

const AskButton = ({ onClick, children }: { onClick: () => void; children: React.ReactNode }) => (
  <button type="button" onClick={onClick} className="btn-big w-full border border-input bg-card">
    <Pencil aria-hidden /> {children}
  </button>
);

/** What became of the worker's latest request about a record or a day. */
function Request({ request: q }: { request: MyRequest }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const span = (from: string | null, to: string | null) => `${from ? formatTime(from) : "no time"} to ${to ? formatTime(to) : "no time"}`;
  const Icon = { Pending: Hourglass, Approved: CircleCheck, Rejected: TriangleAlert }[q.status];
  return (
    <div className="space-y-2 rounded-xl border bg-card p-5 text-lg">
      <p className="flex items-center gap-2 font-semibold">
        <Icon aria-hidden className="size-6 shrink-0" />
        {{ Pending: "Waiting for an answer", Approved: q.adds_day ? "This day was added for you" : "These times were corrected", Rejected: "Not approved" }[q.status]}
      </p>
      <p>You asked for {span(q.asked_in_at, q.asked_out_at)}. {q.reason}</p>
      {q.status === "Approved" && !q.adds_day && <p>Before, it was {span(q.original_in_at, q.original_out_at)}.</p>}
      {q.decision_note && <p><span className="text-muted-foreground">Answer:</span> {q.decision_note}</p>}
      {error && <p role="alert" className="notice-bad">{error}</p>}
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
          Cancel this request
        </button>
      )}
    </div>
  );
}

function Record({ record: r }: { record: MyRecord }) {
  const check = reasons(r);
  const time = (iso: string) => {
    const date = sgDate(new Date(iso));
    return date === r.attendance_date ? formatTime(iso) : `${formatTime(iso)}, ${formatDay(date)}`;
  };
  return (
    <div className="space-y-3 rounded-xl border bg-card p-5 text-lg">
      <dl className="space-y-2">
        <Line label="In">{time(r.clock_in_at)}</Line>
        <Line label="Out">{r.clock_out_at ? time(r.clock_out_at) : r.missed_clock_out ? "Not clocked out" : "At work now"}</Line>
        {r.total_hours !== null && <Line label="Hours">{r.total_hours.toFixed(1)}</Line>}
        <Line label="Shift">{r.shift}</Line>
        <Line label="Package">{r.package_name}</Line>
        <Line label="Area">{r.sub_package_name}</Line>
      </dl>
      {r.status === "Flagged" && (
        <p className="flex items-start gap-2 border-t pt-3 font-semibold">
          <TriangleAlert aria-hidden className="mt-0.5 size-6 shrink-0 text-destructive" />
          <span>To check: {check.join(", ").toLowerCase() || "ask your supervisor"}</span>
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
    <dt className="text-base text-muted-foreground">{label}</dt>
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
