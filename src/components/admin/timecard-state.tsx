import { TriangleAlert } from "lucide-react";
import { BAD, GOOD } from "@/components/admin/badge-tones";
import { Badge } from "@/components/ui/badge";
import type { Timecard, TimecardState } from "@/lib/database.types";
import { EXTRA_LIMIT, EXTRA_NEAR, extraHours, FIRST_MONTH_NAME } from "@/lib/timecard";
import { cn } from "@/lib/utils";

export const STATES: Record<TimecardState, { label: string; tone?: string }> = {
  before: { label: `Before ${FIRST_MONTH_NAME}` },
  empty: { label: "Nothing to sign" },
  running: { label: "Month not over" },
  fix: { label: "Needs correcting", tone: BAD },
  days: { label: "Days not signed" },
  worker: { label: "Month not signed" },
  ready: { label: "Ready to approve", tone: "border-transparent bg-[#e8eefc] text-[#27418c]" },
  approved: { label: "Approved", tone: GOOD },
};

export const StateBadge = ({ state }: { state: TimecardState }) => <Badge variant="outline" className={STATES[state].tone}>{STATES[state].label}</Badge>;

/** Hours beyond 8 a day, against the most that the law allows in a month. */
export function ExtraHours({ card }: { card: Pick<Timecard, "ot" | "bonus"> }) {
  const extra = extraHours(card);
  const over = extra > EXTRA_LIMIT;
  return (
    <span className={cn("tabular-nums", over && "font-semibold text-destructive", !over && extra >= EXTRA_NEAR && "font-semibold text-[#9c6500]")}>
      {extra.toFixed(1)}
      {extra >= EXTRA_NEAR && <span className="block text-xs">{over ? `Over ${EXTRA_LIMIT}` : `Near ${EXTRA_LIMIT}`}</span>}
    </span>
  );
}

export const Warning = ({ children }: { children: React.ReactNode }) => (
  <p className="flex items-start gap-2 rounded-lg border border-destructive p-3 text-sm">
    <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" /> <span>{children}</span>
  </p>
);
