import { ClaimRatesManager } from "@/components/admin/claim-rates-manager";
import { requirePayroll } from "@/lib/admin-auth";
import { loadClaimSetup } from "@/lib/claims-data";
import { sgDate } from "@/lib/dates";

export default async function ClaimRatesPage() {
  const { supabase } = await requirePayroll();
  return <ClaimRatesManager setup={await loadClaimSetup(supabase)} today={sgDate(new Date())} />;
}
