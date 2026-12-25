"use client";

import { LoaderCircle } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useOptimistic, useRef, useTransition } from "react";
import { MultiSelect } from "@/components/admin/multi-select";
import { Input } from "@/components/ui/input";
import { parseFilters, SHIFTS, STATUSES, toParams } from "@/lib/attendance-report";
import type { Package, SubPackage } from "@/lib/database.types";

type Props = {
  packages: Pick<Package, "id" | "name">[];
  subPackages: Pick<SubPackage, "id" | "name" | "package_id">[];
  trades: string[];
  /** The overview shows one day; the attendance table takes a range and search. */
  mode: "day" | "range";
};

const REFRESH_MS = 60_000;

export function Filters({ packages, subPackages, trades, mode }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  // Shows a choice at once and builds the next one on it, so that quick changes
  // are not lost while the page is still loading.
  const [query, setQuery] = useOptimistic(useSearchParams().toString());
  const latestQuery = useRef(query);
  useEffect(() => {
    latestQuery.current = query;
  }, [query]);
  const current = new URLSearchParams(query);
  const filters = parseFilters(toParams(current));
  const chosen = (key: string) => current.getAll(key).filter(Boolean);
  const searchTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Keeps the page live while someone is looking at it.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [router]);

  function set(changes: Record<string, string | string[]>) {
    const params = new URLSearchParams(latestQuery.current);
    for (const [key, value] of Object.entries(changes)) {
      params.delete(key);
      for (const v of [value].flat()) if (v) params.append(key, v);
    }
    params.delete("page");
    startTransition(() => {
      setQuery(params.toString());
      router.replace(`${pathname}?${params}`, { scroll: false });
    });
  }

  const packageIds = chosen("package");
  const areas = subPackages.filter((s) => packageIds.includes(s.package_id));
  const areaPackage = (id: string) => subPackages.find((s) => s.id === id)?.package_id;
  const named = (name: string) => ({ value: name, label: name });
  const field = "min-w-36 flex-1 space-y-1.5 text-sm font-medium [&>span]:block";
  return (
    <div className="relative flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4">
      {mode === "day" ? (
        <label className={field}>
          <span>Date</span>
          <Input
            type="date" className="px-2 text-sm"
            value={filters.from}
            onChange={(e) => e.target.value && set({ date: e.target.value, from: "", to: "" })}
          />
        </label>
      ) : (
        <>
          <label className={field}>
            <span>From</span>
            <Input
              type="date" className="px-2 text-sm"
              value={filters.from}
              onChange={(e) => {
                const from = e.target.value;
                if (from) set({ date: "", from, to: from > filters.to ? from : filters.to });
              }}
            />
          </label>
          <label className={field}>
            <span>To</span>
            <Input
              type="date" className="px-2 text-sm"
              value={filters.to}
              onChange={(e) => {
                const to = e.target.value;
                if (to) set({ date: "", from: to < filters.from ? to : filters.from, to });
              }}
            />
          </label>
        </>
      )}
      <MultiSelect
        label="Shift" all="All shifts" className={field}
        options={SHIFTS.map(named)}
        value={chosen("shift")} onChange={(shift) => set({ shift })}
      />
      <MultiSelect
        label="Package" all="All packages" className={field}
        options={packages.map((p) => ({ value: p.id, label: p.name }))}
        value={packageIds}
        onChange={(ids) =>
          set({ package: ids, sub: chosen("sub").filter((id) => ids.includes(areaPackage(id) ?? "")) })
        }
      />
      <MultiSelect
        label="Sub-package" className={field}
        all={packageIds.length ? "All sub-packages" : "Package first"}
        disabled={packageIds.length === 0}
        options={areas.map((s) => ({
          value: s.id,
          label: packageIds.length > 1 ? `${packages.find((p) => p.id === s.package_id)?.name}: ${s.name}` : s.name,
        }))}
        value={chosen("sub")} onChange={(sub) => set({ sub })}
      />
      <MultiSelect
        label="Trade" all="All trades" className={field}
        options={trades.map(named)}
        value={chosen("trade")} onChange={(trade) => set({ trade })}
      />
      <MultiSelect
        label="Status" all="All statuses" className={field}
        options={STATUSES.map(named)}
        value={chosen("status")} onChange={(status) => set({ status })}
      />
      {mode === "range" && (
        <label className={field}>
          <span>Search</span>
          <Input
            type="search"
            placeholder="Name, ID or trade"
            defaultValue={filters.search}
            onChange={(e) => {
              const q = e.target.value;
              clearTimeout(searchTimer.current);
              searchTimer.current = setTimeout(() => set({ q }), 350);
            }}
          />
        </label>
      )}
      <LoaderCircle
        aria-hidden
        className={`absolute top-3 right-3 size-5 animate-spin transition-opacity ${pending ? "" : "opacity-0"}`}
      />
    </div>
  );
}
