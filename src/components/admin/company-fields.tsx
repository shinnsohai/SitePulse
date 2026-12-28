"use client";

import { useId, useState } from "react";
import { useAccess } from "@/components/admin/access";
import { NativeSelect } from "@/components/admin/native-select";
import { Label } from "@/components/ui/label";
import type { ListItem } from "@/lib/database.types";

/** Submits "named_employer" and "payout_company". The second follows the first until they differ. */
export function CompanyFields({ companies, permit: permitNow, payout: payoutNow, isWorker }: { companies: ListItem[]; permit: string; payout: string; isWorker: boolean }) {
  const id = useId();
  const access = useAccess();
  // Someone new starts with the only company of a company admin.
  const first = !isWorker && !access.allCompanies && access.companies.length === 1 ? access.companies[0] : "";
  const [permit, setPermit] = useState(permitNow || first);
  const [payout, setPayout] = useState(payoutNow || first);
  /** A company of another admin, which only a Super Admin can replace. */
  const locked = (current: string) => current !== "" && !access.allCompanies && !access.companies.includes(current);
  // A switched-off company stays available to the workers who already have it.
  const options = (current: string) => companies.filter((c) => c.is_active || c.name === current).map((c) => <option key={c.id}>{c.name}</option>);
  const field = (label: string, name: string, value: string, current: string, onChange: (value: string) => void, hint: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={id + name}>{label}</Label>
      <NativeSelect id={id + name} name={name} value={value} disabled={locked(current)} aria-describedby={`${id}${name}-hint`} onChange={(e) => onChange(e.target.value)}>
        <option value="">Not recorded</option>
        {options(current)}
      </NativeSelect>
      {/* A field that is switched off is not sent. */}
      {locked(current) && <input type="hidden" name={name} value={value} />}
      <p id={`${id}${name}-hint`} className="text-xs text-muted-foreground">{locked(current) ? "Another admin's company. Only a Super Admin can change it." : hint}</p>
    </div>
  );
  return (
    <>
      {field(
        "Work Permit company", "named_employer", permit, permitNow,
        (value) => {
          if (payout === permit && !locked(payoutNow)) setPayout(value);
          setPermit(value);
        },
        companies.length === 0 ? "A Super Admin adds companies on the Companies page." : "Holds the work permit",
      )}
      {field("Payout company", "payout_company", payout, payoutNow, setPayout, "Pays the worker. Its logo is on the timecard.")}
    </>
  );
}
