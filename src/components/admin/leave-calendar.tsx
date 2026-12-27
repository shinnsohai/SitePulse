"use client";

import { LoaderCircle, Users } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useOptimistic, useState, useTransition } from "react";
import { LeaveList } from "@/components/admin/leave";
import { MultiSelect } from "@/components/admin/multi-select";
import type { LeaveKind, LeaveRow, Package } from "@/lib/database.types";
import { formatDay } from "@/lib/dates";
import { LEAVE_KINDS, LEAVE_SHORT, type LeaveDay } from "@/lib/leave";
import { cn } from "@/lib/utils";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
/** Names that fit in a day. The rest are counted, and listed when the day is chosen. */
const NAMES = 3;
const TONE: Record<LeaveKind, string> = {
  "Annual leave": "border-[#a9c3ee] bg-[#e3edfc] text-[#1d3f7a]",
  "Urgent leave": "border-[#ecc58f] bg-[#fdf0dc] text-[#743c00]",
  MC: "border-[#c9b5ee] bg-[#efe8fc] text-[#4b2a8c]",
  Leave: "border-border bg-secondary text-foreground",
  Other: "border-border bg-secondary text-foreground",
};
const chip = (l: Pick<LeaveRow, "kind" | "status">) => cn("rounded border px-1", TONE[l.kind], l.status === "Pending" && "border-dashed border-foreground bg-card");

/** "2 AL, 1 MC" */
const byKind = (people: LeaveRow[]) =>
  LEAVE_KINDS.flatMap((kind) => {
    const n = people.filter((l) => l.kind === kind).length;
    return n ? [`${n} ${LEAVE_SHORT[kind]}`] : [];
  }).join(", ");

export function LeavePackageFilter({ packages }: { packages: Pick<Package, "id" | "name">[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [query, setQuery] = useOptimistic(useSearchParams().toString());
  return (
    <div className="flex items-end gap-2">
      <MultiSelect
        label="Package" all="All packages" className="w-56 space-y-1.5 text-sm font-medium"
        options={packages.map((p) => ({ value: p.id, label: p.name }))}
        value={new URLSearchParams(query).getAll("package")}
        onChange={(ids) => {
          const next = new URLSearchParams(query);
          next.delete("package");
          for (const id of ids) next.append("package", id);
          start(() => {
            setQuery(next.toString());
            router.replace(`/admin/leave?${next}`, { scroll: false });
          });
        }}
      />
      {pending && <LoaderCircle aria-label="Loading" className="mb-2.5 size-5 animate-spin" />}
    </div>
  );
}

type Props = {
  /** Every day of the month. */
  days: LeaveDay<LeaveRow>[];
  today: string;
  /** Package names by code. */
  names: Record<string, string>;
};

/** Who is away on each day of a month, and where that leaves a package short of several people at once. */
export function LeaveCalendar({ days, today, names }: Props) {
  const [chosen, setChosen] = useState(() => (days.some((d) => d.date === today) ? today : (days.find((d) => d.away.length > 0) ?? days[0]).date));
  const day = days.find((d) => d.date === chosen) ?? days[0];
  const blanks = (new Date(`${days[0].date}T00:00:00Z`).getUTCDay() + 6) % 7; // weeks start on Monday
  const kinds = LEAVE_KINDS.filter((kind) => kind !== "Leave" || days.some((d) => d.away.some((l) => l.kind === kind)));
  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-3">
        <ul aria-label="Key" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          {kinds.map((kind) => (
            <li key={kind} className="flex items-center gap-1.5">
              <span className={chip({ kind, status: "Approved" })}>{LEAVE_SHORT[kind]}</span>{LEAVE_SHORT[kind] !== kind && kind}
            </li>
          ))}
          <li className="flex items-center gap-1.5"><span className="rounded border border-dashed border-foreground px-1">AL</span>Not decided yet</li>
          <li className="flex items-center gap-1.5"><Overlap>2</Overlap>Away together in one package</li>
        </ul>
        <div className="grid grid-cols-7 gap-1">
          {WEEKDAYS.map((name) => <span key={name} className="text-center text-sm font-medium text-muted-foreground">{name}</span>)}
          {Array.from({ length: blanks }, (_, i) => <span key={i} />)}
          {days.map((d) => {
            const [worst] = d.overlaps;
            return (
              <button
                key={d.date} type="button" aria-pressed={d.date === chosen} aria-current={d.date === today ? "date" : undefined}
                aria-label={`${formatDay(d.date)}: ${d.away.length === 0 ? "nobody away" : `${d.away.length} away`}${d.overlaps.map((o) => `, ${o.people.length} together in ${o.code}`).join("")}`}
                onClick={() => setChosen(d.date)}
                className={cn(
                  "flex min-h-16 min-w-0 flex-col gap-1 rounded-lg border bg-card p-1 text-left text-xs outline-none hover:border-foreground focus-visible:ring-3 focus-visible:ring-ring sm:min-h-28 sm:p-1.5",
                  worst && "border-caution bg-[#fffaf0]",
                  d.date === chosen && "ring-2 ring-foreground",
                )}
              >
                <span className="flex w-full items-center justify-between gap-1 text-sm">
                  <span className={cn("font-medium", d.date === today && "rounded-full bg-primary px-1.5 text-primary-foreground")}>{Number(d.date.slice(8))}</span>
                  {d.away.length > 0 && <span className="font-semibold">{d.away.length}<span className="hidden font-normal sm:inline"> away</span></span>}
                </span>
                {worst && <Overlap><span className="hidden truncate sm:inline">{worst.code} </span>{worst.people.length}</Overlap>}
                {d.away.slice(0, NAMES).map((l) => (
                  <span key={l.id} title={`${l.worker_name}, ${l.kind}`} className={cn("hidden w-full truncate sm:block", chip(l))}><strong className="font-semibold">{LEAVE_SHORT[l.kind]}</strong> {l.worker_name}</span>
                ))}
                {d.away.length > NAMES && <span className="hidden text-muted-foreground sm:block">{d.away.length - NAMES} more</span>}
              </button>
            );
          })}
        </div>
      </div>

      <section aria-live="polite" aria-label="Chosen day" className="space-y-4 rounded-xl border bg-card p-4 text-sm">
        <h2 className="text-lg font-semibold">{formatDay(day.date)}: {day.away.length} away</h2>
        {day.overlaps.length > 0 && (
          <ul className="space-y-2">
            {day.overlaps.map((o) => (
              <li key={o.code} className="rounded-lg border border-caution bg-[#fffaf0] p-2.5">
                <p className="font-semibold">{names[o.code] ?? o.code}: {o.people.length} away together ({byKind(o.people)})</p>
                <p>{o.people.map((l) => l.worker_name).join(", ")}</p>
              </li>
            ))}
          </ul>
        )}
        {day.away.length > 0 ? <LeaveList requests={day.away} withPackages /> : <p className="text-muted-foreground">Nobody is away or has asked to be.</p>}
      </section>
    </div>
  );
}

const Overlap = ({ children }: { children: React.ReactNode }) => (
  <span className="flex w-fit max-w-full items-center gap-1 rounded bg-[#fbe3b8] px-1 text-xs font-semibold text-[#5c3700]"><Users aria-hidden className="size-3 shrink-0" />{children}</span>
);
