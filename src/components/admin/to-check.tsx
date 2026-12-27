"use client";

import { BadgeCheck, ScanFace } from "lucide-react";
import { useState } from "react";
import { decideFaceChange } from "@/app/admin/actions";
import { BAD, GOOD } from "@/components/admin/badge-tones";
import { CertificateDialog } from "@/components/admin/certificate-dialogs";
import { Field } from "@/components/admin/form-dialog";
import { useAction } from "@/components/admin/use-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { WaitingFace } from "@/lib/admin-data";
import { expiryLabel } from "@/lib/certificates";
import type { CertificateRow } from "@/lib/database.types";
import { formatDateTime } from "@/lib/dates";
import { isFaceMatch } from "@/lib/face-match";

/** Certificates that workers sent, oldest first. `certificates` is the first of `total`. */
export function WaitingCertificates({ certificates, total, today }: { certificates: CertificateRow[]; total: number; today: string }) {
  const [open, setOpen] = useState<CertificateRow | null>(null);
  if (total === 0) return null;
  return (
    <Card role="region" aria-label="Certificates to check">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg font-semibold">
          <BadgeCheck aria-hidden className="size-5" /> Certificates to check: {total}
        </CardTitle>
        <p className="text-muted-foreground">One that a worker sent counts once you accept it.</p>
      </CardHeader>
      <CardContent>
        <ul className="max-h-80 divide-y overflow-y-auto">
          {certificates.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
              <div className="min-w-0">
                <p className="font-medium">{c.worker_name} ({c.worker_code})</p>
                <p className="text-muted-foreground">{c.certificate}, expiry: {expiryLabel(c)}. Sent {formatDateTime(c.created_at)}</p>
              </div>
              <Button variant="outline" size="sm" aria-label={`Check ${c.certificate} of ${c.worker_name}`} onClick={() => setOpen(c)}>Check</Button>
            </li>
          ))}
        </ul>
        {total > certificates.length && <p className="pt-3 text-muted-foreground">Showing {certificates.length} of {total}.</p>}
      </CardContent>
      {open && <CertificateDialog key={open.id} certificate={open} today={today} onClose={() => setOpen(null)} />}
    </Card>
  );
}

/** New faces that workers sent, oldest first. `faces` is the first of `total`. */
export function WaitingFaces({ faces, total }: { faces: WaitingFace[]; total: number }) {
  const [open, setOpen] = useState<WaitingFace | null>(null);
  if (total === 0) return null;
  return (
    <Card role="region" aria-label="New faces to compare">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg font-semibold">
          <ScanFace aria-hidden className="size-5" /> New faces to compare: {total}
        </CardTitle>
        <p className="text-muted-foreground">The old face keeps working until you accept the new one.</p>
      </CardHeader>
      <CardContent>
        <ul className="max-h-80 divide-y overflow-y-auto">
          {faces.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
              <div className="min-w-0">
                <p className="font-medium">{f.worker_name} ({f.worker_code})</p>
                <p className="text-muted-foreground">Sent {formatDateTime(f.created_at)}</p>
              </div>
              <Button variant="outline" size="sm" aria-label={`Compare the faces of ${f.worker_name}`} onClick={() => setOpen(f)}>Compare</Button>
            </li>
          ))}
        </ul>
        {total > faces.length && <p className="pt-3 text-muted-foreground">Showing {faces.length} of {total}.</p>}
      </CardContent>
      {open && <CompareFaces key={open.id} face={open} onClose={() => setOpen(null)} />}
    </Card>
  );
}

export function CompareFaces({ face: f, onClose }: { face: WaitingFace; onClose: () => void }) {
  const { pending, run } = useAction();
  const [note, setNote] = useState("");
  const alike = isFaceMatch(f.match_score);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-xl font-semibold">Is this the same person?</DialogTitle>
          <DialogDescription>{f.worker_name} ({f.worker_code}). Sent {formatDateTime(f.created_at)}.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <Photo src={f.currentLink} caption="Now" alt={`Face registered now for ${f.worker_name}`} />
          <Photo src={f.photoLink} caption="New" alt={`New face sent by ${f.worker_name}`} />
        </div>
        {f.match_score !== null && (
          <p className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className={alike ? GOOD : BAD}>{alike ? "The faces look alike" : "The faces do not look alike"}</Badge>
            <span className="text-muted-foreground">This is only the phone&apos;s estimate. Look at both photos.</span>
          </p>
        )}
        <Field label="Reason, if you reject it" maxLength={300} hint="The worker sees it." value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="destructive" disabled={pending || !note.trim()}
            onClick={() => run(() => decideFaceChange(f.id, false, note), "Rejected. The old face stays", onClose)}
          >
            Reject
          </Button>
          <Button disabled={pending} onClick={() => run(() => decideFaceChange(f.id, true), "The new face is in use", onClose)}>
            {pending ? "Saving…" : "Accept the new face"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Photo({ src, caption, alt }: { src: string | null; caption: string; alt: string }) {
  return (
    <figure className="space-y-1">
      <div className="flex aspect-square items-center justify-center overflow-hidden rounded-xl bg-muted text-muted-foreground">
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element -- a private link that expires, so it cannot be optimised
          <img src={src} alt={alt} className="size-full object-cover" />
        ) : (
          "No photo"
        )}
      </div>
      <figcaption className="text-center font-medium">{caption}</figcaption>
    </figure>
  );
}
