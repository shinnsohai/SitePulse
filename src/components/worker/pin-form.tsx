"use client";

import { LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useActionState } from "react";
import { changePin } from "@/app/worker/actions";
import { SuccessCheck } from "@/components/success-check";
import type { ActionResult } from "@/lib/action-result";
import { useTranslator } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";

export function PinForm() {
  const { t, say } = useTranslator();
  const [result, action, pending] = useActionState(async (_: ActionResult | null, form: FormData): Promise<ActionResult> => {
    try {
      return await changePin(form);
    } catch {
      return { ok: false, error: "No signal. Try your new PIN at the next sign-in, or try again now." };
    }
  }, null);

  if (result?.ok) {
    return (
      <div className="space-y-5">
        <p role="status" className="flex items-center gap-3 rounded-xl border border-go bg-go/10 p-4 text-xl font-semibold">
          <SuccessCheck className="size-8" /> {t("Your PIN is changed.")}
        </p>
        <Link href="/worker" className="btn-big w-full bg-primary text-primary-foreground">{t("Continue")}</Link>
      </div>
    );
  }
  return (
    <form action={action} className="space-y-5">
      <h1 className="font-heading text-3xl font-semibold">{t("Choose your own PIN")}</h1>
      <p className="text-lg">{t("Only you should know it, so nobody can clock in for you. Use 4 to 8 numbers, but not 1234 or 0000.")}</p>
      <PinField name="current" label={t("PIN you use now")} autoComplete="current-password" />
      <PinField name="pin" label={t("New PIN")} autoComplete="new-password" />
      <PinField name="again" label={t("New PIN again")} autoComplete="new-password" />
      {result && <p role="alert" className={cn("notice-bad", pending && "is-trying")}>{say(result.error)}</p>}
      <button type="submit" disabled={pending} className="btn-big h-20 w-full bg-primary text-primary-foreground">
        {pending && <LoaderCircle aria-hidden className="animate-spin" />} {t("Save new PIN")}
      </button>
    </form>
  );
}

const PinField = ({ label, ...input }: { label: string } & React.ComponentProps<"input">) => (
  <label className="block">
    <span className="field-label">{label}</span>
    <input type="password" required inputMode="numeric" maxLength={8} className="input-big tracking-[0.4em]" {...input} />
  </label>
);
