const MAX_SIDE = 1280;

/** Phone photos are several megabytes; the server takes a JPEG under 900 KB. */
async function shrinkPhoto(file: File): Promise<Blob> {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  for (const quality of [0.8, 0.5]) {
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));
    if (blob && blob.size < 900_000) return blob;
  }
  throw new Error("The photo is too large");
}

/** Shrinks the form's "photo", if one was chosen. Returns false if it is not a readable picture. */
export async function preparePhoto(form: FormData): Promise<boolean> {
  const photo = form.get("photo");
  if (!(photo instanceof File) || photo.size === 0) {
    form.delete("photo");
    return true;
  }
  try {
    form.set("photo", await shrinkPhoto(photo), "photo.jpg");
    return true;
  } catch {
    return false;
  }
}
