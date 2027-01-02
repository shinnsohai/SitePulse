"use client";

import { BadgeCheck, Banknote, Building2, CalendarOff, CalendarRange, ChartNoAxesCombined, ClipboardList, FileClock, HardHat, LayoutDashboard, LogOut, Megaphone, Menu, MonitorSmartphone, Package, PanelLeftClose, PanelLeftOpen, ReceiptText, ScrollText, SlidersHorizontal, UserCog, UserRound, Users, Wrench } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { logoutAdmin } from "@/app/admin/actions";
import { useAccess } from "@/components/admin/access";
import { Brand } from "@/components/brand";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { SIDE_BAR_COOKIE } from "@/lib/side-bar";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/admin", label: "Overview", icon: LayoutDashboard },
  { href: "/admin/attendance", label: "Attendance", icon: ClipboardList },
  { href: "/admin/roster", label: "Roster", icon: CalendarRange },
  { href: "/admin/timecards", label: "Timecards", icon: FileClock },
  { href: "/admin/rules", label: "Rules", icon: SlidersHorizontal },
  { href: "/admin/money", label: "Money", icon: ChartNoAxesCombined, onlyPayroll: true, allCompanies: true },
  { href: "/admin/claims", label: "Claims", icon: ReceiptText, onlyPayroll: true, allCompanies: true },
  { href: "/admin/pay", label: "Pay", icon: Banknote, onlyPayroll: true },
  { href: "/admin/leave", label: "Leave", icon: CalendarOff },
  { href: "/admin/workers", label: "Workers", icon: Users },
  { href: "/admin/certificates", label: "Certificates", icon: BadgeCheck },
  { href: "/admin/ppe", label: "PPE", icon: HardHat },
  { href: "/admin/notices", label: "Notices", icon: Megaphone },
  { href: "/admin/packages", label: "Packages", icon: Package },
  { href: "/admin/kiosks", label: "Kiosks", icon: MonitorSmartphone, allCompanies: true },
  { href: "/admin/trades", label: "Trades", icon: Wrench },
  { href: "/admin/companies", label: "Companies", icon: Building2, onlySuper: true },
  { href: "/admin/admins", label: "Admins", icon: UserCog, onlySuper: true },
  { href: "/admin/logs", label: "Logs", icon: ScrollText, onlySuper: true },
];

type Props = {
  /** The number of things on the overview that wait for an admin. */
  alerts: number;
  name: string;
  /** Also shows the pages for Super Admins. */
  isSuper: boolean;
  /** Also shows the pay pages. */
  payroll?: boolean;
};

const ROW = "flex h-11 w-full shrink-0 items-center gap-3 rounded-lg px-3.5 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring";
const QUIET = "text-muted-foreground hover:bg-muted hover:text-foreground";

