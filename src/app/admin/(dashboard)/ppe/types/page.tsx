import type { Metadata } from "next";
import { PpeTypesManager } from "@/components/admin/ppe-types-manager";
import { requireAdmin } from "@/lib/admin-auth";
import { loadPpeTypes } from "@/lib/reference-data";

export const metadata: Metadata = { title: "PPE types" };

export default async function PpeTypesPage() {
  await requireAdmin();
  return <PpeTypesManager {...await loadPpeTypes()} />;
}
