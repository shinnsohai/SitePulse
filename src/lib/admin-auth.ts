import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { createSessionClient } from "@/lib/supabase/server";

/** Returns the signed-in admin and their client, or null. */
export const getAdmin = cache(async () => {
  const supabase = await createSessionClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  const { data: profile } = await supabase
    .from("profiles")
    .select("full_name, role, must_change_password")
    .eq("id", data.user.id)
    .maybeSingle();
  if (!profile) return null;
  return {
    supabase,
    id: data.user.id,
    email: data.user.email ?? "",
    name: profile.full_name || data.user.email || "Admin",
    isSuper: profile.role === "super_admin",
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

/** Starts everything about companies and other admins' accounts. */
export async function requireSuperAdmin() {
  const admin = await requireAdmin();
  if (!admin.isSuper) redirect("/admin");
  return admin;
}
