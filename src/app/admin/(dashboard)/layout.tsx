import { LogOut } from "lucide-react";
import { logoutAdmin } from "@/app/admin/actions";
import { AdminNav } from "@/components/admin/nav";
import { Brand } from "@/components/brand";
import { PrefetchLoadingLogo } from "@/components/page-loading";
import { requireAdmin } from "@/lib/admin-auth";
import { addDays, sgDate } from "@/lib/dates";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { supabase, name } = await requireAdmin();
  const counts = await Promise.all([
    supabase.from("location_alerts").select("log_id", { count: "exact", head: true }).is("seen_at", null),
    supabase.from("device_alerts").select("id", { count: "exact", head: true }).is("seen_at", null),
    supabase.from("attendance_corrections").select("id", { count: "exact", head: true }).eq("status", "Pending"),
    supabase.from("leave_requests").select("id", { count: "exact", head: true }).eq("status", "Pending"),
    supabase.from("detail_reports").select("id", { count: "exact", head: true }).is("resolved_at", null),
    supabase.from("document_expiry").select("worker_id", { count: "exact", head: true }).lte("expires_on", addDays(sgDate(new Date()), 7)),
  ]);
  for (const { error } of counts) if (error) console.error("Could not count alerts", error);
  return (
    <>
      <PrefetchLoadingLogo />
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2.5 sm:px-6">
          <Brand />
          <div className="order-last w-full min-w-0 lg:order-none lg:w-auto lg:flex-1">
            <AdminNav alerts={counts.reduce((sum, { count }) => sum + (count ?? 0), 0)} />
          </div>
          <form action={logoutAdmin} className="ml-auto flex min-w-0 items-center gap-3">
            <span className="hidden max-w-48 truncate text-sm text-muted-foreground sm:block">{name}</span>
            <button type="submit" className="flex h-11 items-center gap-2 rounded-full px-4 text-sm font-medium hover:bg-muted">
              <LogOut aria-hidden className="size-4" /> Sign out
            </button>
          </form>
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl space-y-5 px-4 py-6 sm:px-6">{children}</main>
    </>
  );
}
