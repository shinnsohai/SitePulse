import type { Metadata } from "next";
import { PpeTypesManager } from "@/components/admin/ppe-types-manager";
import { requireAdmin } from "@/lib/admin-auth";
import { loadPpeTypes } from "@/lib/admin-data";

export const metadata: Metadata = { title: "PPE types" };

export default async function PpeTypesPage() {
  const { supabase } = await requireAdmin();
  return <PpeTypesManager {...await loadPpeTypes(supabase)} />;
}
