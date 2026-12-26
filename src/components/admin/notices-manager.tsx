"use client";

import { Plus } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { endNotice, getNoticeReaders, postNotice } from "@/app/admin/actions";
import { GOOD } from "@/components/admin/badge-tones";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { NativeSelect } from "@/components/admin/native-select";
import { useAction } from "@/components/admin/use-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import type { NoticeReader, NoticeRow } from "@/lib/database.types";
import { formatDate, formatDateTime } from "@/lib/dates";
import { LANGUAGES } from "@/lib/i18n/translator";

type Props = { notices: NoticeRow[]; sites: string[]; packages: { id: string; name: string }[]; today: string };
type Open = { name: "post" } | { name: "readers" | "end"; notice: NoticeRow } | null;

const audience = (n: NoticeRow) => n.site ?? (n.package_id ? [n.package_site, n.package_name].filter(Boolean).join(" > ") : "Everyone");

export function NoticesManager({ notices, sites, packages, today }: Props) {
  const { pending, run } = useAction();
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const shown = notices.filter((n) => n.is_shown);
  const past = notices.filter((n) => !n.is_shown);
  const list = (items: NoticeRow[]) => (
    <Card>
      <CardContent>
        <ul className="divide-y">
          {items.map((n) => (
            <li key={n.id} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 py-4 first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1 basis-72 space-y-1">
                <p className="text-base break-words whitespace-pre-line">{n.body}</p>
                <p className="text-muted-foreground">
                  For {audience(n)}. Posted {formatDateTime(n.created_at)}{n.created_by_name && ` by ${n.created_by_name}`}.{" "}
                  {n.ended_at ? `Taken down ${formatDateTime(n.ended_at)}.` : n.ends_on ? `Last day ${formatDate(n.ends_on)}.` : "Shown until you take it down."}
                </p>
                <p className="text-muted-foreground">Languages: {["English", ...(["bn", "ta", "zh"] as const).filter((l) => n[`body_${l}`]).map((l) => LANGUAGES[l])].join(", ")}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => setOpen({ name: "readers", notice: n })}>
                  Read by {n.read_count} of {n.audience_count}
                </Button>
                {n.is_shown && (
                  <Button variant="outline" size="sm" onClick={() => setOpen({ name: "end", notice: n })}>Take down</Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Notices</h1>
        <Button onClick={() => setOpen({ name: "post" })}><Plus aria-hidden /> Post notice</Button>
      </div>
      <p className="text-muted-foreground">
        Workers see a notice above Clock In until they press &quot;I have read this&quot;. It never stops them from clocking in.
      </p>
      {shown.length > 0 ? list(shown) : <Card><CardContent><p className="py-8 text-center text-muted-foreground">No notices are shown to workers now.</p></CardContent></Card>}
      {past.length > 0 && <section className="space-y-3"><h2 className="text-lg font-semibold">Past notices</h2>{list(past)}</section>}

      {open?.name === "post" && (
        <FormDialog
          title="Post notice"
          description="You cannot change the words later, since workers may have read them. Take the notice down and post a new one instead."
          submitLabel="Post notice"
          pending={pending}
          onClose={close}
          onSubmit={(v) => {
            const [kind, ...rest] = v.audience.split(":");
            const target = rest.join(":");
            run(
              () => postNotice({
                body: v.body, body_bn: v.body_bn, body_ta: v.body_ta, body_zh: v.body_zh, ends_on: v.ends_on,
                site: kind === "site" ? target : null,
                package_id: kind === "package" ? target : null,
              }),
              "Notice posted",
              close,
            );
          }}
        >
          <Audience sites={sites} packages={packages} />
          <TextArea label="Notice in English" name="body" required />
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer font-medium">Add your own translations</summary>
            <p className="my-2 text-muted-foreground">
              Optional. The app does not translate notices. Workers who use a language without a translation see the English.
            </p>
            <div className="space-y-3">
              <TextArea label="Bengali" name="body_bn" lang="bn" />
              <TextArea label="Tamil" name="body_ta" lang="ta" />
              <TextArea label="Chinese" name="body_zh" lang="zh" />
            </div>
          </details>
          <Field label="Last day to show it" name="ends_on" type="date" min={today} hint="Leave empty to show it until you take it down." />
        </FormDialog>
      )}
      {open?.name === "end" && (
        <FormDialog
          title="Take this notice down?"
          description="Workers will not see it any more. It stays in your list, with who has read it."
          submitLabel="Take down"
          pending={pending}
          onClose={close}
          onSubmit={() => run(() => endNotice(open.notice.id), "Notice taken down", close)}
        >
          <p className="break-words whitespace-pre-line">{open.notice.body}</p>
        </FormDialog>
      )}
      {open?.name === "readers" && <Readers notice={open.notice} onClose={close} />}
    </>
  );
}

function Audience({ sites, packages }: Pick<Props, "sites" | "packages">) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Who is it for?</Label>
      <NativeSelect id={id} name="audience" required defaultValue="">
        <option value="">Choose</option>
        <option value="all">Everyone</option>
        <optgroup label="One site">
          {sites.map((s) => <option key={s} value={`site:${s}`}>{s}</option>)}
        </optgroup>
        <optgroup label="One package">
          {packages.map((p) => <option key={p.id} value={`package:${p.id}`}>{p.name}</option>)}
        </optgroup>
      </NativeSelect>
    </div>
  );
}

function TextArea({ label, ...props }: { label: string } & React.ComponentProps<"textarea">) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <textarea
        id={id}
        rows={3}
        maxLength={500}
        className="w-full rounded-lg border border-input bg-card px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        {...props}
      />
    </div>
  );
}

/** Those who have not read it come first. */
function Readers({ notice, onClose }: { notice: NoticeRow; onClose: () => void }) {
  const [readers, setReaders] = useState<NoticeReader[] | null | "failed">(null);
  useEffect(() => {
    let current = true;
    getNoticeReaders(notice.id)
      .catch(() => "failed" as const)
      .then((loaded) => current && setReaders(loaded));
    return () => {
      current = false;
    };
  }, [notice.id]);
  const sorted = Array.isArray(readers)
    ? readers.toSorted((a, b) => Number(a.read_at !== null) - Number(b.read_at !== null) || a.worker_code.localeCompare(b.worker_code, "en", { numeric: true }))
    : [];
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-xl font-semibold">Who has read it</DialogTitle>
          <DialogDescription>For {audience(notice)}. People who have not read it are first.</DialogDescription>
        </DialogHeader>
        {readers === null && <p role="status" className="text-muted-foreground">Loading…</p>}
        {readers === "failed" && <p role="alert">Could not load the list. Close it and try again.</p>}
        {Array.isArray(readers) && readers.length === 0 && <p className="text-muted-foreground">No active worker is on this site or package.</p>}
        <ul className="divide-y">
          {sorted.map((r) => (
            <li key={r.worker_id} className="flex items-center justify-between gap-3 py-2">
              <span>{r.worker_name} <span className="font-mono text-muted-foreground">{r.worker_code}</span></span>
              {r.read_at ? <Badge variant="outline" className={GOOD}>{formatDateTime(r.read_at)}</Badge> : <Badge variant="outline">Not yet</Badge>}
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
