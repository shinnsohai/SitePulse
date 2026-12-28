"use client";

import { FolderDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { startCertificateDownload } from "@/app/admin/log-actions";
import { FormDialog } from "@/components/admin/form-dialog";
import { Button } from "@/components/ui/button";
import { planZip, type ZipCertificate } from "@/lib/certificate-zip";
import { sgDate } from "@/lib/dates";
import { saveFile } from "@/lib/table-file";

const some = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** A button that saves the files of these certificates as a ZIP, with one folder for each worker. */
export function CertificateDownload({ certificates, name = "certificates", label = "Download files" }: { certificates: ZipCertificate[]; name?: string; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}><FolderDown aria-hidden /> {label}</Button>
      {open && <DownloadDialog certificates={certificates} name={name} onClose={() => setOpen(false)} />}
    </>
  );
}

function DownloadDialog({ certificates, name, onClose }: { certificates: ZipCertificate[]; name: string; onClose: () => void }) {
  const today = sgDate(new Date());
  // What was shown when it opened: the page behind refreshes by itself.
  const [workers] = useState(() => planZip(certificates, today));
  const [waiting] = useState(() => certificates.filter((c) => c.status === "Waiting").length);
  const [done, setDone] = useState<number | null>(null);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);

  const files = workers.reduce((sum, w) => sum + w.files.length, 0);
  const folders = workers.filter((w) => w.files.length > 0).length;
  const held = workers.flatMap((w) => w.certificates);
  const empty = held.filter((c) => c.files.length === 0).length;

  async function start() {
    const control = new AbortController();
    stop.current = control;
    setDone(0);
    try {
      const file = `${name}-${today}`;
      const begun = await startCertificateDownload({ file: `${file}.zip`, workers: folders, paths: workers.flatMap((w) => w.files.map((f) => f.path)) });
      if (control.signal.aborted) return;
      if (!begun.ok) {
        toast.error(begun.error);
        return setDone(null);
      }
      const { makeZips } = await import("@/lib/make-zip");
      const { missing } = await makeZips({
        workers, links: begun.data, today, signal: control.signal, onProgress: setDone,
        onZip: (zip, part) => saveFile(zip, `${file}${part === null ? "" : `-part-${part}`}.zip`),
      });
      if (missing > 0) toast.warning(`${some(missing, "file")} could not be downloaded. The list in the ZIP says which.`, { duration: 15_000 });
      else toast.success("Certificates downloaded");
      onClose();
    } catch (e) {
      if (control.signal.aborted) return;
      console.error("Certificate download failed", e);
      toast.error("Could not make the ZIP. Try again.");
      setDone(null);
    }
  }

  return (
    <FormDialog
      title="Download certificate files" submitLabel={files === 0 ? "No files to download" : "Download ZIP"}
      description="A ZIP with one folder for each worker, named by Worker ID and name, and an Excel list of all their certificates."
      pending={done !== null} pendingLabel="Downloading…" disabled={files === 0} onClose={onClose} onSubmit={start}
    >
      <ul className="list-disc space-y-1 pl-5">
        <li>{some(files, "file")} from {some(folders, "worker")}</li>
        {empty > 0 && <li>{some(empty, "certificate")} without a file. The list marks {empty === 1 ? "it" : "them"} &quot;No file&quot;.</li>}
        {waiting > 0 && <li>{some(waiting, "certificate")} waiting for a check {waiting === 1 ? "is" : "are"} left out.</li>}
      </ul>
      {done !== null && (
        <div role="status" className="space-y-1.5">
          <progress aria-label="Files downloaded" className="h-2 w-full accent-primary" max={files} value={done} />
          <p className="text-muted-foreground">{done} of {some(files, "file")}. Keep this open. Cancel stops it.</p>
        </div>
      )}
    </FormDialog>
  );
}
