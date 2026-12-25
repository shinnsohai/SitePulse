import type { Metadata } from "next";
import { PackagesManager } from "@/components/admin/packages-manager";
import { requireAdmin } from "@/lib/admin-auth";
import { loadList, loadPackages } from "@/lib/reference-data";

export const metadata: Metadata = { title: "Packages" };

export default async function PackagesPage() {
  await requireAdmin();
  const [{ packages, subPackages }, sites] = await Promise.all([loadPackages(), loadList("sites")]);
  return <PackagesManager packages={packages} subPackages={subPackages} sites={sites} />;
}
