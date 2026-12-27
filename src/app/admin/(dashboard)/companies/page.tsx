import type { Metadata } from "next";
import { CompaniesManager } from "@/components/admin/companies-manager";
import { requireSuperAdmin } from "@/lib/admin-auth";
import { fetchAll } from "@/lib/fetch-all";
import { signPhotos } from "@/lib/photos";
import { loadCompanies } from "@/lib/reference-data";
import { LOGO_BUCKET } from "@/lib/supabase/service";

export const metadata: Metadata = { title: "Companies" };

export default async function CompaniesPage() {
  const { supabase } = await requireSuperAdmin();
  const [companies, workers] = await Promise.all([
    loadCompanies(),
    fetchAll((afterId, limit) => {
      const query = supabase.from("workers").select("id, named_employer, payout_company").eq("is_active", true);
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
  ]);
  const logos = await signPhotos(supabase, LOGO_BUCKET, companies.map((c) => c.logo));
  return (
    <CompaniesManager
      companies={companies.map((c) => ({
        ...c,
        logoLink: logos[c.logo ?? ""] ?? null,
        employs: workers.filter((w) => w.named_employer === c.name).length,
        pays: workers.filter((w) => w.payout_company === c.name).length,
      }))}
    />
  );
}
