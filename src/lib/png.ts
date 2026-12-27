import "server-only";
import { createServiceClient } from "@/lib/supabase/service";

const START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const END = Buffer.from("IEND");

/** The bytes of an uploaded PNG, or null if it is not one, or is too big. */
export async function readPng(entry: FormDataEntryValue | null, { maxBytes, maxSide }: { maxBytes: number; maxSide: number }): Promise<Uint8Array | null> {
  if (!(entry instanceof File) || entry.size < 57 || entry.size > maxBytes) return null;
  const bytes = Buffer.from(await entry.arrayBuffer());
  if (!bytes.subarray(0, 8).equals(START) || bytes.toString("latin1", 12, 16) !== "IHDR" || !bytes.subarray(-8, -4).equals(END)) return null;
  const sides = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  return sides.every((side) => side > 0 && side <= maxSide) ? bytes : null;
}

export async function uploadPng(path: string, bytes: Uint8Array, bucket: string) {
  const { error } = await createServiceClient().storage.from(bucket).upload(path, bytes, { contentType: "image/png" });
  if (error) throw new Error(`Upload failed: ${error.message}`);
}
