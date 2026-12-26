"use client";

import { CalendarDays, Clock, HardHat } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/worker", label: "Clock", icon: Clock },
  { href: "/worker/attendance", label: "My days", icon: CalendarDays },
  { href: "/worker/ppe", label: "My PPE", icon: HardHat },
];

export function WorkerNav() {
  const pathname = usePathname();
  const current = LINKS.find((l) => l.href === pathname)?.href ?? "/worker";
  return (
    <nav aria-label="Worker" className="mx-auto flex w-full max-w-md gap-2 px-5 pb-3">
      {LINKS.map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          aria-current={href === current ? "page" : undefined}
          className={cn(
            "flex h-14 flex-1 items-center justify-center gap-1.5 rounded-full text-base font-semibold whitespace-nowrap",
            href === current ? "bg-primary text-primary-foreground" : "border border-input",
          )}
        >
          <Icon aria-hidden className="size-5 shrink-0" /> {label}
        </Link>
      ))}
    </nav>
  );
}
