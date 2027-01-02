"use client";

import { CalendarCheck, CircleCheck, GraduationCap, FileSpreadsheet, FileText, LoaderCircle, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { recordExport } from "@/app/admin/log-actions";
import { approveTimecards, loadTimecardSheets, reviewMonths } from "@/app/admin/timecard-actions";
import { DayMarksDialog } from "@/components/admin/day-marks";
import { EarlyClosingDialog, earlyWords } from "@/components/admin/early-closing";
import { FormDialog } from "@/components/admin/form-dialog";
import { MonthLinks } from "@/components/admin/month-links";
import { ReviewButton } from "@/components/admin/review";
import { NativeSelect } from "@/components/admin/native-select";
import { ExtraHours, StateBadge, STATES, Warning } from "@/components/admin/timecard-state";
import { TimecardViews } from "@/components/admin/timecard-views";
import { useAction } from "@/components/admin/use-action";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { TimecardState } from "@/lib/database.types";
import { FIRST_MONTH, FIRST_MONTH_NAME, type SheetCard } from "@/lib/timecard";
import type { ListedTimecard, TimecardSummary } from "@/lib/timecards";
import { cn } from "@/lib/utils";

const PER_REQUEST = 25;
const canApprove = (c: TimecardSummary) => c.state === "ready" || c.state === "worker";
const people = (n: number) => `${n} ${n === 1 ? "worker" : "workers"}`;

export function TimecardsManager({ month, today, cards }: { month: string; today: string; cards: ListedTimecard[] }) {
  const { pending, run } = useAction();
  const [find, setFind] = useState("");
  const [state, setState] = useState<"work" | "all" | "early" | "review" | TimecardState>("work");
  const [company, setCompany] = useState("");
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [approving, setApproving] = useState(false);
  const [closing, setClosing] = useState(false);
  const [marking, setMarking] = useState(false);
  const [making, setMaking] = useState<string | null>(null);

  const words = find.trim().toLowerCase();
  const hasWork = (c: ListedTimecard) => c.days_recorded > 0 || c.unsigned > 0 || c.blocked > 0 || c.state === "approved";
  const shown = cards.filter(
    (c) =>
      (state === "all" || (state === "early" && c.early_last_day !== null) || (state === "review" && c.to_review > 0) || (state === "work" ? hasWork(c) : c.state === state)) &&
      (!company || c.payout_company === company) &&
      [c.worker_name, c.worker_code, c.trade ?? ""].some((text) => text.toLowerCase().includes(words)),
  );
  const companies = [...new Set(cards.flatMap((c) => c.payout_company ?? []))].sort();
  // Nothing ticked means everyone in the list. What is hidden is never included.
  const ticked = shown.filter((c) => chosen.has(c.id));
  const meant = ticked.length > 0 ? ticked : shown;
  const ready = meant.filter(canApprove);
  // Only those who are ticked: closing everyone early is never meant.
  const canClose = month >= FIRST_MONTH && month >= today.slice(0, 7);
  const closable = canClose ? ticked.filter((c) => c.state !== "approved") : [];
  // Only those who are ticked, as with closing early.
  const started = month >= FIRST_MONTH && month <= today.slice(0, 7);
  const reviewable = started ? ticked.filter((c) => c.to_review > 0) : [];
  const toReview = reviewable.reduce((sum, c) => sum + c.to_review, 0);
  // Why a button is faded, since a faded button cannot say it itself.
  const hint =
    month < FIRST_MONTH ? `Timecards start with ${FIRST_MONTH_NAME}. This month can only be looked at and saved.`
    : ticked.length === 0 ? `Tick some, or Excel, PDF and Approve work on all of them. To mark days as reviewed${month >= FIRST_MONTH ? `${canClose ? ", close early" : ""} or enter a course or downtime` : canClose ? " or close early" : ""}, tick workers first.`
    : canClose && closable.length === 0 ? "An approved month cannot be closed early."
    : reviewable.length === 0 ? "They have no finished day left to review."
    : "";
  const markable = month >= FIRST_MONTH ? ticked.filter((c) => c.state !== "approved") : [];
  const notSigned = ready.filter((c) => c.state === "worker").length;
  const late = ready.reduce((sum, c) => sum + c.late, 0);
  const notReviewed = ready.reduce((sum, c) => sum + c.to_review, 0);
  const tick = (ids: string[], on: boolean) => {
    const next = new Set(chosen);
    for (const id of ids) if (on) next.add(id); else next.delete(id);
    setChosen(next);
  };

  async function save(kind: "excel" | "pdf") {
    setMaking(kind);
    try {
      const name = `Timecards ${month}`;
      const kept = await recordExport(`${name}.${kind === "excel" ? "xlsx" : "pdf"}`, meant.length);
      if (!kept.ok) return void toast.error(kept.error);
      const sheets: SheetCard[] = [];
      for (let i = 0; i < meant.length; i += PER_REQUEST) {
        const result = await loadTimecardSheets(month, meant.slice(i, i + PER_REQUEST).map((c) => c.id));
        if (!result.ok) return void toast.error(result.error);
        sheets.push(...result.data);
      }
      const files = await import("@/lib/timecard-files");
      if (kind === "excel") files.save(await files.timecardsExcel(sheets), `${name}.xlsx`);
      else files.save(await files.timecardsPdf(sheets), `${name}.pdf`);
    } catch (e) {
      console.error("Timecards not saved", e);
      toast.error("Could not make the file. Try again.");
    } finally {
      setMaking(null);
    }
  }
  const icon = (kind: string, Icon: typeof FileText) => (making === kind ? <LoaderCircle aria-hidden className="animate-spin" /> : <Icon aria-hidden />);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Timecards</h1>
        <div className="flex flex-wrap items-center gap-3">
          <TimecardViews current="month" />
          <MonthLinks month={month} path="/admin/timecards" />
          <Link href="/admin/rules" className={cn(buttonVariants({ variant: "outline" }))}><SlidersHorizontal aria-hidden /> Rules</Link>
        </div>
      </div>
      <p className="max-w-3xl text-muted-foreground">
        Workers sign each day, then the month. You can review finished days at any time, and approve the month after it ends, which locks it. For someone who goes on leave or resigns, close it early. Hours, not money.
      </p>
      <section aria-label="Timecards of this month" className="rounded-xl border bg-card">
        <div className="flex flex-wrap items-center gap-2 p-4 pb-3">
          <Input type="search" aria-label="Find a worker" placeholder="Find name, ID or trade" className="h-10 min-w-48 flex-1" value={find} onChange={(e) => setFind(e.target.value)} />
          <NativeSelect aria-label="Status" className="w-auto" value={state} onChange={(e) => setState(e.target.value as typeof state)}>
            <option value="work">With hours</option>
            <option value="all">All workers</option>
            {cards.some((c) => c.to_review > 0) && <option value="review">Days to review</option>}
            {cards.some((c) => c.early_last_day) && <option value="early">Closed early</option>}
            {(Object.keys(STATES) as TimecardState[]).filter((s) => cards.some((c) => c.state === s)).map((s) => <option key={s} value={s}>{STATES[s].label}</option>)}
          </NativeSelect>
          {companies.length > 1 && (
            <NativeSelect aria-label="Payout company" className="w-auto max-w-56" value={company} onChange={(e) => setCompany(e.target.value)}>
              <option value="">All payout companies</option>
              {companies.map((c) => <option key={c}>{c}</option>)}
            </NativeSelect>
          )}
          <Button variant="outline" disabled={meant.length === 0 || making !== null} onClick={() => void save("excel")}>{icon("excel", FileSpreadsheet)} Excel</Button>
          <Button variant="outline" disabled={meant.length === 0 || making !== null} onClick={() => void save("pdf")}>{icon("pdf", FileText)} PDF</Button>
          {started && (
            <ReviewButton
              disabled={reviewable.length === 0} late={reviewable.reduce((sum, c) => sum + c.late, 0)}
              action={() => reviewMonths(month, Object.fromEntries(reviewable.map((c) => [c.id, c.content!])))}
              success={`${toReview} ${toReview === 1 ? "day" : "days"} of ${people(reviewable.length)} reviewed`} onDone={() => setChosen(new Set())}
            >
              Mark reviewed {reviewable.length > 0 && reviewable.length}
            </ReviewButton>
          )}
          {canClose && (
            <Button variant="outline" disabled={closable.length === 0} onClick={() => setClosing(true)}>
              <CalendarCheck aria-hidden /> Close early {closable.length > 0 && closable.length}
            </Button>
          )}
          {month >= FIRST_MONTH && <Button variant="outline" disabled={markable.length === 0} onClick={() => setMarking(true)}><GraduationCap aria-hidden /> Course or downtime {markable.length > 0 && markable.length}</Button>}
          <Button disabled={ready.length === 0} onClick={() => setApproving(true)}><CircleCheck aria-hidden /> Approve {ready.length > 0 && ready.length}</Button>
        </div>
        <p className="px-4 pb-3 text-sm text-muted-foreground" aria-live="polite">
          {ticked.length > 0 ? `${people(ticked.length)} ticked of ${shown.length} shown.` : `${people(shown.length)} shown.`} {hint}
        </p>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10 pl-4">
                <input
                  type="checkbox" aria-label="Tick all shown" className="size-4 accent-primary" disabled={shown.length === 0}
                  checked={shown.length > 0 && ticked.length === shown.length} onChange={(e) => tick(shown.map((c) => c.id), e.target.checked)}
                />
              </TableHead>
              <TableHead>Worker</TableHead>
              <TableHead>Payout company</TableHead>
              {["Days", "NT", "OT", "Bonus", "Other", "Over 8 a day"].map((h) => <TableHead key={h} className="text-right">{h}</TableHead>)}
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((c) => (
              <TableRow key={c.id} className="relative">
                <TableCell className="pl-4">
                  <input
                    type="checkbox" aria-label={`Tick ${c.worker_name}`} className="relative z-10 size-4 accent-primary"
                    checked={chosen.has(c.id)} onChange={(e) => tick([c.id], e.target.checked)}
                  />
                </TableCell>
                <TableCell>
                  <Link href={`/admin/timecards/${c.id}?month=${month}`} className="font-medium underline-offset-4 outline-none after:absolute after:inset-0 hover:underline focus-visible:after:ring-3 focus-visible:after:ring-ring">
                    {c.worker_name}
                  </Link>
                  <span className="block text-sm text-muted-foreground">{[c.worker_code, c.trade].filter(Boolean).join(", ")}</span>
                </TableCell>
                <TableCell className="max-w-56 truncate">{c.payout_company ?? <span className="text-muted-foreground">Not set</span>}</TableCell>
                <TableCell className="text-right tabular-nums">{c.days_recorded}</TableCell>
                <TableCell className="text-right tabular-nums">{c.nt.toFixed(1)}</TableCell>
                <TableCell className="text-right tabular-nums">{c.ot.toFixed(1)}</TableCell>
                <TableCell className="text-right tabular-nums">{c.bonus.toFixed(2)}</TableCell>
                <TableCell className="text-right tabular-nums">{c.other.toFixed(2)}</TableCell>
                <TableCell className="text-right"><ExtraHours card={c} /></TableCell>
                <TableCell className="space-y-1">
                  <StateBadge state={c.state} />
                  {c.early_last_day && <span className="block max-w-64 text-sm whitespace-normal">{earlyWords(c)}</span>}
                  {(c.unsigned > 0 || c.blocked > 0 || c.late > 0 || c.to_review > 0) && (
                    <span className="block text-sm text-muted-foreground">
                      {[c.unsigned > 0 && `${c.unsigned} to sign`, c.blocked > 0 && `${c.blocked} to correct`, c.late > 0 && `${c.late} late to decide`, started && c.to_review > 0 && `${c.to_review} to review`].filter(Boolean).join(", ")}
                    </span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {shown.length === 0 && <p className="py-12 text-center text-muted-foreground">No timecards match.</p>}
      </section>

      {marking && <DayMarksDialog workers={markable.map((c) => ({ id: c.id, name: c.worker_name }))} month={month} onClose={() => setMarking(false)} onDone={() => setChosen(new Set())} />}
      {closing && (
        <EarlyClosingDialog
          workers={closable.map((c) => ({ id: c.id, name: c.worker_name }))} month={month} today={today}
          onClose={() => setClosing(false)} onDone={() => setChosen(new Set())}
        />
      )}
      {approving && (
        <FormDialog
          title={`Approve ${people(ready.length)}?`} submitLabel="Approve and sign" pending={pending} onClose={() => setApproving(false)}
          description="Your e-sign goes on each timecard. After that nothing in the month can change, unless a Super Admin opens it again."
          onSubmit={() =>
            run(() => approveTimecards(month, Object.fromEntries(ready.map((c) => [c.id, c.content!]))), `${people(ready.length)} approved`, () => {
              setApproving(false);
              setChosen(new Set());
            })
          }
        >
          {meant.length > ready.length && <p>{people(meant.length - ready.length)} in your choice cannot be approved yet, and {meant.length - ready.length === 1 ? "is" : "are"} left out.</p>}
          {notSigned > 0 && <Warning>{people(notSigned)} signed every day but not the month. The Employee Signature box will be empty.</Warning>}
          {notReviewed > 0 && <Warning>{notReviewed} {notReviewed === 1 ? "day was" : "days were"} not reviewed. Approving accepts {notReviewed === 1 ? "it" : "them"} as shown.</Warning>}
          {late > 0 && <Warning>{late} late {late === 1 ? "clock-in is" : "clock-ins are"} not decided. {late === 1 ? "It counts" : "They count"} from the real clock-in.</Warning>}
        </FormDialog>
      )}
    </>
  );
}
