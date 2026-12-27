import { cookies } from "next/headers";
import { AdminNav } from "@/components/admin/nav";
import { PrefetchLoadingLogo } from "@/components/page-loading";
import { requireAdmin } from "@/lib/admin-auth";
import { addDays, sgDate } from "@/lib/dates";
import { SIDE_BAR_COOKIE } from "@/lib/side-bar";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { supabase, name, isSuper } = await requireAdmin();
  const counts = await Promise.all([
    supabase.from("location_alerts").select("log_id", { count: "exact", head: true }).is("seen_at", null),
    supabase.from("device_alerts").select("id", { count: "exact", head: true }).is("seen_at", null),
    supabase.from("attendance_corrections").select("id", { count: "exact", head: true }).eq("status", "Pending"),
    supabase.from("early_closings_to_review").select("id", { count: "exact", head: true }),
    supabase.from("late_clock_ins").select("id", { count: "exact", head: true }),
    supabase.from("leave_requests").select("id", { count: "exact", head: true }).eq("status", "Pending"),
    supabase.from("detail_reports").select("id", { count: "exact", head: true }).is("resolved_at", null),
    supabase.from("certificates").select("id", { count: "exact", head: true }).eq("status", "Waiting"),
    supabase.from("face_changes").select("id", { count: "exact", head: true }).eq("status", "Waiting"),
    supabase.from("document_expiry").select("worker_id", { count: "exact", head: true }).lte("expires_on", addDays(sgDate(new Date()), 7)),
  ]);
  for (const { error } of counts) if (error) console.error("Could not count alerts", error);
  return (
    <>
      <PrefetchLoadingLogo />
      <div className="lg:flex lg:flex-1">
        <AdminNav
          alerts={counts.reduce((sum, { count }) => sum + (count ?? 0), 0)}
          name={name}
          isSuper={isSuper}
          collapsed={(await cookies()).get(SIDE_BAR_COOKIE)?.value === "collapsed"}
        />
        <main className="mx-auto w-full max-w-[110rem] min-w-0 flex-1 space-y-5 px-4 py-6 sm:px-6">{children}</main>
      </div>
    </>
  );
}
