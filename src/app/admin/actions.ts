"use server";

import { randomUUID } from "node:crypto";
import { hash } from "bcryptjs";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { getAdmin, requireAdmin } from "@/lib/admin-auth";
import type { ListTable } from "@/lib/admin-data";
import { readPhoto, removePhoto, uploadPhoto } from "@/lib/attendance";
import { signPpePhotos } from "@/lib/ppe-photos";
import { PPE_BUCKET } from "@/lib/supabase/service";
import { createSessionClient } from "@/lib/supabase/server";
import {
  type ImportRow,
  importRowSchema,
  listNameSchema,
  packageSchema,
  ppeIssueSchema, pinSchema, subPackageSchema, workerSchema, type WorkerInput } from "@/lib/validation";

type DbError = { code?: string; message: string };

function fail(error: DbError, messages: Record<string, string> = {}): { ok: false; error: string } {
  const known = error.code && messages[error.code];
  if (!known) console.error("Admin action failed", error);
  return { ok: false, error: known || "Could not save. Try again." };
}
const invalid = (error: z.ZodError) => ({ ok: false as const, error: error.issues[0].message });
const id = z.uuid();
const NOT_LISTED = "A trade, site or PPE item is not in its list any more. Refresh the page.";
const FIN_TAKEN = "Another worker already has this FIN.";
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
      "23505": error.message.includes("workers_fin_key") ? FIN_TAKEN : `Worker ID ${worker.worker_code} already exists.`,
      "23503": NOT_LISTED,
    });
  revalidatePath("/admin/workers");
  return { ok: true };
}

export async function updateWorker(
  workerId: string,
  input: Omit<WorkerInput, "worker_code">,
): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(workerId).success) return UNKNOWN;
  const parsed = workerSchema
    .omit({ worker_code: true })
    .extend({ pin: z.union([z.literal(""), pinSchema]) })
    .safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { pin, ...details } = parsed.data;
  const { error } = await supabase
    .from("workers")
    .update({
      ...details,
      // A new PIN also clears a lock from too many wrong tries.
      ...(pin && { pass_hash: await hash(pin, 10), failed_attempts: 0, locked_until: null }),
    })
    .eq("id", workerId);
  if (error) return fail(error, { "23505": FIN_TAKEN, "23503": NOT_LISTED });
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
  rows: ImportRow[],
): Promise<ActionResult<{ added: number; skipped: string[] }>> {
  const { supabase } = await requireAdmin();
  const parsed = z.array(importRowSchema).min(1).max(50).safeParse(rows);
  if (!parsed.success) return invalid(parsed.error);
  const items = await supabase.from("ppe_items").select("id, name");
  if (items.error) return fail(items.error);
  const itemIds = new Map(items.data.map((i) => [i.name, i.id]));
  if (parsed.data.some((w) => w.ppe_issued.some((name) => !itemIds.has(name)))) return { ok: false, error: NOT_LISTED };

  const records = await Promise.all(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- PPE goes into its own table below
    parsed.data.map(async ({ pin, ppe_issued, ...worker }) => ({ ...worker, pass_hash: await hash(pin, 10) })),
  );
  const { data, error } = await supabase
    .from("workers")
    .upsert(records, { onConflict: "worker_code", ignoreDuplicates: true })
    .select("id, worker_code");
  if (error) return fail(error, {
      "23505": "A FIN in the file already belongs to a worker with a different Worker ID.",
      "23503": NOT_LISTED,
    });
  const added = new Map(data.map((w) => [w.worker_code, w.id]));
  const issues = parsed.data.flatMap((w) => {
    const worker_id = added.get(w.worker_code);
    return worker_id ? w.ppe_issued.map((name) => ({ worker_id, ppe_item_id: itemIds.get(name) ?? "" })) : [];
  });
  if (issues.length > 0) {
    const saved = await supabase.from("ppe_issues").insert(issues);
    if (saved.error) {
      console.error("Import could not save PPE", saved.error);
      return { ok: false, error: `${added.size} workers were added, but not their PPE. Issue it on the PPE page.` };
    }
  }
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

// ------------------------------------------------- trades, sites and PPE lists

const listTable = z.enum(["trades", "sites", "ppe_items"]);

export async function saveListItem(table: ListTable, itemId: string | null, name: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (itemId !== null && !id.safeParse(itemId).success) return UNKNOWN;
  const parsed = listNameSchema.safeParse(name);
  if (!parsed.success) return invalid(parsed.error);
  const list = supabase.from(listTable.parse(table));
  const { error } = itemId
    ? await list.update({ name: parsed.data }).eq("id", itemId)
    : await list.insert({ name: parsed.data });
  if (error) return fail(error, { "23505": `${parsed.data} is already in the list.` });
  revalidatePath("/admin", "layout");
  return { ok: true };
}

// ------------------------------------------- packages, sub-packages and lists

const itemTable = z.enum(["packages", "sub_packages", "ppe_sub_items", ...listTable.options]);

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

// ---------------------------------------------------------------------- PPE

export async function savePpeSubItem(subItemId: string | null, itemId: string, name: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (![itemId, subItemId ?? itemId].every((v) => id.safeParse(v).success)) return UNKNOWN;
  const parsed = listNameSchema.safeParse(name);
  if (!parsed.success) return invalid(parsed.error);
  const { error } = subItemId
    ? await supabase.from("ppe_sub_items").update({ name: parsed.data }).eq("id", subItemId)
    : await supabase.from("ppe_sub_items").insert({ name: parsed.data, ppe_item_id: itemId });
  if (error) return fail(error, { "23505": `${parsed.data} is already a sub-category here.` });
  revalidatePath("/admin/ppe");
  return { ok: true };
}

/** Issues PPE, or corrects a record. `replacesId` is the item handed back in exchange. */
export async function savePpeIssue(
  issueId: string | null,
  form: FormData,
  replacesId: string | null = null,
): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (![issueId, replacesId].every((v) => v === null || id.safeParse(v).success)) return UNKNOWN;
  const parsed = ppeIssueSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return invalid(parsed.error);
  const { worker_code, ...issue } = parsed.data;
  const worker = await supabase.from("workers").select("id").eq("worker_code", worker_code).maybeSingle();
  if (worker.error) return fail(worker.error);
  if (!worker.data) return { ok: false, error: `There is no worker with the ID ${worker_code}.` };
  const record = { ...issue, worker_id: worker.data.id };

  const old = issueId
    ? await supabase.from("ppe_issues").select("photo_url").eq("id", issueId).maybeSingle()
    : null;
  if (old && (old.error || !old.data)) return UNKNOWN;

  let photo_url: string | undefined;
  if (form.has("photo")) {
    const photo = await readPhoto(form.get("photo"));
    if (!photo) return { ok: false, error: "The photo could not be read. Choose another one." };
    photo_url = `${worker.data.id}/${randomUUID()}.jpg`;
    try {
      await uploadPhoto(photo_url, photo, PPE_BUCKET);
    } catch (e) {
      console.error("savePpeIssue upload failed", e);
      return { ok: false, error: "The photo could not be saved. Try again." };
    }
  }
  const values = { ...record, ...(photo_url && { photo_url }) };
  const { error } = issueId
    ? await supabase.from("ppe_issues").update(values).eq("id", issueId)
    : await supabase.from("ppe_issues").insert(values);
  if (error) {
    if (photo_url) await removePhoto(photo_url, PPE_BUCKET);
    return fail(error, { "23503": "This PPE type is not in the list any more. Refresh the page." });
  }
  if (photo_url && old?.data?.photo_url) await removePhoto(old.data.photo_url, PPE_BUCKET);
  revalidatePath("/admin", "layout");
  if (replacesId) {
    const returned = await setPpeStatus(replacesId, "Returned");
    if (!returned.ok) return { ok: false, error: "The new item was issued, but the old one is still open. Mark it returned." };
  }
  return { ok: true };
}

