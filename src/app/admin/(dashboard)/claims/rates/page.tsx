import { ClaimSheetsManager } from "@/components/admin/claim-sheets-manager";
import { requireMoney } from "@/lib/admin-auth";
import { loadClaimSetup } from "@/lib/claims-data";
import { sgDate } from "@/lib/dates";

export default async function ClaimSheetsPage() {
  const { supabase } = await requireMoney();
  return <ClaimSheetsManager setup={await loadClaimSetup(supabase)} today={sgDate(new Date())} />;
}
