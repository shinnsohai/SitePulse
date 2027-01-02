import { PayRulesManager } from "@/components/admin/pay-rules-manager";
import { requirePayroll } from "@/lib/admin-auth";
import { sgDate } from "@/lib/dates";
import { loadPayRules } from "@/lib/pay-data";

export default async function PayRulesPage() {
  const { supabase } = await requirePayroll();
  const { sets, items, groups, amounts } = await loadPayRules(supabase);
  return <PayRulesManager sets={sets} items={items} groups={groups} amounts={amounts} today={sgDate(new Date())} />;
}
