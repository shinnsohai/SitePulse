"use server";

import { hash } from "bcryptjs";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { getAdmin, requireAdmin } from "@/lib/admin-auth";
import { removePhoto } from "@/lib/attendance";
import { createSessionClient } from "@/lib/supabase/server";
import { packageSchema, pinSchema, subPackageSchema, tradeSchema, workerSchema, type WorkerInput } from "@/lib/validation";

type DbError = { code?: string; message: string };

function fail(error: DbError, messages: Record<string, string> = {}): { ok: false; error: string } {
  const known = error.code && messages[error.code];
  if (!known) console.error("Admin action failed", error);
  return { ok: false, error: known || "Could not save. Try again." };
}
const invalid = (error: z.ZodError) => ({ ok: false as const, error: error.issues[0].message });
const id = z.uuid();
const NO_TRADE = "This trade is not in the list any more. Refresh the page.";
const UNKNOWN = { ok: false as const, error: "This item no longer exists. Refresh the page." };

// ------------------------------------------------------------------ session

export async function loginAdmin(_: string | null, form: FormData): Promise<string | null> {
  const supabase = await createSessionClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: String(form.get("email") ?? ""),
    password: String(form.get("password") ?? ""),
  });
  if (error) {
    return error.code === "invalid_credentials"
      ? "Wrong email or password."
      : `Could not sign in: ${error.message}`;
  }
  if (!(await getAdmin())) {
    await supabase.auth.signOut({ scope: "local" });
    return "This account does not have admin access.";
  }
  redirect("/admin");
}

export async function logoutAdmin() {
  const supabase = await createSessionClient();
  await supabase.auth.signOut({ scope: "local" });
  redirect("/admin/login");
}

// ------------------------------------------------------------------ workers

export async function createWorker(input: WorkerInput): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = workerSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { pin, ...worker } = parsed.data;
  const { error } = await supabase.from("workers").insert({ ...worker, pass_hash: await hash(pin, 10) });
  if (error) return fail(error, {
      "23505": `Worker ID ${worker.worker_code} already exists.`,
      "23503": NO_TRADE,
    });
  revalidatePath("/admin/workers");
  return { ok: true };
}

export async function updateWorker(
  workerId: string,
  input: { full_name: string; trade: string; pin: string },
): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = workerSchema
    .pick({ full_name: true, trade: true })
    .extend({ id, pin: z.union([z.literal(""), pinSchema]) })
    .safeParse({ ...input, id: workerId });
  if (!parsed.success) return invalid(parsed.error);
  const { pin, full_name, trade } = parsed.data;
  const { error } = await supabase
    .from("workers")
    .update({
      full_name,
      trade,
      // A new PIN also clears a lock from too many wrong tries.
      ...(pin && { pass_hash: await hash(pin, 10), failed_attempts: 0, locked_until: null }),
    })
    .eq("id", workerId);
  if (error) return fail(error, { "23503": NO_TRADE });
  revalidatePath("/admin/workers");
  return { ok: true };
}

export async function setWorkerActive(workerId: string, isActive: boolean): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(workerId).success) return { ok: false, error: "Unknown worker." };
  const { error } = await supabase.from("workers").update({ is_active: isActive }).eq("id", workerId);
  if (error) return fail(error);
  revalidatePath("/admin/workers");
  return { ok: true };
}

export async function resetFace(workerId: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(workerId).success) return { ok: false, error: "Unknown worker." };
  const { data: worker } = await supabase
    .from("workers")
    .select("face_reference_url")
    .eq("id", workerId)
    .maybeSingle();
  const { error } = await supabase
    .from("workers")
    .update({ face_descriptor: null, face_reference_url: null, enrolled_at: null })
    .eq("id", workerId);
  if (error) return fail(error);
  // A photo that a record was checked against is evidence, so it stays.
  const photo = worker?.face_reference_url;
  if (photo) {
    const used = await supabase
      .from("attendance_logs")
      .select("id", { count: "exact", head: true })
      .or(`clock_in_reference_url.eq.${photo},clock_out_reference_url.eq.${photo}`);
    if (!used.error && used.count === 0) await removePhoto(photo);
  }
  revalidatePath("/admin/workers");
  return { ok: true };
}

