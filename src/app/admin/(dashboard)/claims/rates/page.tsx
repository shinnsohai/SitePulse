import { ClaimSheetsManager } from "@/components/admin/claim-sheets-manager";
import { requirePayroll } from "@/lib/admin-auth";
import { loadClaimSetup } from "@/lib/claims-data";
import { sgDate } from "@/lib/dates";

export default async function ClaimSheetsPage() {
  const { supabase } = await requirePayroll();
  return <ClaimSheetsManager setup={await loadClaimSetup(supabase)} today={sgDate(new Date())} />;
}
