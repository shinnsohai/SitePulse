"use client";

import { type ReactNode, useEffect, useId, useState } from "react";
import {
  addCertificate,
  type CertificateWithHistory,
  decideCertificate,
  deleteCertificate,
  editCertificate,
  endCertificate,
  getCertificate,
  startCertificateUpload,
} from "@/app/admin/actions";
import { CertificateExpiry, CertificateFiles } from "@/components/admin/certificate-files";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { NativeSelect } from "@/components/admin/native-select";
import { useAction } from "@/components/admin/use-action";
import { PhotoPicker, usePhotoDraft } from "@/components/photo-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { type Expiry, expiryLabel } from "@/lib/certificates";
import type { CertificateRow, ListItem } from "@/lib/database.types";
import { formatDateTime } from "@/lib/dates";
import { MAX_CERTIFICATE_FILES } from "@/lib/photo-limits";
import type { CertificateInput } from "@/lib/validation";

export type WorkerOption = { id: string; worker_code: string; full_name: string };

type ExpiryKind = CertificateInput["expiry"];
const expiryFrom = (v: Record<string, string>) => ({ expiry: v.expiry as ExpiryKind, expires_on: v.expires_on });

function ExpiryFields({ value }: { value?: Expiry }) {
  const id = useId();
  const [kind, setKind] = useState<ExpiryKind>(!value || value.expires_on ? "date" : value.no_expiry ? "none" : "unknown");
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label htmlFor={id}>Expiry</Label>
        <NativeSelect id={id} name="expiry" value={kind} onChange={(e) => setKind(e.target.value as ExpiryKind)}>
          <option value="date">Has an expiry date</option>
          <option value="none">No expiry</option>
          <option value="unknown">Not recorded</option>
        </NativeSelect>
      </div>
      {kind === "date" && <Field label="Expiry date" name="expires_on" type="date" required defaultValue={value?.expires_on ?? ""} />}
    </div>
  );
}

/**
 * Adds a certificate, renews one, or corrects one. Mount it once the links to
 * saved files are known.
 */
