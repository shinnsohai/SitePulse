import type { Metadata } from "next";
import { PackagesManager } from "@/components/admin/packages-manager";
import { requireAdmin } from "@/lib/admin-auth";
import { loadPackages } from "@/lib/admin-data";

export const metadata: Metadata = { title: "Packages" };

export default async function PackagesPage() {
  const { supabase } = await requireAdmin();
  const { packages, subPackages } = await loadPackages(supabase);
  return <PackagesManager packages={packages} subPackages={subPackages} />;
}
