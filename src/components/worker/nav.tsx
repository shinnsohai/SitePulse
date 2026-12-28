"use client";

import { CalendarDays, Clock, HardHat, Megaphone } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslator } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/worker", label: "Clock", icon: Clock },
  { href: "/worker/attendance", label: "My days", icon: CalendarDays },
  { href: "/worker/ppe", label: "My PPE", icon: HardHat },
  { href: "/worker/notices", label: "Notices", icon: Megaphone },
] as const;

/** `unread` is the number of notices the worker has not read. */
export function WorkerNav({ unread }: { unread: number }) {
  const pathname = usePathname();
  const { t } = useTranslator();
  const tab = LINKS.findIndex((l) => l.href === pathname);
  return (
    <nav aria-label="Worker" className="mx-auto w-full max-w-md px-5 pb-3">
      <div className="t-tabs" style={{ "--tabs": LINKS.length, "--tab": Math.max(tab, 0) } as React.CSSProperties}>
        <span aria-hidden className={cn("t-tabs-pill rounded-xl bg-primary", tab < 0 && "opacity-0")} />
        {LINKS.map(({ href, label, icon: Icon }, i) => (
          <Link
            key={href}
            href={href}
            aria-current={i === tab ? "page" : undefined}
            className={cn(
              "t-tab relative flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl border text-center text-base leading-tight font-semibold [&:lang(bn)]:text-sm [&:lang(ta)]:text-[0.8125rem]",
              i === tab ? "border-transparent text-primary-foreground" : "border-input",
            )}
          >
            <Icon aria-hidden className="size-5 shrink-0" /> {t(label)}
            {href === "/worker/notices" && unread > 0 && (
              <span key={unread} className="t-badge absolute top-1 right-1 min-w-6 rounded-full bg-destructive px-1.5 text-center text-sm leading-6 font-semibold text-white tabular-nums">{unread > 99 ? "99+" : unread}</span>
            )}
          </Link>
        ))}
      </div>
    </nav>
  );
}
