"use client";

import { LoaderCircle } from "lucide-react";
import { useActionState, useEffect, useState } from "react";
import { loginWorker } from "@/app/worker/actions";
import { readDevice } from "@/lib/device-client";
import { fetchFaceFilesEarly } from "@/lib/face-client";
import { useTranslator } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";

export function WorkerLoginForm() {
  const { t, say } = useTranslator();
  const [error, action, pending] = useActionState(async (last: string | null, form: FormData) => {
    form.set("device", await readDevice());
    return loginWorker(last, form);
  }, null);
  // Controlled, so a wrong PIN does not make the worker retype their ID.
  const [code, setCode] = useState("");
  useEffect(() => {
    const timer = setTimeout(fetchFaceFilesEarly, 1000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <form action={action} className="space-y-5">
      <label className="block">
        <span className="field-label">{t("Worker ID")}</span>
        <input
          name="code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          required
          autoComplete="username"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          maxLength={40}
          className="input-big uppercase"
        />
      </label>
      <label className="block">
        <span className="field-label">{t("PIN")}</span>
        <input
          name="pin"
          type="password"
          required
          inputMode="numeric"
          autoComplete="current-password"
          maxLength={8}
          className="input-big tracking-[0.4em]"
        />
      </label>
      {error && <p role="alert" className={cn("notice-bad", pending && "is-trying")}>{say(error)}</p>}
      <button type="submit" disabled={pending} className="btn-big h-20 w-full bg-primary text-2xl text-primary-foreground">
        {pending && <LoaderCircle aria-hidden className="animate-spin" />} {t("Sign in")}
      </button>
      <p className="text-center text-base text-muted-foreground">{t("No ID or forgot your PIN? Ask your supervisor.")}</p>
      <p className="text-center text-base text-muted-foreground">
        {t("We save your phone type, browser and internet address when you sign in and clock, so nobody can clock in for you. We delete them after 12 months.")}
      </p>
    </form>
  );
}