/** "In use" closes a damage report without replacing the item. */
export async function setPpeStatus(issueId: string, status: "In use" | "Returned"): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(issueId).success) return UNKNOWN;
  const { error } = await supabase
    .from("ppe_issues")
    .update({
      status: z.enum(["In use", "Returned"]).parse(status),
      returned_at: status === "Returned" ? new Date().toISOString() : null,
    })
    .eq("id", issueId);
  if (error) return fail(error);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

/** For a record made by mistake. An item that was handed back is marked returned instead. */
export async function deletePpeIssue(issueId: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(issueId).success) return UNKNOWN;
  const { data } = await supabase.from("ppe_issues").select("photo_url, damage_photo_url").eq("id", issueId).maybeSingle();
  const { error } = await supabase.from("ppe_issues").delete().eq("id", issueId);
  if (error) return fail(error);
  for (const path of [data?.photo_url, data?.damage_photo_url]) if (path) await removePhoto(path, PPE_BUCKET);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

/** Links that last a few minutes, made only when an admin opens the record. */
export async function getPpePhotos(issueId: string): Promise<{ proof: string | null; damage: string | null }> {
  const { supabase } = await requireAdmin();
  const { data } = await supabase
    .from("ppe_issues")
    .select("photo_url, damage_photo_url")
    .eq("id", id.parse(issueId))
    .maybeSingle();
  const links = await signPpePhotos(supabase, [data?.photo_url, data?.damage_photo_url]);
  return { proof: links[data?.photo_url ?? ""] ?? null, damage: links[data?.damage_photo_url ?? ""] ?? null };
}