/** Takes up to 50 rows at a time; the browser sends larger files in batches. */
export async function importWorkers(
  rows: WorkerInput[],
): Promise<ActionResult<{ added: number; skipped: string[] }>> {
  const { supabase } = await requireAdmin();
  const parsed = z.array(workerSchema).min(1).max(50).safeParse(rows);
  if (!parsed.success) return invalid(parsed.error);
  const records = await Promise.all(
    parsed.data.map(async ({ pin, ...worker }) => ({ ...worker, pass_hash: await hash(pin, 10) })),
  );
  const { data, error } = await supabase
    .from("workers")
    .upsert(records, { onConflict: "worker_code", ignoreDuplicates: true })
    .select("worker_code");
  if (error) return fail(error, { "23503": NO_TRADE });
  const added = new Set(data.map((w) => w.worker_code));
  revalidatePath("/admin/workers");
  return {
    ok: true,
    data: {
      added: added.size,
      skipped: records.map((r) => r.worker_code).filter((code) => !added.has(code)),
    },
  };
}

// ----------------------------------------------------------------- packages

export async function savePackage(
  packageId: string | null,
  input: z.input<typeof packageSchema>,
): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (packageId !== null && !id.safeParse(packageId).success) return UNKNOWN;
  const parsed = packageSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { error } = packageId
    ? await supabase.from("packages").update(parsed.data).eq("id", packageId)
    : await supabase.from("packages").insert(parsed.data);
  if (error) return fail(error, { "23505": `Package code ${parsed.data.code} already exists.` });
  revalidatePath("/admin/packages");
  return { ok: true };
}

export async function saveSubPackage(
  subPackageId: string | null,
  packageId: string,
  input: z.input<typeof subPackageSchema>,
): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (![packageId, subPackageId ?? packageId].every((v) => id.safeParse(v).success)) return UNKNOWN;
  const parsed = subPackageSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { error } = subPackageId
    ? await supabase.from("sub_packages").update(parsed.data).eq("id", subPackageId)
    : await supabase.from("sub_packages").insert({ ...parsed.data, package_id: packageId });
  if (error) return fail(error, { "23505": `Code ${parsed.data.code} already exists in this package.` });
  revalidatePath("/admin/packages");
  return { ok: true };
}

// ------------------------------------------------------------------- trades

export async function saveTrade(tradeId: string | null, name: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (tradeId !== null && !id.safeParse(tradeId).success) return UNKNOWN;
  const parsed = tradeSchema.safeParse(name);
  if (!parsed.success) return invalid(parsed.error);
  const { error } = tradeId
    ? await supabase.from("trades").update({ name: parsed.data }).eq("id", tradeId)
    : await supabase.from("trades").insert({ name: parsed.data });
  if (error) return fail(error, { "23505": `${parsed.data} is already in the trade list.` });
  revalidatePath("/admin", "layout");
  return { ok: true };
}

// ------------------------------------------- packages, sub-packages and trades

const itemTable = z.enum(["packages", "sub_packages", "trades"]);

export async function setItemActive(
  table: z.infer<typeof itemTable>,
  rowId: string,
  isActive: boolean,
): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(rowId).success) return UNKNOWN;
  const { error } = await supabase
    .from(itemTable.parse(table))
    .update({ is_active: isActive })
    .eq("id", rowId);
  if (error) return fail(error);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

export async function deleteItem(
  table: z.infer<typeof itemTable>,
  rowId: string,
): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(rowId).success) return UNKNOWN;
  const { error } = await supabase.from(itemTable.parse(table)).delete().eq("id", rowId);
  const inUse = "This is in use, so it cannot be deleted. Switch it off instead.";
  if (error) return fail(error, { "23503": inUse, "23001": inUse });
  revalidatePath("/admin", "layout");
  return { ok: true };
}
