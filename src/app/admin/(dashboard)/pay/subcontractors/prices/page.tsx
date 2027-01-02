import { SubPrices } from "@/components/admin/sub-prices";
import { requireMoney } from "@/lib/admin-auth";
import { loadSubSetup } from "@/lib/claims-data";
import { sgDate } from "@/lib/dates";

export default async function SubcontractorPricesPage() {
  const { supabase } = await requireMoney();
  return <SubPrices setup={await loadSubSetup(supabase)} today={sgDate(new Date())} />;
}
