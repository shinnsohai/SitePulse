import type { Metadata } from "next";
import { PackagesManager } from "@/components/admin/packages-manager";
import { requireAdmin } from "@/lib/admin-auth";
import { sgDate } from "@/lib/dates";
import { loadList, loadPackages } from "@/lib/reference-data";

export const metadata: Metadata = { title: "Packages" };

export default async function PackagesPage() {
  const { supabase } = await requireAdmin();
  const [{ packages, subPackages }, sites, times, subTimes, briefings] = await Promise.all([
    loadPackages(),
    loadList("sites"),
    supabase.from("package_times").select("*").order("from_date", { ascending: false }),
    supabase.from("sub_package_times").select("*").order("from_date", { ascending: false }),
    supabase.from("package_briefings").select("*"),
  ]);
  if (times.error) throw new Error(`Could not load the hours of packages: ${times.error.message}`);
  if (subTimes.error) throw new Error(`Could not load the hours of sub-packages: ${subTimes.error.message}`);
  if (briefings.error) throw new Error(`Could not load the briefings: ${briefings.error.message}`);
  return <PackagesManager briefings={briefings.data} packages={packages} subPackages={subPackages} sites={sites} times={times.data} subTimes={subTimes.data} today={sgDate(new Date())} />;
}
