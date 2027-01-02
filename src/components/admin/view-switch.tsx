"use client";

import { LoaderCircle } from "lucide-react";
import Link, { useLinkStatus } from "next/link";
import { useSearchParams } from "next/navigation";
import { toParams } from "@/lib/attendance-report";
import { type AttendanceView, viewHref } from "@/lib/month-grid";
import { cn } from "@/lib/utils";

const VIEWS = [
  { view: "normal", label: "Normal view" },
  { view: "dashboard", label: "Dashboard view" },
  { view: "missing", label: "Not clocked in" },
  { view: "changes", label: "Changes" },
] as const;

/** Switches the attendance page between its table of records, its month at a glance and who is missing. */
export function ViewSwitch({ current }: { current: AttendanceView }) {
  const params = toParams(new URLSearchParams(useSearchParams().toString()));
  return <ViewLinks views={VIEWS.map(({ view, label }) => ({ label, href: viewHref(params, view), current: view === current }))} />;
}

/** The same thing shown in different ways. */
export function ViewLinks({ views }: { views: { label: string; href: string; current: boolean }[] }) {
  return (
    <nav aria-label="View" className="flex flex-wrap gap-1 rounded-3xl border bg-card p-1">
      {views.map(({ label, href, current }) => (
        <Link
          key={label}
          href={href}
          aria-current={current ? "page" : undefined}
          className={cn(
            "flex h-9 items-center gap-1.5 rounded-full px-4 text-sm font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring",
            current ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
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
