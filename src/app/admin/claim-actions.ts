"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { fail, id, invalid, UNKNOWN } from "@/lib/admin-action";
import { requirePayroll } from "@/lib/admin-auth";
import { type ClaimsInput, claimsSchema } from "@/lib/claims-schema";

// The database checks who may change what, and writes it to the logs.
type DbError = { code?: string; message: string };
const refused = (error: DbError) =>
  fail(error, { "42501": error.message.startsWith("Only") ? error.message : "You cannot change this.", "23505": "This name is already used. Choose another.", "23503": "Something chosen here was deleted. Refresh the page." });
const done = (): ActionResult => {
  revalidatePath("/admin/claims", "layout");
  return { ok: true };
};

/** Saves clients, the client of packages, and claim rates: all of it, or nothing. */
export async function saveClaims(input: Partial<ClaimsInput>): Promise<ActionResult> {
  const { supabase } = await requirePayroll();
  const parsed = claimsSchema.safeParse({ clients: [], packages: [], rates: [], ...input });
  if (!parsed.success) return invalid(parsed.error);
  const { clients, packages, rates } = parsed.data;
  const { error } = await supabase.rpc("save_claims", { p_clients: clients, p_packages: packages, p_rates: rates });
  return error ? refused(error) : done();
}

export async function deleteClaimRate(rateId: string): Promise<ActionResult> {
  const { supabase } = await requirePayroll();
  if (!id.safeParse(rateId).success) return UNKNOWN;
  const { error } = await supabase.rpc("delete_claim_rate", { p_id: rateId });
  return error ? refused(error) : done();
}

export async function deleteClient(clientId: string): Promise<ActionResult> {
  const { supabase } = await requirePayroll();
  if (!id.safeParse(clientId).success) return UNKNOWN;
  const { error } = await supabase.rpc("delete_client", { p_id: clientId });
  return error ? refused(error) : done();
}

/** Changes the role that is claimed for records of one day. */
export async function setClaimRole(logs: string[], roleId: string): Promise<ActionResult> {
  const { supabase } = await requirePayroll();
  const parsed = z.object({ logs: z.array(z.uuid()).min(1).max(50), role: z.uuid("Choose the role.") }).safeParse({ logs, role: roleId });
  if (!parsed.success) return invalid(parsed.error);
  const { error } = await supabase.rpc("set_claim_role", { p_logs: parsed.data.logs, p_role: parsed.data.role });
  return error ? refused(error) : done();
}
