"use client";

import { LoaderCircle } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useOptimistic, useRef, useTransition } from "react";
import { MultiSelect, named } from "@/components/admin/multi-select";
import { Input } from "@/components/ui/input";
import { FLAGS, NO_TRADE, parseFilters, SHIFTS, STATUSES, toParams } from "@/lib/attendance-report";
import type { Package, SubPackage } from "@/lib/database.types";
import { parseMonth } from "@/lib/month-grid";
import { scopeOptions } from "@/lib/work-scope";

type Props = {
  packages: Pick<Package, "id" | "name" | "site">[];
  subPackages: Pick<SubPackage, "id" | "name" | "package_id">[];
  trades: string[];
  /** The overview shows one day; the attendance table takes a range and search; its dashboard shows a month. */
  mode: "day" | "range" | "month";
};

const REFRESH_MS = 60_000;
/** A month is far more to load, and mostly past days. */
const MONTH_REFRESH_MS = 5 * 60_000;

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
    }, mode === "month" ? MONTH_REFRESH_MS : REFRESH_MS);
    return () => clearInterval(timer);
  }, [router, mode]);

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

  const scope = { sites: chosen("site"), packages: chosen("package"), subs: chosen("sub") };
  const options = scopeOptions({ packages, subPackages }, scope);
  const setScope = (change: Partial<typeof scope>) => {
    const next = { ...scope, ...change };
    const { keep } = scopeOptions({ packages, subPackages }, next);
    set({ site: next.sites, package: keep.packages, sub: keep.subs });
  };
  const field = "min-w-36 flex-1 space-y-1.5 text-sm font-medium [&>span]:block";
  return (
    <div className="relative flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4">
      {mode === "month" ? (
        <label className={field}>
          <span>Month</span>
          <Input
            type="month" className="px-2 text-sm"
            value={parseMonth(toParams(current))}
            onChange={(e) => e.target.value && set({ month: e.target.value })}
          />
        </label>
      ) : mode === "day" ? (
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
        label="Site" all="All sites" className={field}
        options={options.sites.map(named)}
        value={scope.sites} onChange={(sites) => setScope({ sites })}
      />
      <MultiSelect
        label="Package" all="All packages" className={field}
        options={options.packages}
        value={scope.packages} onChange={(ids) => setScope({ packages: ids })}
      />
      <MultiSelect
        label="Sub-package" className={field}
        all={scope.packages.length ? "All sub-packages" : "Package first"}
        disabled={scope.packages.length === 0}
        options={options.subPackages}
        value={scope.subs} onChange={(subs) => setScope({ subs })}
      />
      <MultiSelect
        label="Trade" all="All trades" className={field}
        options={[...trades, NO_TRADE].map(named)}
        value={chosen("trade")} onChange={(trade) => set({ trade })}
      />
      {mode !== "month" && (
        <MultiSelect
          label="Status" all="All statuses" className={field}
          options={STATUSES.map(named)}
          value={chosen("status")} onChange={(status) => set({ status })}
        />
      )}
      {mode === "range" && (
        <MultiSelect
          label="To check" all="Any reason" className={field}
          options={Object.entries(FLAGS).map(([value, f]) => ({ value, label: f.label }))}
          value={chosen("flag")} onChange={(flag) => set({ flag })}
        />
      )}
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
