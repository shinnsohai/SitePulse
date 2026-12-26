"use client";

import { CalendarDays, Clock, HardHat } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslator } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/worker", label: "Clock", icon: Clock },
  { href: "/worker/attendance", label: "My days", icon: CalendarDays },
  { href: "/worker/ppe", label: "My PPE", icon: HardHat },
] as const;

export function WorkerNav() {
  const pathname = usePathname();
  const { t } = useTranslator();
  const current = LINKS.find((l) => l.href === pathname)?.href ?? "/worker";
  return (
    <nav aria-label="Worker" className="mx-auto flex w-full max-w-md gap-2 px-5 pb-3">
      {LINKS.map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          aria-current={href === current ? "page" : undefined}
          className={cn(
            "flex h-16 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl text-base font-semibold whitespace-nowrap [&:lang(ta)]:text-sm",
            href === current ? "bg-primary text-primary-foreground" : "border border-input",
          )}
        >
          <Icon aria-hidden className="size-5 shrink-0" /> {t(label)}
        </Link>
      ))}
    </nav>
  );
}
