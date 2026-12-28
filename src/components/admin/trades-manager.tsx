"use client";

import { Merge, Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { deleteItem, mergeTrades, saveListItem, setItemActive } from "@/app/admin/actions";
import { SharedListNote, useAccess } from "@/components/admin/access";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { NativeSelect } from "@/components/admin/native-select";
import { useAction } from "@/components/admin/use-action";
import { Badge } from "@/components/ui/badge";
import { BAD } from "@/components/admin/badge-tones";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { NO_TRADE_ID, type TradeCounts, tradeLinks } from "@/lib/trades";

const LINK = "underline underline-offset-4";
const NUMBER = "text-right tabular-nums";
const some = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
const usedBy = (t: TradeCounts) => `${some(t.active + t.inactive, "worker")} and ${some(t.records, "attendance record")}`;

type DialogState = { name: "add" } | { name: "rename" | "merge" | "delete"; trade: TradeCounts } | null;

export function TradesManager({ trades }: { trades: TradeCounts[] }) {
  const { pending, run } = useAction();
  const canEdit = useAccess().allCompanies;
  const [open, setOpen] = useState<DialogState>(null);
  const [search, setSearch] = useState("");
  const close = () => setOpen(null);
  const found = trades.filter((t) => t.name.toLowerCase().includes(search.trim().toLowerCase()));
  const listed = trades.filter((t) => t.id !== NO_TRADE_ID).length;
  const targets = (from: TradeCounts) => trades.filter((t) => t.is_active && t.id !== from.id && t.id !== NO_TRADE_ID);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Trades / designations</h1>
        {canEdit && <Button onClick={() => setOpen({ name: "add" })}><Plus aria-hidden /> Add trade</Button>}
      </div>
      <p className="max-w-3xl text-muted-foreground">
        Open a trade to see its workers or move them.{canEdit && " Switch one off to hide it from the worker form. A trade in use cannot be deleted, but it can be merged into another."}
      </p>
      <SharedListNote />
      <Input type="search" aria-label="Search trades" placeholder="Search trades" className="max-w-xs" value={search} onChange={(e) => setSearch(e.target.value)} />

      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Trade / designation</TableHead>
              <TableHead className="text-right">Active workers</TableHead>
              <TableHead className="text-right">Inactive</TableHead>
              <TableHead className="text-right">Clocked in now</TableHead>
              <TableHead>Certificates</TableHead>
              <TableHead className="text-right">Attendance records</TableHead>
              <TableHead>On</TableHead>
              <TableHead><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {found.length === 0 && (
              <TableRow>
                <TableCell colSpan={8} className="h-32 text-center text-base text-muted-foreground">{listed === 0 ? "No trades yet. Add one." : "No trades match."}</TableCell>
              </TableRow>
            )}
            {found.map((t) => {
              const links = tradeLinks(t);
              return (
                <TableRow key={t.id} className={t.is_active ? undefined : "text-muted-foreground"}>
                  <TableCell className="font-medium whitespace-normal"><Link href={`/admin/trades/${t.id}`} className={LINK}>{t.name}</Link></TableCell>
                  <TableCell className={NUMBER}>{t.active}</TableCell>
                  <TableCell className={NUMBER}>{t.inactive}</TableCell>
                  <TableCell className={NUMBER}>{t.onSite}</TableCell>
                  <TableCell>
                    {t.expired + t.expiring === 0 ? (
                      <span className="text-muted-foreground">None due</span>
                    ) : (
                      <Link href={links.dueCertificates} aria-label={`Certificates due for ${t.name}: ${t.expired} expired, ${t.expiring} expiring soon`} className="inline-flex flex-wrap gap-1.5">
                        {t.expired > 0 && <Badge variant="outline" className={BAD}>{t.expired} expired</Badge>}
                        {t.expiring > 0 && <Badge variant="outline">{t.expiring} expiring soon</Badge>}
                      </Link>
                    )}
                  </TableCell>
                  <TableCell className={NUMBER}>
                    {links.attendance ? <Link href={links.attendance} aria-label={`${some(t.records, "attendance record")} of ${t.name}`} className={LINK}>{t.records.toLocaleString("en")}</Link> : t.records}
                  </TableCell>
                  <TableCell>
                    {t.id !== NO_TRADE_ID && !canEdit && (t.is_active ? "Yes" : "No")}
                    {t.id !== NO_TRADE_ID && canEdit && (
                      <Switch
                        aria-label={`${t.name} is on`} checked={t.is_active} disabled={pending}
                        onCheckedChange={(on) => run(() => setItemActive("trades", t.id, on), `${t.name} is ${on ? "on" : "off"}`)}
                      />
                    )}
                  </TableCell>
                  <TableCell>
                    {t.id !== NO_TRADE_ID && canEdit && (
                      <div className="flex justify-end gap-2">
                        <Button variant="outline" size="icon" title="Rename" aria-label={`Rename ${t.name}`} onClick={() => setOpen({ name: "rename", trade: t })}><Pencil aria-hidden /></Button>
                        <Button variant="outline" size="icon" title="Merge into another" aria-label={`Merge ${t.name} into another trade`} onClick={() => setOpen({ name: "merge", trade: t })}><Merge aria-hidden /></Button>
                        <Button variant="outline" size="icon" title="Delete" aria-label={`Delete ${t.name}`} onClick={() => setOpen({ name: "delete", trade: t })}><Trash2 aria-hidden /></Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <p className="border-t px-4 py-3 text-muted-foreground">{some(listed, "trade")}. Certificate numbers are for active workers.</p>
      </div>

      {open?.name === "add" && (
        <FormDialog
          title="Add trade" submitLabel="Add" pending={pending} onClose={close}
          onSubmit={(v) => run(() => saveListItem("trades", null, v.name), `${v.name.trim()} added`, close)}
        >
          <Field label="Trade / designation" name="name" required maxLength={80} placeholder="Such as Pipe Fitter" />
        </FormDialog>
      )}
      {open?.name === "rename" && (
        <FormDialog
          title={`Rename ${open.trade.name}`} submitLabel="Rename" pending={pending} onClose={close}
          description={`Changes it for ${usedBy(open.trade)}. Approved timecards keep the name they were approved with.`}
          onSubmit={(v) => run(() => saveListItem("trades", open.trade.id, v.name), "Name changed", close)}
        >
          <Field label="New name" name="name" required maxLength={80} defaultValue={open.trade.name} />
        </FormDialog>
      )}
      {open?.name === "merge" && (
        <MergeDialog
          trade={open.trade} targets={targets(open.trade)} pending={pending} onClose={close}
          onMerge={(into) => run(() => mergeTrades(open.trade.id, into.id), `${open.trade.name} merged into ${into.name}`, close)}
        />
      )}
      {open?.name === "delete" &&
        (open.trade.active + open.trade.inactive + open.trade.records > 0 ? (
          <FormDialog
            title={`${open.trade.name} is in use`} submitLabel="Merge instead" pending={pending} onClose={close}
            description={`${usedBy(open.trade)} use it, so it cannot be deleted. Switch it off to stop giving it to workers, or merge it into another trade.`}
            onSubmit={() => setOpen({ name: "merge", trade: open.trade })}
          />
        ) : (
          <FormDialog
            title={`Delete ${open.trade.name}?`} submitLabel="Delete" destructive pending={pending} onClose={close}
            description="No worker or attendance record uses it."
            onSubmit={() => run(() => deleteItem("trades", open.trade.id), `${open.trade.name} deleted`, close)}
          />
        ))}
    </>
  );
}

function MergeDialog({ trade, targets, pending, onMerge, onClose }: {
  trade: TradeCounts;
  targets: TradeCounts[];
  pending: boolean;
  onMerge: (into: TradeCounts) => void;
  onClose: () => void;
}) {
  const id = useId();
  const [chosen, setChosen] = useState("");
  const into = targets.find((t) => t.id === chosen);
  return (
    <FormDialog
      title={`Merge ${trade.name}`} submitLabel="Merge" destructive pending={pending} disabled={!into} onClose={onClose}
      description="For two names that mean the same trade."
      onSubmit={() => into && onMerge(into)}
    >
      <div className="space-y-1.5">
        <Label htmlFor={id}>Keep this trade</Label>
        <NativeSelect id={id} required value={chosen} onChange={(e) => setChosen(e.target.value)}>
          <option value="">Choose trade</option>
          {targets.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </NativeSelect>
      </div>
      {into && (
        <p role="alert" className="rounded-lg border p-3">
          {usedBy(trade)} change from {trade.name} to <span className="font-semibold">{into.name}</span>, and {trade.name} is deleted. This cannot be undone. Approved timecards keep the name they were approved with.
        </p>
      )}
    </FormDialog>
  );
}
