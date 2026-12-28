"use client";

import { Plus } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { deleteNotice, endNotice, getNoticeReaders, saveNotice } from "@/app/admin/actions";
import { useAccess } from "@/components/admin/access";
import { GOOD } from "@/components/admin/badge-tones";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { NativeSelect } from "@/components/admin/native-select";
import { useAction } from "@/components/admin/use-action";
import { PhotoPicker, usePhotoDraft } from "@/components/photo-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import type { NoticeReader, NoticeRow } from "@/lib/database.types";
import { formatDate, formatDateTime } from "@/lib/dates";
import { LANGUAGES } from "@/lib/i18n/translator";
import { MAX_NOTICE_PHOTOS } from "@/lib/photo-limits";

type Props = { notices: NoticeRow[]; photos: Record<string, string>; sites: string[]; packages: { id: string; name: string }[]; today: string };
type Open = { name: "post" } | { name: "readers" | "end" | "edit" | "repeat" | "delete"; notice: NoticeRow } | null;

const audience = (n: NoticeRow) => n.site ?? (n.package_id ? [n.package_site, n.package_name].filter(Boolean).join(" > ") : "Everyone");

export function NoticesManager({ notices, photos, sites, packages, today }: Props) {
  const { pending, run } = useAction();
  const access = useAccess();
  // A company admin reads the notices for everyone, but changes only those for their own companies.
  const canEdit = (n: NoticeRow) => access.allCompanies || (n.companies !== null && n.companies.every((c) => access.companies.includes(c)));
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
                  For {audience(n)}{n.companies && `, only workers of ${n.companies.join(", ")}`}. Posted {formatDateTime(n.created_at)}{n.created_by_name && ` by ${n.created_by_name}`}.{" "}
                  {n.ended_at ? `Taken down ${formatDateTime(n.ended_at)}.` : n.ends_on ? `Last day ${formatDate(n.ends_on)}.` : "Shown until you take it down."}
                  {n.edited_at && ` Edited ${formatDateTime(n.edited_at)}${n.edited_by_name ? ` by ${n.edited_by_name}` : ""}.`}
                </p>
                <p className="text-muted-foreground">Languages: {["English", ...(["bn", "ta", "zh"] as const).filter((l) => n[`body_${l}`]).map((l) => LANGUAGES[l])].join(", ")}</p>
                <Photos paths={n.photos} links={photos} />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => setOpen({ name: "readers", notice: n })}>
                  Read by {n.read_count} of {n.audience_count}
                </Button>
                {canEdit(n) && <Button variant="outline" size="sm" onClick={() => setOpen({ name: "edit", notice: n })}>Edit</Button>}
                {n.is_shown ? (
                  canEdit(n) && <Button variant="outline" size="sm" onClick={() => setOpen({ name: "end", notice: n })}>Take down</Button>
                ) : (
                  <Button variant="outline" size="sm" onClick={() => setOpen({ name: "repeat", notice: n })}>Post again</Button>
                )}
                {canEdit(n) && <Button variant="outline" size="sm" onClick={() => setOpen({ name: "delete", notice: n })}>Delete</Button>}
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

      {(open?.name === "post" || open?.name === "edit" || open?.name === "repeat") && (
        <NoticeForm
          mode={open.name}
          from={open.name === "post" ? null : open.notice}
          photos={photos}
          sites={sites}
          packages={packages}
          today={today}
          pending={pending}
          onClose={close}
          onSubmit={(form) =>
            run(
              () => saveNotice(open.name === "edit" ? open.notice.id : null, form, open.name === "repeat" ? open.notice.id : null),
              open.name === "edit" ? "Changes saved" : "Notice posted",
              close,
            )
          }
        />
      )}
      {open?.name === "delete" && (
        <FormDialog
          title="Delete this notice?"
          description="It goes from your list and from workers' phones, with its photos and the record of who has read it. This cannot be undone."
          submitLabel="Delete"
          destructive
          pending={pending}
          onClose={close}
          onSubmit={() => run(() => deleteNotice(open.notice.id), "Notice deleted", close)}
        >
          <p className="break-words whitespace-pre-line">{open.notice.body}</p>
        </FormDialog>
      )}
      {open?.name === "end" && (
        <FormDialog
          title="Take this notice down?"
          description="It moves to the old notices on workers' phones. It stays in your list, with who has read it."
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

type FormProps = Pick<Props, "photos" | "sites" | "packages" | "today"> & {
  mode: "post" | "edit" | "repeat";
  from: NoticeRow | null;
  pending: boolean;
  onClose: () => void;
  onSubmit: (form: FormData) => void;
};

function NoticeForm({ mode, from, photos, sites, packages, today, pending, onClose, onSubmit }: FormProps) {
  const [saved] = useState(() => (from?.photos ?? []).map((path) => ({ path, url: photos[path] ?? null })));
  const draft = usePhotoDraft(MAX_NOTICE_PHOTOS, saved);
  const access = useAccess();
  // An edit keeps the companies it had. A new one takes them from whoever posts it.
  const companies = mode === "edit" ? from?.companies : access.allCompanies ? null : access.companies;
  return (
    <FormDialog
      title={mode === "edit" ? "Edit notice" : mode === "repeat" ? "Post again" : "Post notice"}
      description={mode === "edit" ? "If you change the words or photos, workers see it as changed and are asked to read it again." : undefined}
      submitLabel={mode === "edit" ? "Save changes" : "Post notice"}
      pending={pending}
      disabled={draft.busy}
      onClose={onClose}
      onSubmit={(_, form) => {
        draft.appendTo(form);
        onSubmit(form);
      }}
    >
      <Audience sites={sites} packages={packages} from={from} />
      <p className="text-sm text-muted-foreground">{companies ? `Only workers of ${companies.join(", ")} get it.` : "Workers of all companies get it."}</p>
      <TextArea label="Notice in English" name="body" required defaultValue={from?.body} />
      <details className="rounded-lg border p-3" open={Boolean(from?.body_bn || from?.body_ta || from?.body_zh)}>
        <summary className="cursor-pointer font-medium">Add your own translations</summary>
        <p className="my-2 text-muted-foreground">
          Optional. The app does not translate notices. Workers who use a language without a translation see the English.
        </p>
        <div className="space-y-3">
          <TextArea label="Bengali" name="body_bn" lang="bn" defaultValue={from?.body_bn ?? ""} />
          <TextArea label="Tamil" name="body_ta" lang="ta" defaultValue={from?.body_ta ?? ""} />
          <TextArea label="Chinese" name="body_zh" lang="zh" defaultValue={from?.body_zh ?? ""} />
        </div>
      </details>
      <PhotoPicker label="Photos" hint="Optional. Workers see them under the words." draft={draft} />
      <Field
        label="Last day to show it" name="ends_on" type="date" min={mode === "edit" ? undefined : today}
        defaultValue={mode === "edit" ? (from?.ends_on ?? "") : ""} hint="Leave empty to show it until you take it down."
      />
    </FormDialog>
  );
}

function Photos({ paths, links }: { paths: string[]; links: Record<string, string> }) {
  if (paths.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2 pt-1">
      {paths.map((path, i) => (
        <li key={path} className="flex size-20 items-center justify-center overflow-hidden rounded-lg border bg-muted">
          {links[path] ? (
            <a href={links[path]} target="_blank" rel="noreferrer" className="size-full">
              {/* eslint-disable-next-line @next/next/no-img-element -- a private link that expires, so it cannot be optimised */}
              <img src={links[path]} alt={`Photo ${i + 1}`} loading="lazy" className="size-full object-cover" />
            </a>
          ) : (
            <span className="p-1 text-center text-xs text-muted-foreground">Could not be loaded</span>
          )}
        </li>
      ))}
    </ul>
  );
}

function Audience({ sites, packages, from }: Pick<Props, "sites" | "packages"> & { from: NoticeRow | null }) {
  const id = useId();
  const current = !from ? "" : from.package_id ? `package:${from.package_id}` : from.site ? `site:${from.site}` : "all";
  // A site or package that has been switched off stays a choice for the notice that has it.
  const listed = !from || current === "all" || (from.site ? sites.includes(from.site) : packages.some((p) => p.id === from.package_id));
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Who is it for?</Label>
      <NativeSelect id={id} name="audience" required defaultValue={current}>
        <option value="">Choose</option>
        <option value="all">Everyone</option>
        {!listed && from && <option value={current}>{audience(from)}</option>}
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