/** The side bar on wide screens, and a bar with a menu on narrow ones. */
export function AdminNav({ alerts, name, isSuper, payroll, collapsed: initial }: Props & { collapsed: boolean }) {
  const [collapsed, setCollapsed] = useState(initial);
  const [menu, setMenu] = useState(false);
  const toggle = () => {
    document.cookie = `${SIDE_BAR_COOKIE}=${collapsed ? "open" : "collapsed"}; path=/admin; max-age=31536000; samesite=lax`;
    setCollapsed(!collapsed);
  };
  return (
    <>
      <aside className={cn("t-resize sticky top-0 hidden h-dvh shrink-0 flex-col gap-4 overflow-hidden border-r bg-card px-2.5 py-4 lg:flex", collapsed ? "w-17" : "w-60")}>
        <Brand compact={collapsed} className="px-1" />
        <button type="button" aria-expanded={!collapsed} onClick={toggle} className={cn(ROW, QUIET)} title={collapsed ? "Expand side bar" : undefined}>
          {collapsed ? <PanelLeftOpen aria-hidden className="size-4 shrink-0" /> : <PanelLeftClose aria-hidden className="size-4 shrink-0" />}
          <span className={collapsed ? "sr-only" : undefined}>{collapsed ? "Expand side bar" : "Collapse"}</span>
        </button>
        <Links alerts={alerts} isSuper={isSuper} payroll={payroll} collapsed={collapsed} />
        <Account name={name} collapsed={collapsed} />
      </aside>

      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b bg-card px-4 py-2.5 lg:hidden">
        <Brand />
        <button type="button" onClick={() => setMenu(true)} className="flex h-11 items-center gap-2 rounded-full border border-input px-4 text-sm font-medium">
          <Menu aria-hidden className="size-4" /> Menu <Count alerts={alerts} />
        </button>
      </header>
      <Dialog open={menu} onOpenChange={setMenu}>
        <DialogContent from="left" className="top-0 left-0 flex h-dvh w-72 max-w-full translate-x-0 translate-y-0 flex-col gap-4 rounded-none sm:max-w-72">
          <DialogTitle className="sr-only">Menu</DialogTitle>
          <Brand />
          <Links alerts={alerts} isSuper={isSuper} payroll={payroll} onChoose={() => setMenu(false)} />
          <Account name={name} onChoose={() => setMenu(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function Links({ alerts, isSuper, payroll, collapsed, onChoose }: Omit<Props, "name"> & { collapsed?: boolean; onChoose?: () => void }) {
  const pathname = usePathname();
  const { allCompanies } = useAccess();
  return (
    <nav aria-label="Admin" className="-mx-1 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-1">
      {LINKS.filter((l) => (isSuper || !l.onlySuper) && (payroll || !l.onlyPayroll) && (allCompanies || !l.allCompanies)).map(({ href, label, icon: Icon }) => {
        const active = pathname === href || (href !== "/admin" && pathname.startsWith(`${href}/`));
        return (
          <Link
            key={href}
            href={href}
            onClick={onChoose}
            title={collapsed ? label : undefined}
            aria-current={active ? "page" : undefined}
            className={cn(ROW, "relative", active ? "bg-primary text-primary-foreground" : QUIET)}
          >
            <Icon aria-hidden className="size-4 shrink-0" />
            <span className={collapsed ? "sr-only" : "flex-1"}>{label}</span>{" "}
            {href === "/admin" && <span className={collapsed ? "absolute top-0 right-0" : undefined}><Count alerts={alerts} /></span>}
          </Link>
        );
      })}
    </nav>
  );
}

function Count({ alerts }: { alerts: number }) {
  if (alerts === 0) return null;
  return (
    <span key={alerts} className="t-badge block min-w-5 rounded-full bg-destructive px-1.5 text-center text-xs leading-5 font-semibold text-white tabular-nums">
      {alerts > 99 ? "99+" : alerts} <span className="sr-only">to look at</span>
    </span>
  );
}

function Account({ name, collapsed, onChoose }: { name: string; collapsed?: boolean; onChoose?: () => void }) {
  const active = usePathname() === "/admin/account";
  return (
    <form action={logoutAdmin} className="space-y-1 border-t pt-3">
      <Link
        href="/admin/account" onClick={onChoose} title={collapsed ? `My account: ${name}` : undefined} aria-current={active ? "page" : undefined}
        className={cn(ROW, active ? "bg-primary text-primary-foreground" : QUIET)}
      >
        <UserRound aria-hidden className="size-4 shrink-0" />
        <span className={collapsed ? "sr-only" : "min-w-0 truncate"}><span className="sr-only">My account: </span>{name}</span>
      </Link>
      <button type="submit" title={collapsed ? "Sign out" : undefined} className={cn(ROW, "hover:bg-muted")}>
        <LogOut aria-hidden className="size-4 shrink-0" /> <span className={collapsed ? "sr-only" : undefined}>Sign out</span>
      </button>
    </form>
  );
}
