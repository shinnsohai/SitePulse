"use client";

import { BadgeCheck, FileText, Hourglass, LoaderCircle, TriangleAlert } from "lucide-react";
import { useState, useTransition } from "react";
import { sendCertificate, startCertificateUpload, withdrawCertificate } from "@/app/worker/actions";
import { PhotoPicker, usePhotoDraft } from "@/components/photo-picker";
import { SuccessCheck } from "@/components/success-check";
import { ExpiryText } from "@/components/worker/expiry-warnings";
import { isPdf } from "@/lib/certificates";
import type { Certificate } from "@/lib/database.types";
import { isUrgent } from "@/lib/expiry";
import { useTranslator } from "@/lib/i18n/client";
import { MAX_CERTIFICATE_FILES } from "@/lib/photo-limits";
import type { CertificateInput } from "@/lib/validation";
import { cn } from "@/lib/utils";

export type MyCertificate = Pick<Certificate, "id" | "status" | "expires_on" | "no_expiry" | "decision_note"> & {
  name: string;
  files: { path: string; url: string | null }[];
};
type Props = {
  /** Held now, waiting for a check, or not accepted. */
  certificates: MyCertificate[];
  /** What a worker can send. */
  choices: { id: string; name: string }[];
  today: string;
};

export function MyCertificates({ certificates, choices, today }: Props) {
  const { t } = useTranslator();
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  return (
    <section aria-labelledby="certificates-title" className="space-y-4 rounded-xl border bg-card p-5">
      <h2 id="certificates-title" className="flex items-center gap-2 text-xl font-semibold">
        <BadgeCheck aria-hidden className="size-6 shrink-0" /> {t("Certificates")}
      </h2>
      {certificates.length === 0 && <p className="text-lg text-muted-foreground">{t("Not recorded")}</p>}
      <ul className="divide-y">{certificates.map((c) => <Item key={c.id} certificate={c} today={today} />)}</ul>
      {sent && (
        <p role="status" className="flex items-center gap-3 rounded-xl border border-go bg-go/10 p-4 text-lg font-semibold">
          <SuccessCheck className="size-6" /> {t("Certificate sent. Your supervisor will check it.")}
        </p>
      )}
      {sending ? (
        <SendForm
          choices={choices}
          onClose={(done) => {
            setSending(false);
            setSent(done);
          }}
        />
      ) : (
        choices.length > 0 && (
          <button
            type="button" className="btn-big w-full border-2 border-input bg-card"
            onClick={() => {
              setSent(false);
              setSending(true);
            }}
          >
            {t("Send a certificate")}
          </button>
        )
      )}
    </section>
  );
}

function Item({ certificate: c, today }: { certificate: MyCertificate; today: string }) {
  const { t, say } = useTranslator();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <li className="space-y-2 py-4 text-lg first:pt-0">
      <h3 className="font-semibold break-words">{c.name}</h3>
      {c.status === "Waiting" && <p className="flex items-center gap-2 font-semibold"><Hourglass aria-hidden className="size-5 shrink-0" /> {t("Waiting for check")}</p>}
      {c.status === "Rejected" && (
        <>
          <p className="flex items-center gap-2 font-semibold text-destructive"><TriangleAlert aria-hidden className="size-5 shrink-0" /> {t("Not accepted")}</p>
          {c.decision_note && <p className="break-words"><strong className="font-semibold">{t("Answer:")}</strong> {c.decision_note}</p>}
        </>
      )}
      <p className={cn("text-base", c.status === "Accepted" && c.expires_on && isUrgent(c.expires_on, today) && "font-semibold text-destructive")}>
        {c.no_expiry ? t("No expiry") : c.expires_on ? <ExpiryText date={c.expires_on} today={today} /> : t("Expiry date not recorded")}
      </p>
      {c.files.length > 0 && (
        <ul className="grid grid-cols-3 gap-3">
          {c.files.map(({ path, url }, i) => (
            <li key={path} className="flex aspect-square items-center justify-center overflow-hidden rounded-lg border bg-muted">
              <a href={url ?? undefined} target="_blank" rel="noreferrer" className="flex size-full items-center justify-center">
                {isPdf(path) ? (
                  <span className="flex flex-col items-center gap-1 text-base font-semibold"><FileText aria-hidden className="size-8" /> PDF</span>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- a private link that expires, so it cannot be optimised
                  url && <img src={url} alt={t("Photo {n}", { n: i + 1 })} loading="lazy" className="size-full object-cover" />
                )}
              </a>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="notice-bad">{say(error)}</p>}
      {c.status === "Waiting" && (
        <button
          type="button" disabled={pending}
          className="block min-h-12 font-semibold underline underline-offset-4 disabled:opacity-50"
          onClick={() =>
            start(async () => {
              const result = await withdrawCertificate(c.id).catch(() => ({ ok: false as const, error: "No signal. Try again." }));
              setError(result.ok ? null : result.error);
            })
          }
        >
          {t("Take it back")}
        </button>
      )}
    </li>
  );
}

function SendForm({ choices, onClose }: { choices: Props["choices"]; onClose: (sent: boolean) => void }) {
  const { t, say } = useTranslator();
  const [expiry, setExpiry] = useState<CertificateInput["expiry"] | "">("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const draft = usePhotoDraft(MAX_CERTIFICATE_FILES, [], { pdf: true });
  return (
    <form
      aria-label={t("Send a certificate")}
      className="space-y-5 border-t pt-5"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        if (draft.photos.length === 0 || !expiry) return setError("Add a photo or PDF of the certificate.");
        setError(null);
        start(async () => {
          try {
            const files = await draft.upload(startCertificateUpload);
            const result = files.ok
              ? await sendCertificate({ permit_id: String(form.get("permit_id")), files: files.data, expiry, expires_on: String(form.get("expires_on") ?? "") })
              : files;
            if (result.ok) onClose(true);
            else setError(result.error);
          } catch {
            setError("No signal. Refresh the page to see if it was sent.");
          }
        });
      }}
    >
      <label className="block">
        <span className="field-label">{t("Which certificate?")}</span>
        <select name="permit_id" required className="select-big" defaultValue="">
          <option value="">{t("Choose certificate")}</option>
          {choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <PhotoPicker large label={t("Photos or PDF of the certificate")} hint={t("Show the whole page, with the name and dates.")} draft={draft} />
      <label className="block">
        <span className="field-label">{t("Does it have an expiry date?")}</span>
        <select required className="select-big" value={expiry} onChange={(e) => setExpiry(e.target.value as typeof expiry)}>
          <option value="">{t("Choose one")}</option>
          <option value="date">{t("Yes, there is a date")}</option>
          <option value="none">{t("No, it does not expire")}</option>
          <option value="unknown">{t("I do not know")}</option>
        </select>
      </label>
      {expiry === "date" && (
        <label className="block">
          <span className="field-label">{t("Expiry date")}</span>
          <input type="date" name="expires_on" required className="input-big" />
        </label>
      )}
      {error && <p role="alert" className="notice-bad">{say(error)}</p>}
      <button type="submit" disabled={pending || draft.busy} className="btn-big w-full bg-primary text-primary-foreground">
        {pending && <LoaderCircle aria-hidden className="animate-spin" />} {t("Send")}
      </button>
      <button type="button" disabled={pending} className="btn-big w-full border border-input bg-card" onClick={() => onClose(false)}>{t("Back")}</button>
    </form>
  );
}
