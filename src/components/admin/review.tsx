"use client";

import { ListChecks } from "lucide-react";
import { useState } from "react";
import { FormDialog } from "@/components/admin/form-dialog";
import { Warning } from "@/components/admin/timecard-state";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/action-result";
import type { TimecardDay } from "@/lib/database.types";

/** Days with a late clock-in that no admin has decided. */
export const undecidedLate = (days: Pick<TimecardDay, "records">[]) =>
  days.filter((d) => d.records.some((r) => r.late_minutes !== null && r.late_accepted === null)).length;

/** Marks days as reviewed in one press. It asks first only when a late clock-in is not decided yet. */
export function ReviewButton(p: {
  children: React.ReactNode;
  label?: string;
  size?: "sm";
  disabled?: boolean;
  late: number;
  success: string;
  action: () => Promise<ActionResult>;
  onDone?: () => void;
}) {
  const { pending, run } = useAction();
  const [asking, setAsking] = useState(false);
  const review = () =>
    run(p.action, p.success, () => {
      setAsking(false);
      p.onDone?.();
    });
  return (
    <>
      <Button variant="outline" size={p.size} aria-label={p.label} disabled={p.disabled || pending} onClick={() => (p.late > 0 ? setAsking(true) : review())}>
        <ListChecks aria-hidden /> {p.children}
      </Button>
      {asking && (
        <FormDialog
          title="Mark as reviewed?" submitLabel="Mark as reviewed" pending={pending} onClose={() => setAsking(false)} onSubmit={review}
          description="You can still decide it later. If that changes the hours, the day comes back to review."
        >
          <Warning>{p.late === 1 ? "1 day has a late clock-in that is not decided. It counts" : `${p.late} days have a late clock-in that is not decided. They count`} from the real clock-in.</Warning>
        </FormDialog>
      )}
    </>
  );
}
