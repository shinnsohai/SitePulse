import type { Metadata } from "next";
import { CompaniesManager } from "@/components/admin/companies-manager";
import { requireSuperAdmin } from "@/lib/admin-auth";
import { fetchAll } from "@/lib/fetch-all";
import { signPhotos } from "@/lib/photos";
import { loadCompanies } from "@/lib/reference-data";
import { createServiceClient, LOGO_BUCKET } from "@/lib/supabase/service";

export const metadata: Metadata = { title: "Companies" };

export default async function CompaniesPage() {
  const { supabase } = await requireSuperAdmin();
  const db = createServiceClient();
  const [companies, admins, chosen, workers] = await Promise.all([
    loadCompanies(),
    db.from("profiles").select("id, full_name, role, all_companies").order("full_name"),
    db.from("admin_companies").select("*"),
    fetchAll((afterId, limit) => {
      const query = supabase.from("workers").select("id, named_employer, payout_company").eq("is_active", true);
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
  ]);
  const error = admins.error ?? chosen.error;
  if (error || !admins.data) throw new Error(`Could not load the admins: ${error?.message}`);
  const limited = admins.data.filter((a) => a.role !== "super_admin" && !a.all_companies);
  const logos = await signPhotos(supabase, LOGO_BUCKET, companies.map((c) => c.logo));
  return (
    <CompaniesManager
      companies={companies.map((c) => ({
        ...c,
        admins: limited.filter((a) => chosen.data?.some((x) => x.admin_id === a.id && x.company_id === c.id)).map((a) => a.full_name || "Admin"),
        logoLink: logos[c.logo ?? ""] ?? null,
        employs: workers.filter((w) => w.named_employer === c.name).length,
        pays: workers.filter((w) => w.payout_company === c.name).length,
      }))}
    />
  );
}
