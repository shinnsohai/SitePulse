"use client";

import { LoaderCircle } from "lucide-react";
import Link, { useLinkStatus } from "next/link";
import { useSearchParams } from "next/navigation";
import { toParams } from "@/lib/attendance-report";
import { viewHref } from "@/lib/month-grid";
import { cn } from "@/lib/utils";

const VIEWS = [
  { view: "normal", label: "Normal view" },
  { view: "dashboard", label: "Dashboard view" },
] as const;

/** Switches the attendance page between its table of records and its month at a glance. */
export function ViewSwitch({ current }: { current: "normal" | "dashboard" }) {
  const params = toParams(new URLSearchParams(useSearchParams().toString()));
  return (
    <nav aria-label="View" className="flex gap-1 rounded-full border bg-card p-1">
      {VIEWS.map(({ view, label }) => (
        <Link
          key={view}
          href={viewHref(params, view)}
          aria-current={view === current ? "page" : undefined}
          className={cn(
            "flex h-9 items-center gap-1.5 rounded-full px-4 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring",
            view === current ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          {label} <Pending />
        </Link>
      ))}
    </nav>
  );
}

function Pending() {
  return useLinkStatus().pending ? <LoaderCircle aria-label="Loading" className="size-4 animate-spin" /> : null;
}
