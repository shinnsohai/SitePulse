"use client";

import { LoaderCircle } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useOptimistic, useRef, useTransition } from "react";
import { NativeSelect } from "@/components/admin/native-select";
import { Input } from "@/components/ui/input";
import { parseFilters, SHIFTS, STATUSES } from "@/lib/attendance-report";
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
  const filters = parseFilters(Object.fromEntries(new URLSearchParams(query)));
  const searchTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Keeps the page live while someone is looking at it.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [router]);

  function set(changes: Record<string, string>) {
    const params = new URLSearchParams(latestQuery.current);
    for (const [key, value] of Object.entries(changes)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    params.delete("page");
    startTransition(() => {
      setQuery(params.toString());
      router.replace(`${pathname}?${params}`, { scroll: false });
    });
  }

  const areas = subPackages.filter((s) => s.package_id === filters.packageId);
  const field = "min-w-36 flex-1 space-y-1.5 text-sm font-medium";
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
      <label className={field}>
        <span>Shift</span>
        <NativeSelect value={filters.shift ?? ""} onChange={(e) => set({ shift: e.target.value })}>
          <option value="">All shifts</option>
          {SHIFTS.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </NativeSelect>
      </label>
      <label className={field}>
        <span>Package</span>
        <NativeSelect value={filters.packageId ?? ""} onChange={(e) => set({ package: e.target.value, sub: "" })}>
          <option value="">All packages</option>
          {packages.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </NativeSelect>
      </label>
      <label className={field}>
        <span>Sub-package</span>
        <NativeSelect
          value={filters.subPackageId ?? ""}
          disabled={!filters.packageId}
          onChange={(e) => set({ sub: e.target.value })}
        >
          <option value="">{filters.packageId ? "All sub-packages" : "Package first"}</option>
          {areas.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </NativeSelect>
      </label>
      <label className={field}>
        <span>Trade</span>
        <NativeSelect value={filters.trade ?? ""} onChange={(e) => set({ trade: e.target.value })}>
          <option value="">All trades</option>
          {trades.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </NativeSelect>
      </label>
      <label className={field}>
        <span>Status</span>
        <NativeSelect value={filters.status ?? ""} onChange={(e) => set({ status: e.target.value })}>
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </NativeSelect>
      </label>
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
