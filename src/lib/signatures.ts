import "server-only";
import { randomUUID } from "node:crypto";
import { removePhotos } from "@/lib/attendance";
import { signPhotos } from "@/lib/photos";
import { readPng, uploadPng } from "@/lib/png";
import { createServiceClient, SIGNATURE_BUCKET } from "@/lib/supabase/service";

/** A worker or an admin. Check first that they are the one signed in. */
type Owner = { worker_id: string } | { admin_id: string };
const keyOf = (owner: Owner) => ("worker_id" in owner ? "worker_id" : "admin_id");
const idOf = (owner: Owner) => ("worker_id" in owner ? owner.worker_id : owner.admin_id);

export type SavedSignature = { url: string | null; created_at: string };

/** The e-sign that they use now. */
export async function loadSignature(owner: Owner): Promise<SavedSignature | null> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("signatures")
    .select("file, created_at")
    .eq(keyOf(owner), idOf(owner))
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(`Could not load the e-sign: ${error.message}`);
  if (data.length === 0) return null;
  const links = await signPhotos(db, SIGNATURE_BUCKET, [data[0].file]);
  return { url: links[data[0].file] ?? null, created_at: data[0].created_at };
}

/** Saves a new drawing, which replaces the one before. Returns false if the picture is not usable. */
export async function saveSignature(owner: Owner, picture: FormDataEntryValue | null): Promise<boolean> {
  const bytes = await readPng(picture, { maxBytes: 200 * 1024, maxSide: 1600 });
  if (!bytes) return false;
  const file = `${idOf(owner)}/${randomUUID()}.png`;
  await uploadPng(file, bytes, SIGNATURE_BUCKET);
  const { data, error } = await createServiceClient().from("signatures").insert({ ...owner, file }).select("id").single();
  if (error) {
    await removePhotos([file], SIGNATURE_BUCKET);
    throw new Error(error.message);
  }
  const older = await createServiceClient().from("signatures").select("id, file").eq(keyOf(owner), idOf(owner)).neq("id", data.id);
  await removeUnused(older.data ?? []);
  return true;
}

/** Deletes drawings that sign nothing. The database refuses for one that a signed day uses, so that one stays. */
export async function removeUnused(signatures: { id: string; file: string }[]) {
  const db = createServiceClient();
  const removed = await Promise.all(
    signatures.map(async ({ id, file }) => {
      const { error } = await db.from("signatures").delete().eq("id", id);
      return error ? [] : [file];
    }),
  );
  await removePhotos(removed.flat(), SIGNATURE_BUCKET);
}
