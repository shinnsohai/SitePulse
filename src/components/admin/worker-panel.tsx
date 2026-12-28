"use client";

import { Pencil, UserRound } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { getWorkerProfile, type WorkerProfile } from "@/app/admin/actions";
import { BAD, GOOD } from "@/components/admin/badge-tones";
import { CertificateDownload } from "@/components/admin/certificate-download";
import { CertificateExpiry, CertificateFiles } from "@/components/admin/certificate-files";
import { ExpiryBadge } from "@/components/admin/expiry";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatDate, formatDateTime, formatDay, formatTime } from "@/lib/dates";
import { cn } from "@/lib/utils";

/** The registered face, or a plain outline for a worker who has not enrolled. */
export function Face({ src, name, className }: { src: string | null; name: string; className?: string }) {
  return (
    <span className={cn("flex shrink-0 items-center justify-center overflow-hidden rounded-full border bg-muted", className)}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- a private link that expires, so it cannot be optimised
        <img src={src} alt={`Registered face of ${name}`} loading="lazy" className="size-full object-cover" />
      ) : (
        <UserRound aria-hidden className="size-1/2 text-muted-foreground" />
      )}
    </span>
  );
}

type Props = {
  worker: { id: string; worker_code: string; full_name: string; face: string | null };
  today: string;
  onEdit: () => void;
  onClose: () => void;
};

