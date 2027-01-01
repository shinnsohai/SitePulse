"use client";

import { Route } from "lucide-react";
import { useState } from "react";
import { confirmRole } from "@/app/admin/roster-actions";
import { NativeSelect } from "@/components/admin/native-select";
import { ToDoList } from "@/components/admin/to-do";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";
import type { ListItem, Package, RoleToConfirm, SubPackage } from "@/lib/database.types";
import { formatDay, formatTime } from "@/lib/dates";

type Lists = { packages: Package[]; subPackages: SubPackage[]; trades: ListItem[] };

/** Clock-ins at another place than the roster said, oldest first. `roles` is the first of `total`. */
export function RolesToConfirm({ roles, total, ...lists }: { roles: RoleToConfirm[]; total: number } & Lists) {
  if (total === 0) return null;
  return (
    <ToDoList
      icon={Route} title="Not as rostered: confirm the role" total={total}
      hint="Hours count for the place where they really worked. Say what work they did there."
    >
      <ul className="max-h-96 divide-y overflow-y-auto">{roles.map((r) => <Row key={r.id} role={r} {...lists} />)}</ul>
      {total > roles.length && <p className="pt-3 text-muted-foreground">Showing {roles.length} of {total}.</p>}
    </ToDoList>
  );
}

function Row({ role: r, packages, subPackages, trades }: { role: RoleToConfirm } & Lists) {
  const { pending, run } = useAction();
  const planned = r.rostered[0]?.role_id ?? trades.find((t) => t.name === r.trade)?.id ?? "";
  const [chosen, setChosen] = useState(planned);
  const told = r.rostered.map((p) =>
    [p.shift, packages.find((x) => x.id === p.package_id)?.name, subPackages.find((s) => s.id === p.sub_package_id)?.name, trades.find((t) => t.id === p.role_id)?.name].filter(Boolean).join(", "),
  );
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
      <div className="min-w-0 flex-1 basis-72">
        <p className="font-medium">{r.worker_name} ({r.worker_code}), {formatDay(r.attendance_date)}</p>
        <p>Worked: {r.shift}, {r.package_name}, {r.sub_package_name}, from {formatTime(r.clock_in_at)}</p>
        <p className="text-muted-foreground">Roster: {told.join("; or ")}</p>
      </div>
      <div className="flex items-center gap-2">
        <NativeSelect aria-label={`Role of ${r.worker_name}`} className="w-44" value={chosen} onChange={(e) => setChosen(e.target.value)}>
          <option value="">Choose role</option>
          {trades.filter((t) => t.is_active || t.id === chosen).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </NativeSelect>
        <Button size="sm" disabled={pending || !chosen} onClick={() => run(() => confirmRole(r.id, chosen), `Role of ${r.worker_name} confirmed`)}>Confirm</Button>
      </div>
    </li>
  );
}
