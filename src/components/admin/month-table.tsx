"use client";

import { Copy } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { memo, useDeferredValue, useLayoutEffect, useMemo, useRef } from "react";
import { toast } from "sonner";
import { ExportMenu } from "@/components/admin/export-menu";
import { NativeSelect } from "@/components/admin/native-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { recordsHref } from "@/lib/attendance-report";
import { formatDay } from "@/lib/dates";
import { LEAVE_SHORT } from "@/lib/leave";
import { type Cell, claimIn, claimOut, type GridMode, gridTable, type GridWorker, monthDays } from "@/lib/month-grid";
import { cn } from "@/lib/utils";

const MODES: { mode: GridMode; label: string }[] = [
  { mode: "times", label: "In / Out" },
  { mode: "claim", label: "Claim HHMM" },
  { mode: "hours", label: "Hours" },
];
const SHOW = {
  all: { label: "All workers", test: () => true },
  missed: { label: "Missed clock-out", test: (w: GridWorker) => w.missed > 0 },
  leave: { label: "On leave", test: (w: GridWorker) => w.leave.some(Boolean) },
  flagged: { label: "Anything to check", test: (w: GridWorker) => w.flagged > 0 },
  clear: { label: "Nothing to check", test: (w: GridWorker) => w.flagged === 0 },
};
const ORDER = {
  name: { label: "Name", compare: () => 0 },
  code: { label: "Worker ID", compare: (a: GridWorker, b: GridWorker) => a.code.localeCompare(b.code, "en", { numeric: true }) },
  hours: { label: "Most hours", compare: (a: GridWorker, b: GridWorker) => b.hours - a.hours },
  missed: { label: "Most missed", compare: (a: GridWorker, b: GridWorker) => b.missed - a.missed },
};
const pick = <T extends object>(options: T, value: string | null, fallback: keyof T) =>
  value && Object.hasOwn(options, value) ? (value as keyof T) : fallback;

const DONE = "bg-[#e6faf4]";
const MISSED = "bg-[#fbe9e9] text-[#8f2929] font-semibold";
const OPEN = "bg-secondary";
const LEAVE = "bg-[#e8eefc] text-[#27418c] font-semibold";
const SUNDAY = "bg-[#fbf3e6]";
/** A red corner, as in a spreadsheet, on a day that needs checking. */
const CORNER = "bg-[linear-gradient(225deg,var(--destructive)_6px,transparent_0)]";

/** Where the grid was scrolled to, for coming back from a record. Kept while the app is open. */
let left = { month: "", x: 0, y: 0 };

type Props = {
  workers: GridWorker[];
  month: string;
  today: string;
  /** The filters that the grid was loaded with. */
  query: string;
};