export function CertificateForm(p: {
  mode: "add" | "renew" | "edit";
  /** The one to renew or correct. */
  from?: CertificateRow;
  links?: Record<string, string>;
  certificates: ListItem[];
  workers: WorkerOption[];
  /** The worker ID to begin with. */
  suggested?: string;
  onClose: () => void;
}) {
  const { from, mode } = p;
  const id = useId();
  const { pending, run } = useAction();
  const draft = usePhotoDraft(
    MAX_CERTIFICATE_FILES,
    mode === "edit" && from ? from.files.map((path) => ({ path, url: p.links?.[path] ?? null })) : [],
    { pdf: true },
  );
  return (
    <FormDialog
      title={mode === "add" ? "Add certificate" : mode === "renew" ? `Renew ${from?.certificate}` : `Edit ${from?.certificate}`}
      description={mode === "renew" ? "The copy held now is kept as history." : undefined}
      submitLabel={mode === "edit" ? "Save changes" : mode === "renew" ? "Renew" : "Add"}
      pending={pending}
      disabled={draft.busy}
      onClose={p.onClose}
      onSubmit={(v) =>
        run(
          async () => {
            const worker = from?.worker_id ?? p.workers.find((w) => w.worker_code === v.worker_code.trim().toUpperCase())?.id;
            if (!worker) return { ok: false, error: "Choose a worker from the list." };
            const files = await draft.upload((kinds) => startCertificateUpload(worker, kinds));
            if (!files.ok) return files;
            const input = { permit_id: from?.permit_id ?? v.permit_id, files: files.data, ...expiryFrom(v) };
            return mode === "edit" && from ? editCertificate(from.id, input) : addCertificate(worker, input);
          },
          mode === "edit" ? "Changes saved" : mode === "renew" ? "Certificate renewed" : "Certificate added",
          p.onClose,
        )
      }
    >
      {from ? (
        <p><span className="font-medium">{from.worker_name}</span> <span className="font-mono text-muted-foreground">{from.worker_code}</span></p>
      ) : (
        <>
          <Field label="Worker" name="worker_code" list={`${id}-workers`} required placeholder="Type a name or Worker ID" defaultValue={p.suggested} />
          <datalist id={`${id}-workers`}>
            {p.workers.map((w) => <option key={w.id} value={w.worker_code}>{w.full_name}</option>)}
          </datalist>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-certificate`}>Certificate</Label>
            <NativeSelect id={`${id}-certificate`} name="permit_id" required defaultValue="">
              <option value="">Choose certificate</option>
              {p.certificates.filter((c) => c.is_active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </NativeSelect>
            <p className="text-xs text-muted-foreground">If the worker already holds this one, the new copy replaces it.</p>
          </div>
        </>
      )}
      <ExpiryFields value={mode === "edit" ? from : undefined} />
      <PhotoPicker label="Files" hint="Photos or PDF. The worker can see them." draft={draft} />
    </FormDialog>
  );
}

/** One certificate with its files and older copies. One that waits is accepted or rejected here. */
export function CertificateDialog(p: {
  certificate: CertificateRow;
  today: string;
  onClose: () => void;
  /** Opens the form. Left out where only checking is offered. */
  onForm?: (mode: "renew" | "edit", links: Record<string, string>) => void;
}) {
  const { certificate: c, today } = p;
  const [loaded, setLoaded] = useState<CertificateWithHistory | null | "failed">(null);
  const [again, setAgain] = useState(0);
  const { pending, run } = useAction();
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState<{ title: string; text: string; button: string; yes: () => void } | null>(null);
  useEffect(() => {
    let current = true;
    getCertificate(c.id)
      .catch(() => null)
      .then((found) => current && setLoaded(found ?? "failed"));
    return () => {
      current = false;
    };
  }, [c.id, again]);
  const links = loaded && loaded !== "failed" ? loaded.links : loaded === "failed" ? {} : null;
  const history = loaded && loaded !== "failed" ? loaded.history : [];

  return (
    <Dialog open onOpenChange={(open) => !open && p.onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="text-xl font-semibold">{c.certificate}</DialogTitle>
          <DialogDescription>
            {c.worker_name} ({c.worker_code}). {c.sent_by_worker ? "Sent by the worker" : c.added_by_name ? `Added by ${c.added_by_name}` : "Recorded"} on{" "}
            {formatDateTime(c.created_at)}.
            {c.status === "Accepted" && c.decided_by_name && ` Accepted by ${c.decided_by_name}.`}
          </DialogDescription>
        </DialogHeader>
        {loaded === "failed" && <p role="alert">Could not load the files. Close this and try again.</p>}
        <CertificateFiles name={c.certificate} files={c.files} links={links} />

        {c.status === "Waiting" ? (
          <form
            className="grid gap-4 border-t pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              const v = Object.fromEntries([...new FormData(e.currentTarget)].map(([key, value]) => [key, String(value)]));
              run(() => decideCertificate(c.id, { accept: true, ...expiryFrom(v) }), "Accepted", p.onClose);
            }}
          >
            <p>Check that the date below matches the certificate. Accepting it replaces the copy held now.</p>
            <ExpiryFields value={c} />
            <Field label="Reason, if you reject it" maxLength={300} hint="The worker sees it." value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button" variant="destructive" disabled={pending || !note.trim()}
                onClick={() => run(() => decideCertificate(c.id, { accept: false, note }), "Rejected. The worker can see your reason", p.onClose)}
              >
                Reject
              </Button>
              <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Accept"}</Button>
            </div>
          </form>
        ) : (
          <>
            <p>Expiry: <CertificateExpiry certificate={c} today={today} /></p>
            <div className="flex flex-wrap gap-2 border-t pt-4">
              <Button disabled={!links} onClick={() => p.onForm?.("renew", links ?? {})}>Renew</Button>
              <Button variant="outline" disabled={!links} onClick={() => p.onForm?.("edit", links ?? {})}>Edit</Button>
              <Button
                variant="destructive" disabled={pending}
                onClick={() =>
                  setAsking({
                    title: `Remove ${c.certificate}?`,
                    text: `${c.worker_name} will no longer hold it. This copy and its files are kept as history.`,
                    button: "Remove",
                    yes: () => run(() => endCertificate(c.id), "Certificate removed", p.onClose),
                  })
                }
              >
                Remove
              </Button>
            </div>
          </>
        )}

        {history.length > 0 && (
          <section className="space-y-2 border-t pt-4">
            <h3 className="font-semibold">Older copies: {history.length}</h3>
            <ul className="divide-y">
              {history.map((h) => (
                <li key={h.id} className="space-y-2 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Line>Expiry: {expiryLabel(h)}. Ended {h.ended_at && formatDateTime(h.ended_at)}</Line>
                    <Button
                      variant="outline" size="sm" disabled={pending}
                      onClick={() =>
                        setAsking({
                          title: "Delete this older copy?",
                          text: "Its files are deleted too. This cannot be undone.",
                          button: "Delete",
                          yes: () => run(() => deleteCertificate(h.id), "Older copy deleted", () => {
                            setAsking(null);
                            setAgain(again + 1);
                          }),
                        })
                      }
                    >
                      Delete
                    </Button>
                  </div>
                  <CertificateFiles name={`Older ${h.certificate}`} files={h.files} links={links} />
                </li>
              ))}
            </ul>
          </section>
        )}
        {asking && (
          <FormDialog
            title={asking.title} description={asking.text} submitLabel={asking.button} destructive
            pending={pending} onClose={() => setAsking(null)} onSubmit={asking.yes}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

const Line = ({ children }: { children: ReactNode }) => <p className="text-muted-foreground">{children}</p>;
