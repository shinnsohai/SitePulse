import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { KiosksManager } from "@/components/admin/kiosks-manager";
import { requireAdmin } from "@/lib/admin-auth";
import { loadPackages } from "@/lib/reference-data";

export const metadata: Metadata = { title: "Kiosks" };

export default async function KiosksPage() {
  const { supabase, allCompanies } = await requireAdmin();
  if (!allCompanies) redirect("/admin");
  const [kiosks, held, phones, { packages }] = await Promise.all([
    supabase.from("kiosks").select("id, code, name, is_active, locked_until").order("name"),
    supabase.from("kiosk_packages").select("kiosk_id, package_id"),
    supabase.from("kiosk_phones").select("device_id, kiosk_id, label, signed_in_at, last_used_at").order("last_used_at", { ascending: false }),
    loadPackages(),
  ]);
  const error = kiosks.error ?? held.error ?? phones.error;
  if (error) throw new Error(`Could not load kiosks: ${error.message}`);
  const now = new Date();
  return (
    <KiosksManager
      packages={packages}
      kiosks={(kiosks.data ?? []).map((k) => ({
        id: k.id,
        code: k.code,
        name: k.name,
        isActive: k.is_active,
        isLocked: k.locked_until !== null && new Date(k.locked_until) > now,
        packages: (held.data ?? []).filter((h) => h.kiosk_id === k.id).map((h) => h.package_id),
        phones: (phones.data ?? []).filter((p) => p.kiosk_id === k.id),
      }))}
    />
  );
}