export function MonthTable({ workers, month, today, query }: Props) {
  const router = useRouter();
  // Kept in the address, so that Back returns to the same grid. Nothing is loaded again for these.
  const params = useSearchParams();
  const mode = MODES.find((m) => m.mode === params.get("cells"))?.mode ?? "times";
  const show = pick(SHOW, params.get("who"), "all");
  const order = pick(ORDER, params.get("order"), "name");
  const find = params.get("find") ?? "";
  const box = useRef<HTMLDivElement>(null);
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(window.location.search);
    if (value) next.set(key, value);
    else next.delete(key);
    window.history.replaceState(null, "", `?${next}`);
    if (key !== "cells") box.current?.scrollTo({ top: 0 }); // a different list of workers
  };

  const words = useDeferredValue(find).trim().toLowerCase();
  const shown = useMemo(
    () =>
      workers
        .filter((w) => SHOW[show].test(w) && [w.name, w.code, w.trade ?? "", ...w.packages].some((text) => text.toLowerCase().includes(words)))
        .sort(ORDER[order].compare),
    [workers, show, order, words],
  );
  const days = useMemo(() => monthDays(month).map((date) => ({ date, sunday: formatDay(date).startsWith("Sun") })), [month]);

  useLayoutEffect(() => {
    if (!box.current) return;
    if (left.month === month) return box.current.scrollTo(left.x, left.y);
    // Otherwise start at today, or at the first day of another month.
    const day = box.current.querySelector<HTMLElement>("[aria-current=date]");
    box.current.scrollTo(day ? day.offsetLeft + day.offsetWidth - box.current.clientWidth : 0, 0);
  }, [month]);

  function open(target: EventTarget) {
    const button = (target as Element).closest<HTMLButtonElement>("button[data-worker]");
    if (!button) return;
    const { worker = "", day, leave } = button.dataset;
    if (leave) return router.push(`/admin/leave?${new URLSearchParams({ q: worker })}`);
    router.push(recordsHref(query, { q: worker, from: day ?? days[0].date, to: day ?? days[days.length - 1].date, sort: "date", dir: "asc" }));
  }

  async function copy() {
    // The quote stops a name such as "=cmd()" from running when pasted.
    const cell = (value: string | number) => String(value).replace(/[\t\r\n]+/g, " ").replace(/^(?=[=+\-@])/, "'");
    try {
      await navigator.clipboard.writeText(gridTable(shown, month, "claim").map((row) => row.map(cell).join("\t")).join("\n"));
      toast.success(`Copied claim times of ${shown.length} ${shown.length === 1 ? "worker" : "workers"}. Paste into Excel.`);
    } catch {
      toast.error("Could not copy. Use Export instead.");
    }
  }

  const select = "h-10 w-auto";
  return (
    <section aria-label="Month at a glance" className="rounded-xl border bg-card">
      <div className="flex flex-wrap items-center gap-2 p-4 pb-3">
        <Input
          type="search" aria-label="Find a worker" placeholder="Find name, ID, trade or package"
          className="h-10 min-w-52 flex-1" value={find} onChange={(e) => set("find", e.target.value)}
        />
        <div role="group" aria-label="Show in each day" className="flex gap-1 rounded-full border p-1">
          {MODES.map((m) => (
            <button
              key={m.mode} type="button" aria-pressed={mode === m.mode}
              onClick={() => set("cells", m.mode === "times" ? "" : m.mode)}
              className={cn(
                "h-8 rounded-full px-3 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring",
                mode === m.mode ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {m.label}
            </button>
          ))}
        </div>
        <NativeSelect aria-label="Workers to show" className={select} value={show} onChange={(e) => set("who", e.target.value === "all" ? "" : e.target.value)}>
          {Object.entries(SHOW).map(([value, o]) => <option key={value} value={value}>{o.label}</option>)}
        </NativeSelect>
        <NativeSelect aria-label="Sort by" className={select} value={order} onChange={(e) => set("order", e.target.value === "name" ? "" : e.target.value)}>
          {Object.entries(ORDER).map(([value, o]) => <option key={value} value={value}>Sort: {o.label}</option>)}
        </NativeSelect>
        <Button variant="outline" onClick={copy} disabled={shown.length === 0}><Copy aria-hidden /> Copy claim HHMM</Button>
        <ExportMenu name={`attendance-${month}-${mode}`} sheet={month} count={shown.length} rows={() => gridTable(shown, month, mode)} />
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 px-4 pb-3 text-xs text-muted-foreground">
        <Key className={DONE}>In and out</Key>
        <Key className={MISSED}>Missed clock-out</Key>
        <Key className={OPEN}>Still on site</Key>
        <Key className={LEAVE}>Approved leave or MC</Key>
        <Key className={SUNDAY}>Sunday</Key>
        <Key className={CORNER}>Needs checking</Key>
        <li>N: night shift</li>
        <li>C: corrected by an admin</li>
        {mode === "claim" && <li>Start goes up to the next hour, finish to the nearest hour.</li>}
        <li>Click a name or day for its records and photos.</li>
      </ul>
      <div
        ref={box}
        className="max-h-[75vh] overflow-auto border-t"
        onScroll={(e) => { left = { month, x: e.currentTarget.scrollLeft, y: e.currentTarget.scrollTop }; }}
      >
        <table className="w-full border-separate border-spacing-0 text-xs tabular-nums">
          <thead>
            <tr>
              <th scope="col" className="sticky top-0 left-0 z-20 min-w-36 border-r border-b bg-card px-3 text-left font-semibold sm:min-w-52">
                Worker ({shown.length})
              </th>
              {days.map(({ date, sunday }, i) => (
                <th
                  key={date} scope="col" aria-current={date === today ? "date" : undefined}
                  className={cn("sticky top-0 z-10 h-11 min-w-12 border-r border-b bg-card font-medium", sunday && "bg-[#fbf3e6]", date === today && "font-bold underline underline-offset-4")}
                >
                  {i + 1}
                  <span className="block font-normal text-muted-foreground">{formatDay(date).slice(0, 2)}</span>
                </th>
              ))}
              {mode === "hours" && <th scope="col" className="sticky top-0 z-10 min-w-16 border-b bg-card font-semibold">Total</th>}
            </tr>
          </thead>
          <tbody onClick={(e) => open(e.target)}>
            {shown.map((w) => <Row key={w.id} worker={w} days={days} mode={mode} />)}
          </tbody>
        </table>
        {shown.length === 0 && <p className="sticky left-0 p-12 text-center text-base text-muted-foreground">No attendance for these filters.</p>}
      </div>
    </section>
  );
}

const Key = ({ className, children }: { className: string; children: React.ReactNode }) => (
  <li className="flex items-center gap-1.5"><span aria-hidden className={cn("size-3.5 rounded-sm border", className)} />{children}</li>
);

/** Thousands of cells: a row draws again only when its own worker or the display changes. */
const Row = memo(function Row({ worker: w, days, mode }: { worker: GridWorker; days: { date: string; sunday: boolean }[]; mode: GridMode }) {
  return (
    <tr>
      <th scope="row" className="sticky left-0 z-[1] border-r border-b bg-card p-0 text-left font-normal">
        <button type="button" data-worker={w.code} className="block w-full px-3 py-1.5 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset">
          <span className="block max-w-32 truncate text-sm font-semibold sm:max-w-56" title={w.name}>{w.name}</span>
          <span className="block max-w-32 truncate text-muted-foreground sm:max-w-56"><span className="font-mono">{w.code}</span> {w.packages.join(", ")}</span>
        </button>
      </th>
      {w.cells.map((c, i) => (
        <td key={i} className={cn("h-11 border-r border-b p-0 text-center", days[i].sunday && !c && !w.leave[i] && SUNDAY)}>
          {/* Not a tab stop: the name before it opens the same records from a keyboard. */}
          {c && (
            <button
              type="button" tabIndex={-1} data-worker={w.code} data-day={days[i].date} title={note(c, w.leave[i])}
              className={cn("h-11 w-full px-1 leading-4 hover:underline", c.state === "missed" ? MISSED : c.state === "open" ? OPEN : DONE, c.flag && CORNER)}
            >
              <CellText cell={c} mode={mode} />
            </button>
          )}
          {!c && w.leave[i] && (
            <button type="button" tabIndex={-1} data-worker={w.code} data-leave="yes" title="See the leave" className={cn("h-11 w-full px-1 hover:underline", LEAVE)}>
              {LEAVE_SHORT[w.leave[i]!]}
            </button>
          )}
        </td>
      ))}
      {mode === "hours" && <td className="border-b px-2 text-center font-semibold">{w.hours.toFixed(1)}</td>}
    </tr>
  );
});

const note = (c: Cell, leave: string | null) => [c.flag, leave && `Also on approved leave (${leave})`, c.corrected && "Corrected by an admin", c.count > 1 && `${c.count} records`].filter(Boolean).join(". ") || undefined;

function CellText({ cell: c, mode }: { cell: Cell; mode: GridMode }) {
  const waiting = c.state === "missed" ? "no out" : "on site";
  const mark = c.corrected && <span className="ml-0.5 font-semibold">C</span>;
  if (mode === "hours") return c.state === "done" ? <>{c.hours?.toFixed(1)}{mark}</> : waiting;
  const claim = mode === "claim";
  return (
    <>
      <span className="block whitespace-nowrap">{claim ? claimIn(c.in) : c.in}{c.night && <span className="ml-0.5 font-semibold">N</span>}{mark}</span>
      <span className="block text-muted-foreground">{c.out ? (claim ? claimOut(c.out) : c.out) : waiting}</span>
    </>
  );
}
