import { Zip, ZipPassThrough } from "fflate";
import { type ZipWorker, zipList } from "@/lib/certificate-zip";
import { excelBlob } from "@/lib/table-file";

/** A ZIP that grows past this is closed, and the next worker starts another. Phones run out of memory with more. */
export const PART_BYTES = 200 * 1024 * 1024;
const TRIES = 3;
const AT_ONCE = 6;

async function download(url: string, signal: AbortSignal): Promise<Uint8Array | null> {
  for (let n = 1; n <= TRIES; n++) {
    try {
      const response = await fetch(url, { signal });
      if (response.ok) return new Uint8Array(await response.arrayBuffer());
    } catch {
      signal.throwIfAborted();
    }
    if (n < TRIES) await new Promise((resolve) => setTimeout(resolve, n * 500));
  }
  return null;
}

function newZip() {
  const chunks: BlobPart[] = [];
  let size = 0;
  let failed: Error | null = null;
  const zip = new Zip((error, data) => {
    if (error) failed = error;
    else {
      chunks.push(data as Uint8Array<ArrayBuffer>);
      size += data.length;
    }
  });
  return {
    size: () => size,
    // Photos and PDFs are already compressed.
    add(name: string, data: Uint8Array) {
      const entry = new ZipPassThrough(name);
      zip.add(entry);
      entry.push(data, true);
    },
    finish(): Blob {
      zip.end();
      if (failed) throw failed;
      return new Blob(chunks, { type: "application/zip" });
    },
  };
}

/**
 * Fetches the files and hands over one ZIP, or several when there is a lot. A worker's
 * folder is never split. A file that cannot be fetched is left out and noted in the list.
 */
export async function makeZips(p: {
  workers: ZipWorker[];
  /** Links by path. */
  links: Record<string, string>;
  today: string;
  signal: AbortSignal;
  onProgress: (files: number) => void;
  /** `part` is null when everything fits in one. */
  onZip: (zip: Blob, part: number | null) => void;
  partBytes?: number;
}): Promise<{ missing: number }> {
  const missing = new Set<string>();
  let zip = newZip();
  let inside: ZipWorker[] = [];
  let part = 1;
  let done = 0;
  const close = async (last: boolean) => {
    zip.add("Certificate list.xlsx", new Uint8Array(await (await excelBlob(zipList(inside, missing, p.today), "Certificates")).arrayBuffer()));
    p.signal.throwIfAborted();
    p.onZip(zip.finish(), last && part === 1 ? null : part);
  };

  for (const worker of p.workers) {
    if (zip.size() >= (p.partBytes ?? PART_BYTES)) {
      await close(false);
      zip = newZip();
      inside = [];
      part++;
    }
    for (let i = 0; i < worker.files.length; i += AT_ONCE) {
      const batch = worker.files.slice(i, i + AT_ONCE);
      const loaded = await Promise.all(batch.map(({ path }) => (p.links[path] ? download(p.links[path], p.signal) : null)));
      p.signal.throwIfAborted();
      loaded.forEach((data, n) => {
        if (data) zip.add(`${worker.folder}/${batch[n].name}`, data);
        else missing.add(batch[n].path);
      });
      done += batch.length;
      p.onProgress(done);
    }
    inside.push(worker);
  }
  await close(true);
  return { missing: missing.size };
}
