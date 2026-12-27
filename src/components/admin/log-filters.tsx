"use client";

import { LoaderCircle } from "lucide-react";
import { useRef } from "react";
import { MultiSelect } from "@/components/admin/multi-select";
import { useQuery } from "@/components/admin/use-query";
import { Input } from "@/components/ui/input";
import { LOG_TYPES, parseLogFilters } from "@/lib/admin-logs";
import { toParams } from "@/lib/attendance-report";

const field = "min-w-36 flex-1 space-y-1.5 text-sm font-medium [&>span]:block";

export function LogFilters({ admins }: { admins: { id: string; name: string }[] }) {
  const { current, pending, set } = useQuery();
  const filters = parseLogFilters(toParams(current));
  const searchTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  return (
    <div className="relative flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4">
      <label className={field}>
        <span>From</span>
        <Input type="date" className="px-2 text-sm" value={filters.from ?? ""} onChange={(e) => set({ from: e.target.value })} />
      </label>
      <label className={field}>
        <span>To</span>
        <Input type="date" className="px-2 text-sm" value={filters.to ?? ""} onChange={(e) => set({ to: e.target.value })} />
      </label>
      <MultiSelect
        label="Admin" all="All admins" className={field}
        options={admins.map((a) => ({ value: a.id, label: a.name }))} value={filters.admins} onChange={(admin) => set({ admin })}
      />
      <MultiSelect
        label="Type" all="All types" className={field}
        options={Object.entries(LOG_TYPES).map(([value, label]) => ({ value, label }))} value={filters.types} onChange={(type) => set({ type })}
      />
      <label className={field}>
        <span>Search</span>
        <Input
          type="search" placeholder="Worker name or ID" defaultValue={filters.people}
          onChange={(e) => {
            const q = e.target.value;
            clearTimeout(searchTimer.current);
            searchTimer.current = setTimeout(() => set({ q }), 350);
          }}
        />
      </label>
      <label className="flex h-11 items-center gap-2 text-sm font-medium">
        <input type="checkbox" className="size-4 accent-primary" checked={filters.hideAutomatic} onChange={(e) => set({ auto: e.target.checked ? "hide" : "" })} />
        Hide what Site Pulse did by itself
      </label>
      <LoaderCircle aria-hidden className={`absolute top-3 right-3 size-5 animate-spin transition-opacity ${pending ? "" : "opacity-0"}`} />
    </div>
  );
}
