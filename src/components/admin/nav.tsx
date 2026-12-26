"use client";

import { CalendarOff, ClipboardList, HardHat, LayoutDashboard, Megaphone, Package, Users } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/admin", label: "Overview", icon: LayoutDashboard },
  { href: "/admin/attendance", label: "Attendance", icon: ClipboardList },
  { href: "/admin/leave", label: "Leave", icon: CalendarOff },
  { href: "/admin/workers", label: "Workers", icon: Users },
  { href: "/admin/ppe", label: "PPE", icon: HardHat },
  { href: "/admin/notices", label: "Notices", icon: Megaphone },
  { href: "/admin/packages", label: "Packages", icon: Package },
];

/** `alerts` is the number of things on the overview that wait for an admin. */
export function AdminNav({ alerts }: { alerts: number }) {
  const pathname = usePathname();
  const links = LINKS.map((link) => ({
    ...link,
    active: pathname === link.href || (link.href !== "/admin" && pathname.startsWith(`${link.href}/`)),
  }));
  return (
    <nav aria-label="Admin" className="-mx-1 flex gap-1 overflow-x-auto [scrollbar-width:none]">
      {links.map(({ href, label, icon: Icon, active }) => (
        <Link
          key={href}
          href={href}
          aria-current={active ? "page" : undefined}
          className={cn(
            "flex h-11 shrink-0 items-center gap-2 rounded-full px-3.5 text-sm font-medium",
            active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <Icon aria-hidden className="size-4" /> {label}
          {href === "/admin" && alerts > 0 && (
            <span className="min-w-5 rounded-full bg-destructive px-1.5 text-center text-xs leading-5 font-semibold text-white tabular-nums">
              {alerts > 99 ? "99+" : alerts}
              <span className="sr-only"> to look at</span>
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}
