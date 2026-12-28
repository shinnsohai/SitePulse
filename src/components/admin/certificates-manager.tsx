"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { CompanyFilter } from "@/components/admin/access";
import { CertificateDialog, CertificateForm, type WorkerOption } from "@/components/admin/certificate-dialogs";
import { CertificateDownload } from "@/components/admin/certificate-download";
import { CertificateExpiry } from "@/components/admin/certificate-files";
import { ExportMenu } from "@/components/admin/export-menu";
import { MultiSelect, named, SHORT } from "@/components/admin/multi-select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CERTIFICATE_FILTERS, expiryLabel, isPdf } from "@/lib/certificates";
import { ofCompanies } from "@/lib/companies";
import type { CertificateRow, ListItem } from "@/lib/database.types";
import { NO_TRADE } from "@/lib/attendance-report";

const SHOW_STEP = 100;
type DialogState =
  | { name: "add" }
  | { name: "view"; from: CertificateRow }
  | { name: "renew" | "edit"; from: CertificateRow; links: Record<string, string> }
  | null;

export function CertificatesManager(p: {
  /** Held now or waiting for a check. */
  records: CertificateRow[];
  certificates: ListItem[];
  workers: WorkerOption[];
  today: string;
  /** Filters from the address, for links from other pages. */
  initial: { show: string[]; certificates: string[]; trades: string[]; search: string };
}) {
  const [open, setOpen] = useState<DialogState>(null);
  const [search, setSearch] = useState(p.initial.search);
  const [show, setShow] = useState(p.initial.show.filter((key) => Object.hasOwn(CERTIFICATE_FILTERS, key)));
  const [names, setNames] = useState(p.initial.certificates);
  const [trades, setTrades] = useState(p.initial.trades);
  const [companies, setCompanies] = useState<string[]>([]);
  /** Workers ticked for the download. Nobody ticked means everyone shown. */
  const [picked, setPicked] = useState<string[]>([]);
  const [who, setWho] = useState(["active"]);
  const [limit, setLimit] = useState(SHOW_STEP);
  const close = () => setOpen(null);

  const term = search.trim().toLowerCase();
  const found = p.records.filter(
    (c) =>
      (show.length === 0 || show.some((key) => CERTIFICATE_FILTERS[key].test(c, p.today))) &&
      (names.length === 0 || names.includes(c.certificate)) &&
      ofCompanies(c, companies) &&
      (trades.length === 0 || trades.includes(c.trade ?? NO_TRADE)) &&
      (who.length === 0 || who.includes(c.worker_is_active ? "active" : "inactive")) &&
      [c.worker_code, c.worker_name, c.certificate].some((v) => v.toLowerCase().includes(term)),
  );
  const workers = new Set(found.map((c) => c.worker_id)).size;
  const pickedShown = found.filter((c) => picked.includes(c.worker_id));
  const pickedWorkers = new Set(pickedShown.map((c) => c.worker_id)).size;
  const match = p.workers.filter((w) => term && w.worker_code.toLowerCase() === term);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Certificates</h1>
        <div className="flex flex-wrap gap-2">
          <ExportMenu
            name="certificates"
            sheet="Certificates"
            count={workers}
            rows={() => [
              ["Worker ID", "Worker Name", "Trade / Designation", "Certificate", "Expiry", "Status", "Files"],
              ...found.map((c) => [
                c.worker_code, c.worker_name, c.trade ?? "", c.certificate, expiryLabel(c), c.status === "Waiting" ? "Waiting for check" : "Held", c.files.length,
              ]),
            ]}
          />
          <CertificateDownload
            certificates={pickedWorkers > 0 ? pickedShown : found}
            label={pickedWorkers > 0 ? `Download files of ${pickedWorkers} ${pickedWorkers === 1 ? "worker" : "workers"}` : "Download files"}
          />
          <Button onClick={() => setOpen({ name: "add" })}><Plus aria-hidden /> Add certificate</Button>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <Input
          type="search" aria-label="Search certificates" placeholder="Search worker or certificate" className="max-w-xs"
          value={search} onChange={(e) => setSearch(e.target.value)}
        />
        <MultiSelect
          label="Certificate" all="All certificates" className={SHORT} options={p.certificates.map((c) => named(c.name))}
          value={names} onChange={setNames}
        />
        <MultiSelect
          label="Show" all="All" className={SHORT}
          options={Object.entries(CERTIFICATE_FILTERS).map(([value, f]) => ({ value, label: f.label }))}
          value={show} onChange={setShow}
        />
        <MultiSelect
          label="Trade" all="All trades" className={SHORT} options={[...new Set(p.records.map((c) => c.trade ?? NO_TRADE))].sort().map(named)}
          value={trades} onChange={setTrades}
        />
        <CompanyFilter className={SHORT} value={companies} onChange={setCompanies} />
        <MultiSelect
          label="Workers" all="All workers" className={SHORT}
          options={[{ value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }]}
          value={who} onChange={setWho}
        />
      </div>

      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10"><span className="sr-only">Tick for download</span></TableHead>
              <TableHead>Worker</TableHead>
              <TableHead>Certificate</TableHead>
              <TableHead>Expiry</TableHead>
              <TableHead>Files</TableHead>
              <TableHead><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {found.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="h-32 text-center text-base text-muted-foreground">
                  {p.records.length === 0 ? "No certificates yet. Add one, or wait for workers to send theirs." : "No certificates match."}
                </TableCell>
              </TableRow>
            )}
            {found.slice(0, limit).map((c) => (
              <TableRow key={c.id} className={c.worker_is_active ? undefined : "text-muted-foreground"}>
                <TableCell>
                  <input
                    type="checkbox" aria-label={`Tick ${c.worker_name}, ${c.certificate}, for download`} className="size-4 shrink-0 accent-primary"
                    checked={picked.includes(c.worker_id)}
                    onChange={(e) => setPicked(e.target.checked ? [...picked, c.worker_id] : picked.filter((id) => id !== c.worker_id))}
                  />
                </TableCell>
                <TableCell>
                  <span className="block font-medium">{c.worker_name}</span>
                  <span className="font-mono text-muted-foreground">{c.worker_code}</span>
                </TableCell>
                <TableCell className="font-medium">{c.certificate}</TableCell>
                <TableCell>
                  {/* The date of one that waits is only what the worker wrote. */}
                  {c.status === "Waiting" ? (
                    <span className="inline-flex flex-wrap items-center gap-2">{expiryLabel(c)} <Badge>Waiting for check</Badge></span>
                  ) : (
                    <CertificateExpiry certificate={c} today={p.today} />
                  )}
                </TableCell>
                <TableCell>{fileSummary(c.files)}</TableCell>
                <TableCell className="text-right">
                  <Button
                    variant={c.status === "Waiting" ? "default" : "outline"} size="sm"
                    aria-label={`${c.status === "Waiting" ? "Check" : "Open"} ${c.certificate} of ${c.worker_name}`}
                    onClick={() => setOpen({ name: "view", from: c })}
                  >
                    {c.status === "Waiting" ? "Check" : "Open"}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-muted-foreground">
          <p>
            {found.length} {found.length === 1 ? "certificate" : "certificates"}, {workers} {workers === 1 ? "worker" : "workers"}
            {pickedWorkers === 0 ? ". Tick workers to download only theirs." : `, ${pickedWorkers} ticked`}
          </p>
          {picked.length > 0 && <Button variant="outline" size="sm" onClick={() => setPicked([])}>Clear ticks</Button>}
          {found.length > limit && <Button variant="outline" size="sm" onClick={() => setLimit(limit + SHOW_STEP)}>Show more</Button>}
        </div>
      </div>

      {open?.name === "view" && (
        <CertificateDialog
          key={open.from.id} certificate={open.from} today={p.today} onClose={close}
          onForm={(name, links) => setOpen({ name, from: open.from, links })}
        />
      )}
      {(open?.name === "renew" || open?.name === "edit") && (
        <CertificateForm mode={open.name} from={open.from} links={open.links} certificates={p.certificates} workers={p.workers} onClose={close} />
      )}
      {open?.name === "add" && (
        <CertificateForm mode="add" certificates={p.certificates} workers={p.workers} suggested={match[0]?.worker_code} onClose={close} />
      )}
    </>
  );
}

function fileSummary(files: string[]) {
  if (files.length === 0) return <span className="text-muted-foreground">No file</span>;
  const pdfs = files.filter(isPdf).length;
  const photos = files.length - pdfs;
  return [photos > 0 && `${photos} ${photos === 1 ? "photo" : "photos"}`, pdfs > 0 && `${pdfs} ${pdfs === 1 ? "PDF" : "PDFs"}`].filter(Boolean).join(", ");
}
