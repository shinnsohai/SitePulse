"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { moveWorkers } from "@/app/admin/actions";
import { BAD, GOOD } from "@/components/admin/badge-tones";
import { FormDialog } from "@/components/admin/form-dialog";
import { NativeSelect } from "@/components/admin/native-select";
import { useAction } from "@/components/admin/use-action";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { type TradeCounts, tradeLinks } from "@/lib/trades";
import { cn } from "@/lib/utils";

type Row = { id: string; worker_code: string; full_name: string; is_active: boolean; onSite: boolean; expired: number; expiring: number };
const people = (n: number) => `${n} ${n === 1 ? "worker" : "workers"}`;
const BOX = "size-4 shrink-0 accent-primary";

/** One trade: its workers, with links to everything else about it, and moving them to another trade. */
export function TradeWorkers({ trade, workers, others }: { trade: TradeCounts; workers: Row[]; others: { id: string; name: string }[] }) {
  const id = useId();
  const { pending, run } = useAction();
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [moving, setMoving] = useState(false);
  const term = search.trim().toLowerCase();
  const found = workers.filter((w) => [w.worker_code, w.full_name].some((v) => v.toLowerCase().includes(term)));
  // Only people still in this trade, also after a refresh.
  const chosen = workers.filter((w) => picked.includes(w.id));
  const all = found.length > 0 && found.every((w) => picked.includes(w.id));
  const links = tradeLinks(trade);
  const pages = [["Workers", links.workers], ["Certificates", links.certificates], ["PPE", links.ppe], ["Attendance", links.attendance]] as const;

  return (
    <>
      <div className="space-y-2">
        <Link href="/admin/trades" className="inline-flex items-center gap-1 text-muted-foreground underline-offset-4 hover:underline"><ChevronLeft aria-hidden className="size-4" /> All trades</Link>
        <h1 className="flex flex-wrap items-center gap-3 font-heading text-3xl font-semibold">{trade.name} {!trade.is_active && <Badge variant="outline">Off</Badge>}</h1>
        <p className="text-muted-foreground">
          {trade.active} active, {trade.inactive} inactive, {trade.onSite} clocked in now. {trade.records.toLocaleString("en")} attendance {trade.records === 1 ? "record" : "records"}.
        </p>
        <nav aria-label={`Pages for ${trade.name}`} className="flex flex-wrap gap-2 pt-1">
          {pages.map(([label, href]) => href && <Link key={label} href={href} className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>{label}</Link>)}
        </nav>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Input type="search" aria-label="Find a worker" placeholder="Find name or ID" className="max-w-xs" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Button disabled={chosen.length === 0} onClick={() => setMoving(true)}>
          {chosen.length === 0 ? "Tick workers to move them" : `Move ${people(chosen.length)}`}
        </Button>
      </div>

      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">
                <input
                  type="checkbox" aria-label="Tick everyone shown" className={BOX} checked={all} disabled={found.length === 0}
                  onChange={() => setPicked(all ? picked.filter((p) => !found.some((w) => w.id === p)) : [...new Set([...picked, ...found.map((w) => w.id)])])}
                />
              </TableHead>
              <TableHead>Worker</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Certificates</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {found.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} className="h-32 text-center text-base text-muted-foreground">{workers.length === 0 ? "Nobody has this trade." : "Nobody matches."}</TableCell>
              </TableRow>
            )}
            {found.map((w) => (
              <TableRow key={w.id} className={w.is_active ? undefined : "text-muted-foreground"}>
                <TableCell>
                  <input
                    type="checkbox" aria-label={`Tick ${w.full_name}`} className={BOX} checked={picked.includes(w.id)}
                    onChange={(e) => setPicked(e.target.checked ? [...picked, w.id] : picked.filter((p) => p !== w.id))}
                  />
                </TableCell>
                <TableCell>
                  <Link href={`/admin/workers?q=${encodeURIComponent(w.worker_code)}`} className="block font-medium underline-offset-4 hover:underline">{w.full_name}</Link>
                  <span className="font-mono text-muted-foreground">{w.worker_code}</span>
                </TableCell>
                <TableCell>{!w.is_active ? "Inactive" : w.onSite ? <Badge variant="outline" className={GOOD}>Clocked in</Badge> : "Active"}</TableCell>
                <TableCell>
                  <span className="inline-flex flex-wrap gap-1.5">
                    {w.expired > 0 && <Badge variant="outline" className={BAD}>{w.expired} expired</Badge>}
                    {w.expiring > 0 && <Badge variant="outline">{w.expiring} expiring soon</Badge>}
                    {w.expired + w.expiring === 0 && <span className="text-muted-foreground">None due</span>}
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="border-t px-4 py-3 text-muted-foreground">{people(found.length)}</p>
      </div>

      {moving && (
        <FormDialog
          title={`Move ${people(chosen.length)}`} submitLabel="Move" pending={pending} onClose={() => setMoving(false)}
          description="Past attendance records keep the trade they had at the time."
          onSubmit={(v) => {
            const to = others.find((t) => t.id === v.trade);
            if (to) run(() => moveWorkers(chosen.map((w) => w.id), to.id), `${people(chosen.length)} moved to ${to.name}`, () => { setMoving(false); setPicked([]); });
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor={id}>New trade</Label>
            <NativeSelect id={id} name="trade" required defaultValue="">
              <option value="">Choose trade</option>
              {others.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </NativeSelect>
          </div>
        </FormDialog>
      )}
    </>
  );
}
