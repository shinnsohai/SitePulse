"use server";

import { revalidatePath, updateTag } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { fail, id, invalid, UNKNOWN } from "@/lib/admin-action";
import { requireMoney } from "@/lib/admin-auth";
import { claimLineSchema, type ClaimLineInput } from "@/lib/claims-schema";
import { number } from "@/lib/pay-schema";
import { REFERENCE } from "@/lib/reference-data";

// The database checks who may change what, and writes it to the logs.
const refused = (error: { code?: string; message: string }) =>
  fail(error, { "42501": error.message.startsWith("Only") ? error.message : "You cannot change this.", "23505": "There is already a price for the same thing from that day. Change that one, or choose another day.", "23503": "Something chosen here was deleted. Refresh the page." });
const done = (): ActionResult => {
  revalidatePath("/admin/pay", "layout");
  revalidatePath("/admin/money", "layout");
  return { ok: true };
};

export async function setSubcontractor(companyId: string, on: boolean): Promise<ActionResult> {
  const { supabase } = await requireMoney();
  if (!id.safeParse(companyId).success) return UNKNOWN;
  const { error } = await supabase.rpc("set_subcontractor", { p_company: companyId, p_on: on });
  if (error) return refused(error);
  updateTag(REFERENCE);
  return done();
}

/** Saves prices: all of them, or nothing. `workers` holds the IDs in role_id that are a worker with their own price. */
export async function saveSubLines(lines: ClaimLineInput[], workers: string[]): Promise<ActionResult> {
  const { supabase } = await requireMoney();
  const parsed = z.object({ lines: z.array(claimLineSchema).min(1).max(5000), workers: z.array(z.uuid()).max(5000) }).safeParse({ lines, workers });
  if (!parsed.success) return invalid(parsed.error);
  const own = new Set(parsed.data.workers);
  const rows = parsed.data.lines.map((l) => (l.role_id && own.has(l.role_id) ? { ...l, role_id: null, worker_id: l.role_id } : { ...l, worker_id: null }));
  const { error } = await supabase.rpc("save_sub_lines", { p_lines: rows });
  return error ? refused(error) : done();
}

export async function deleteSubLine(lineId: string): Promise<ActionResult> {
  const { supabase } = await requireMoney();
  if (!id.safeParse(lineId).success) return UNKNOWN;
  const { error } = await supabase.rpc("delete_sub_line", { p_id: lineId });
  return error ? refused(error) : done();
}

const words = (label: string, max: number) => z.string().trim().max(max, `The ${label} is too long.`).transform((s) => s || null);
const billSchema = z.object({
  company: z.uuid(),
  month: z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/),
  number: words("bill number", 60),
  amount: number("the amount", 0, 100_000_000).nullable(),
  note: words("note", 300),
});
/** What a subcontractor asks for a month. Without an amount, the bill is taken away. */
export async function saveSubBill(input: z.input<typeof billSchema>): Promise<ActionResult> {
  const { supabase } = await requireMoney();
  const parsed = billSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { company, month, number: no, amount, note } = parsed.data;
  const { error } = await supabase.rpc("save_sub_bill", { p_company: company, p_month: `${month}-01`, p_number: no, p_amount: amount, p_note: note });
  return error ? refused(error) : done();
}
