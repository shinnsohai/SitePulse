import type { Metadata } from "next";
import { RosterViews } from "@/components/admin/roster-views";
import { ShiftsManager } from "@/components/admin/shifts-manager";
import { requireAdmin } from "@/lib/admin-auth";

export const metadata: Metadata = { title: "Shifts and patterns" };

export default async function ShiftsPage() {
  const { supabase } = await requireAdmin();
  const [shifts, patterns] = await Promise.all([supabase.from("shifts").select("*").order("code"), supabase.from("roster_patterns").select("*").order("name")]);
  const error = shifts.error ?? patterns.error;
  if (error) throw new Error(`Could not load the shifts: ${error.message}`);
  return (
    <>
      <h1 className="font-heading text-3xl font-semibold">Shifts and patterns</h1>
      <RosterViews current="shifts" />
      <ShiftsManager shifts={shifts.data ?? []} patterns={patterns.data ?? []} />
    </>
  );
}
