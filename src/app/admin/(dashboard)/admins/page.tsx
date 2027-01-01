import type { Metadata } from "next";
import { AdminsManager } from "@/components/admin/admins-manager";
import { requireSuperAdmin } from "@/lib/admin-auth";
import { loadCompanies } from "@/lib/reference-data";
import { createServiceClient } from "@/lib/supabase/service";

export const metadata: Metadata = { title: "Admins" };

export default async function AdminsPage() {
  const me = await requireSuperAdmin();
  const db = createServiceClient();
  const [profiles, signatures, chosen, companies] = await Promise.all([
    db.from("profiles").select("*").order("created_at"),
    db.from("signatures").select("admin_id").not("admin_id", "is", null),
    db.from("admin_companies").select("*"),
    loadCompanies(),
  ]);
  const error = profiles.error ?? signatures.error ?? chosen.error;
  if (error || !profiles.data) throw new Error(`Could not load admins: ${error?.message}`);
  const signed = new Set(signatures.data?.map((s) => s.admin_id));
  // Emails are kept only with the sign-in accounts.
  const admins = await Promise.all(
    profiles.data.map(async (p) => {
      const { data } = await db.auth.admin.getUserById(p.id);
      return {
        id: p.id,
        name: p.full_name ?? "",
        email: data.user?.email ?? "",
        isSuper: p.role === "super_admin",
        companies: p.role === "super_admin" || p.all_companies ? ("all" as const) : (chosen.data ?? []).filter((c) => c.admin_id === p.id).map((c) => c.company_id),
        payroll: p.payroll,
        mustChangePassword: p.must_change_password,
        hasSignature: signed.has(p.id),
        lastSignIn: data.user?.last_sign_in_at ?? null,
      };
    }),
  );
  return <AdminsManager admins={admins} myId={me.id} companies={companies} />;
}
