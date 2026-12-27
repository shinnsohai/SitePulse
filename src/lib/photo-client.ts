import type { Phrase } from "@/lib/i18n/phrases";
import { MAX_PHOTO_MB } from "@/lib/photo-limits";

const MAX_SIDE = 1280;
/** Six of these fit in one request (see next.config.ts). */
const MAX_BYTES = 650_000;

/** Turns a chosen picture into a small JPEG, or says what is wrong with it. */
export async function shrinkPhoto(file: File, { maxSide = MAX_SIDE, maxBytes = MAX_BYTES } = {}): Promise<{ blob: Blob } | { error: Phrase }> {
  if (file.size > MAX_PHOTO_MB * 1024 * 1024) return { error: "{name} is larger than {mb} MB." };
  try {
    const image = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    for (const quality of [0.8, 0.6, 0.35]) {
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));
      if (blob && blob.size < maxBytes) return { blob };
    }
  } catch {
    // Not a picture this browser can read.
  }
  return { error: "{name} could not be read. Choose another photo." };
}
