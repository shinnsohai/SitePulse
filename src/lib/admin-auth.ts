import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { createSessionClient } from "@/lib/supabase/server";

/** Returns the signed-in admin and their client, or null. */
export const getAdmin = cache(async () => {
  const supabase = await createSessionClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  const [{ data: profile }, mine] = await Promise.all([
    supabase.from("profiles").select("full_name, role, must_change_password, all_companies, payroll").eq("id", data.user.id).maybeSingle(),
    supabase.rpc("my_companies"),
  ]);
  if (!profile) return null;
  if (mine.error) throw new Error(`Could not load your companies: ${mine.error.message}`);
  const isSuper = profile.role === "super_admin";
  return {
    supabase,
    id: data.user.id,
    email: data.user.email ?? "",
    name: profile.full_name || data.user.email || "Admin",
    isSuper,
    /** The database hides everyone else's workers. These two are for what the screens offer. */
    allCompanies: isSuper || profile.all_companies,
    /** They see and set pay. */
    payroll: isSuper || profile.payroll,
    /** The names of the companies chosen for them. Says nothing about someone who sees all. */
    companies: mine.data,
    mustChangePassword: profile.must_change_password,
  };
});

/** Every admin page, action and route handler starts with this. */
export async function requireAdmin({ evenWithGivenPassword = false } = {}) {
  const admin = await getAdmin();
  if (!admin) redirect("/admin/login");
  // Someone else knows a password that a Super Admin set, so it is good for nothing but choosing a new one.
  if (admin.mustChangePassword && !evenWithGivenPassword) redirect("/admin/password");
  return admin;
}

/** Starts everything about pay. */
export async function requirePayroll() {
  const admin = await requireAdmin();
  if (!admin.payroll) redirect("/admin");
  return admin;
}

/** Starts what clients and subcontractors pay and get. That takes an admin who sees every worker. */
export async function requireMoney() {
  const admin = await requirePayroll();
  if (!admin.allCompanies) redirect("/admin/pay/workers");
  return admin;
}

/** Starts everything about companies and other admins' accounts. */
export async function requireSuperAdmin() {
  const admin = await requireAdmin();
  if (!admin.isSuper) redirect("/admin");
  return admin;
}
