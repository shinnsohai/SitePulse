const MAX_SIDE = 600;

/** Turns a chosen picture into a PNG that keeps its clear background, or null if this browser cannot read it. */
export async function shrinkLogo(file: File): Promise<Blob | null> {
  if (file.size > 10 * 1024 * 1024) return null;
  try {
    const image = await createImageBitmap(file, { imageOrientation: "from-image" });
    for (const side of [MAX_SIDE, 400, 250]) {
      const scale = Math.min(1, side / Math.max(image.width, image.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
      if (blob && blob.size <= 1024 * 1024) return blob;
    }
  } catch {
    // Not a picture this browser can read.
  }
  return null;
}
