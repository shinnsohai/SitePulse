"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useOptimistic, useRef, useTransition } from "react";

/** The filters in the address of the page, and how to change them. */
export function useQuery() {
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

  function set(changes: Record<string, string | string[]>) {
    const params = new URLSearchParams(latestQuery.current);
    for (const [key, value] of Object.entries(changes)) {
      params.delete(key);
      for (const v of [value].flat()) if (v) params.append(key, v);
    }
    // Another choice starts again at the first page.
    for (const key of ["page", "before"]) params.delete(key);
    startTransition(() => {
      setQuery(params.toString());
      router.replace(`${pathname}?${params}`, { scroll: false });
    });
  }
  return { current: new URLSearchParams(query), pending, set, router };
}
