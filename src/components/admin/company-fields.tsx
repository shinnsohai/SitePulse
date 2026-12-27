"use client";

import { useId, useState } from "react";
import { NativeSelect } from "@/components/admin/native-select";
import { Label } from "@/components/ui/label";
import type { ListItem } from "@/lib/database.types";

/** Submits "named_employer" and "payout_company". The second follows the first until they differ. */
export function CompanyFields({ companies, permit: permitNow, payout: payoutNow }: { companies: ListItem[]; permit: string; payout: string }) {
  const id = useId();
  const [permit, setPermit] = useState(permitNow);
  const [payout, setPayout] = useState(payoutNow);
  // A switched-off company stays available to the workers who already have it.
  const options = (current: string) => companies.filter((c) => c.is_active || c.name === current).map((c) => <option key={c.id}>{c.name}</option>);
  const field = (label: string, name: string, value: string, current: string, onChange: (value: string) => void, hint: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={id + name}>{label}</Label>
      <NativeSelect id={id + name} name={name} value={value} aria-describedby={`${id}${name}-hint`} onChange={(e) => onChange(e.target.value)}>
        <option value="">Not recorded</option>
        {options(current)}
      </NativeSelect>
      <p id={`${id}${name}-hint`} className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
  return (
    <>
      {field(
        "Work Permit company", "named_employer", permit, permitNow,
        (value) => {
          if (payout === permit) setPayout(value);
          setPermit(value);
        },
        companies.length === 0 ? "A Super Admin adds companies on the Companies page." : "Holds the work permit",
      )}
      {field("Payout company", "payout_company", payout, payoutNow, setPayout, "Pays the worker. Its logo is on the timecard.")}
    </>
  );
}