/** One worker's details at the side of the page. Escape, the X or a click outside closes it. */
export function WorkerPanel({ worker: w, today, onEdit, onClose }: Props) {
  // Focus starts on the name: the first button is Edit, at the far end.
  const title = useRef<HTMLHeadingElement>(null);
  const [profile, setProfile] = useState<WorkerProfile | null | "failed">(null);
  useEffect(() => {
    let current = true;
    getWorkerProfile(w.id)
      .catch(() => null)
      .then((loaded) => current && setProfile(loaded ?? "failed"));
    return () => {
      current = false;
    };
  }, [w.id]);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        initialFocus={title}
        className="top-0 right-0 left-auto flex h-dvh max-w-full translate-x-0 translate-y-0 flex-col gap-0 rounded-none p-0 sm:max-w-md data-open:zoom-in-100 data-open:slide-in-from-right data-closed:zoom-out-100 data-closed:slide-out-to-right"
      >
        <DialogHeader className="flex-row items-center gap-4 border-b p-6 pr-12">
          <Face src={w.face} name={w.full_name} className="size-20" />
          <div className="min-w-0 space-y-1">
            <DialogTitle ref={title} tabIndex={-1} className="text-xl font-semibold break-words outline-none">{w.full_name}</DialogTitle>
            <DialogDescription className="font-mono">{w.worker_code}</DialogDescription>
          </div>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-6">
          {profile === null && <p role="status" className="text-muted-foreground">Loading…</p>}
          {profile === "failed" && <p role="alert">Could not load this worker. Close the panel and try again.</p>}
          {profile && profile !== "failed" && <Details profile={profile} today={today} />}
        </div>
        <div className="flex flex-wrap gap-2 border-t px-6 py-4">
          <Button onClick={onEdit}>
            <Pencil aria-hidden /> Edit
          </Button>
          <Link href={`/admin/ppe?q=${encodeURIComponent(w.worker_code)}`} className={cn(buttonVariants({ variant: "outline" }))}>
            PPE
          </Link>
          {profile && profile !== "failed" && profile.certificates.some((c) => c.status === "Accepted" && c.files.length > 0) && (
            <CertificateDownload certificates={profile.certificates} name={`certificates-${w.worker_code.replace(/[^\w-]+/g, "-")}`} label="Certificates (ZIP)" />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Details({ profile: p, today }: { profile: WorkerProfile; today: string }) {
  const expiry = (date: string | null | undefined) =>
    date ? <span className="inline-flex flex-wrap items-center gap-2">{formatDate(date)} <ExpiryBadge date={date} today={today} /></span> : "Not recorded";
  const rows: [string, ReactNode][] = [
    ["Trade / designation", p.trade],
    ["FIN", p.fin && <span className="font-mono">{p.fin}</span>],
    ["Payout company", p.payout_company],
    ["Work Permit company", p.named_employer],
    ["WP No", p.wp_no && <span className="font-mono">{p.wp_no}</span>],
    ["WP expiry", (p.wp_no || p.wp_expires_on) && expiry(p.wp_expires_on)],
    ["Nationality", p.nationality],
    ["Site", p.sites.join(", ")],
    ["Packages", p.packages.join(", ")],
    ["Date of birth", p.date_of_birth && formatDate(p.date_of_birth)],
    ["Passport No", p.passport_no && <span className="font-mono">{p.passport_no}</span>],
    ["Face enrolled", p.enrolled_at ? formatDateTime(p.enrolled_at) : "Not yet"],
    ["E-sign", p.signed_up_at ? `Drawn ${formatDateTime(p.signed_up_at)}` : "Not yet"],
    ["Active", p.is_active ? "Yes" : "No"],
  ];
  return (
    <>
      <dl className="-mt-2 divide-y">
        {rows.map(([label, value]) => (
          <div key={label} className="grid grid-cols-[9rem_1fr] gap-3 py-2">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="break-words">{value || "–"}</dd>
          </div>
        ))}
      </dl>
      <section className="space-y-2">
        <h3 className="text-base font-semibold">Certificates</h3>
        {p.certificates.length === 0 && <p className="text-muted-foreground">None recorded.</p>}
        <ul className="divide-y">
          {p.certificates.map((c) => (
            <li key={c.id} className="space-y-2 py-3 first:pt-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{c.certificate}</span>
                {c.status === "Waiting" && <Badge variant="outline">Waiting for check</Badge>}
              </div>
              <CertificateExpiry certificate={c} today={today} />
              <CertificateFiles name={c.certificate} files={c.files} links={c.links} />
            </li>
          ))}
        </ul>
        <Link href={`/admin/certificates?q=${encodeURIComponent(p.worker_code)}`} className="inline-block underline underline-offset-4">
          Add or change certificates
        </Link>
      </section>
      <section className="space-y-2">
        <h3 className="text-base font-semibold">PPE held now</h3>
        {p.ppe.length === 0 && <p className="text-muted-foreground">None recorded.</p>}
        <ul className="space-y-2">
          {p.ppe.map((item) => (
            <li key={item.id} className="flex items-center gap-3">
              <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-center text-[10px] text-muted-foreground">
                {item.photo ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a private link that expires, so it cannot be optimised
                  <img src={item.photo} alt={`Proof photo of ${item.item_name}`} className="size-full object-cover" />
                ) : (
                  "No photo"
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">
                  {item.item_name}
                  {item.sub_item_name && `, ${item.sub_item_name}`}
                </span>
                <span className="text-muted-foreground">
                  {item.issued_on ? `Issued ${formatDate(item.issued_on)}` : "Issue date not recorded"}
                </span>
              </span>
              {item.status === "Damaged" && <Badge variant="outline" className={BAD}>Damaged</Badge>}
            </li>
          ))}
        </ul>
      </section>
      <section className="space-y-2">
        <h3 className="text-base font-semibold">Latest attendance</h3>
        {p.records.length === 0 && <p className="text-muted-foreground">No records yet.</p>}
        <ul className="divide-y">
          {p.records.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 py-2">
              <span>
                <span className="block font-medium">{formatDay(r.attendance_date)}, {r.shift}</span>
                <span className="text-muted-foreground">
                  {r.package_name}, {formatTime(r.clock_in_at)} to {r.clock_out_at ? formatTime(r.clock_out_at) : "–"}
                </span>
              </span>
              <Badge variant="outline" className={r.status === "Flagged" ? BAD : r.status === "Completed" ? GOOD : undefined}>
                {r.status}
              </Badge>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
