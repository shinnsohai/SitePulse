"use client";

import { type ReactNode, useState } from "react";
import { saveMyName, saveMySignature } from "@/app/admin/account-actions";
import { Field } from "@/components/admin/form-dialog";
import { PasswordForm } from "@/components/admin/password-form";
import { useAction } from "@/components/admin/use-action";
import { SignaturePad, type TakeSignature } from "@/components/signature-pad";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/dates";
import type { SavedSignature } from "@/lib/signatures";

type Props = { name: string; email: string; isSuper: boolean; signature: SavedSignature | null };

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="space-y-4 rounded-xl border bg-card p-5">
    <h2 className="text-lg font-semibold">{title}</h2>
    {children}
  </section>
);

export function AccountManager({ name, email, isSuper, signature }: Props) {
  const { pending, run } = useAction();
  return (
    <>
      <h1 className="font-heading text-3xl font-semibold">My account</h1>
      <div className="grid max-w-4xl items-start gap-5 lg:grid-cols-2">
        <Section title="Name">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const typed = String(new FormData(e.currentTarget).get("full_name"));
              run(() => saveMyName(typed), "Name saved");
            }}
          >
            <p className="text-sm text-muted-foreground">{email}, {isSuper ? "Super Admin" : "Admin"}</p>
            <Field label="Full name" name="full_name" required maxLength={120} defaultValue={name} hint="Workers and timecards show it beside what you decide or sign." />
            <Button type="submit" disabled={pending}>Save name</Button>
          </form>
        </Section>
        <MySignature signature={signature} />
        <Section title="Password"><PasswordForm /></Section>
      </div>
    </>
  );
}

function MySignature({ signature }: { signature: SavedSignature | null }) {
  const { pending, run } = useAction();
  const [drawing, setDrawing] = useState(false);
  const [take, setTake] = useState<TakeSignature | null>(null);
  const [cleared, setCleared] = useState(0);
  const save = () =>
    run(
      async () => {
        const picture = await take?.();
        if (!picture) return { ok: false, error: "The e-sign could not be read. Draw it again." };
        const form = new FormData();
        form.set("signature", picture, "signature.png");
        return saveMySignature(form);
      },
      "E-sign saved",
      () => setDrawing(false),
    );
  return (
    <Section title="My e-sign">
      <p className="text-sm text-muted-foreground">You draw it once. It is used only when you sign timecards as supervisor.</p>
      {drawing ? (
        <>
          <SignaturePad key={cleared} label="Box for your e-sign" onChange={(next) => setTake(() => next)} />
          <div className="flex flex-wrap gap-2">
            <Button disabled={!take || pending} onClick={save}>{pending ? "Saving…" : "Save e-sign"}</Button>
            <Button
              variant="outline" disabled={pending}
              onClick={() => {
                setCleared(cleared + 1);
                setTake(null);
              }}
            >
              Clear
            </Button>
            <Button variant="outline" disabled={pending} onClick={() => setDrawing(false)}>Cancel</Button>
          </div>
        </>
      ) : (
        <>
          {signature ? (
            <figure className="space-y-2">
              {signature.url && (
                // eslint-disable-next-line @next/next/no-img-element -- a private link that expires, so it cannot be optimised
                <img src={signature.url} alt="Your e-sign" className="h-32 w-full rounded-lg border bg-white object-contain p-3" />
              )}
              <figcaption className="text-sm text-muted-foreground">Drawn {formatDateTime(signature.created_at)}</figcaption>
            </figure>
          ) : (
            <p>You have no e-sign yet.</p>
          )}
          <Button
            variant="outline"
            onClick={() => {
              setTake(null);
              setDrawing(true);
            }}
          >
            {signature ? "Draw a new one" : "Draw my e-sign"}
          </Button>
        </>
      )}
    </Section>
  );
}
