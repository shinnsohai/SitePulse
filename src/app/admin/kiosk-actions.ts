"use server";

import { hash } from "bcryptjs";
import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/lib/action-result";
import { fail, id, invalid, UNKNOWN } from "@/lib/admin-action";
import { requireAdmin } from "@/lib/admin-auth";
import { adminPasswordSchema, kioskSchema } from "@/lib/validation";

// The database refuses every one of these to an admin who does not look after all companies.
type DbResult = PromiseLike<{ error: { code?: string; message: string } | null }>;
async function change(result: DbResult, messages?: Record<string, string>): Promise<ActionResult> {
  const { error } = await result;
  if (error) return fail(error, messages);
  revalidatePath("/admin/kiosks");
  return { ok: true };
}

type KioskInput = { code: string; name: string; packages: string[] };
const messages = (code: string) => ({ "23505": `${code} is already in use. Choose another Kiosk ID.`, "23503": "A package chosen here was deleted. Refresh the page." });

export async function addKiosk(input: KioskInput & { password: string }): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = kioskSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const password = adminPasswordSchema.safeParse(input.password);
  if (!password.success) return invalid(password.error);
  const { code, name, packages } = parsed.data;
  return change(supabase.rpc("save_kiosk", { p_id: null, p_code: code, p_name: name, p_packages: packages, p_pass_hash: await hash(password.data, 10) }), messages(code));
}

export async function updateKiosk(kioskId: string, input: KioskInput): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(kioskId).success) return UNKNOWN;
  const parsed = kioskSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { code, name, packages } = parsed.data;
  return change(supabase.rpc("save_kiosk", { p_id: kioskId, p_code: code, p_name: name, p_packages: packages }), messages(code));
}

/** Also signs out every phone of the kiosk. */
export async function setKioskPassword(kioskId: string, password: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(kioskId).success) return UNKNOWN;
  const parsed = adminPasswordSchema.safeParse(password);
  if (!parsed.success) return invalid(parsed.error);
  return change(supabase.rpc("set_kiosk_password", { p_id: kioskId, p_pass_hash: await hash(parsed.data, 10) }));
}

export async function setKioskActive(kioskId: string, isActive: boolean): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(kioskId).success) return UNKNOWN;
  return change(supabase.rpc("set_kiosk_active", { p_id: kioskId, p_active: isActive }));
}

export async function deleteKiosk(kioskId: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(kioskId).success) return UNKNOWN;
  return change(supabase.rpc("delete_kiosk", { p_id: kioskId }));
}

export async function signOutKioskPhone(deviceId: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(deviceId).success) return UNKNOWN;
  return change(supabase.rpc("sign_out_kiosk_phone", { p_device: deviceId }));
}
