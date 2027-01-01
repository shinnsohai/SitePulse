"use client";

import { LoaderCircle } from "lucide-react";
import { useActionState, useEffect, useState } from "react";
import { loginKiosk } from "@/app/worker/kiosk/actions";
import { readDevice } from "@/lib/device-client";
import { fetchFaceFilesEarly } from "@/lib/face-client";
import { useTranslator } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";

export function KioskLoginForm() {
  const { t, say } = useTranslator();
  const [error, action, pending] = useActionState(async (last: string | null, form: FormData) => {
    form.set("device", await readDevice());
    return loginKiosk(last, form);
  }, null);
  const [code, setCode] = useState("");
  useEffect(() => {
    const timer = setTimeout(fetchFaceFilesEarly, 1000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <form action={action} className="space-y-5">
      <label className="block">
        <span className="field-label">{t("Kiosk ID")}</span>
        <input
          name="code" value={code} onChange={(e) => setCode(e.target.value)} required maxLength={30}
          autoComplete="username" autoCapitalize="characters" autoCorrect="off" spellCheck={false} className="input-big uppercase"
        />
      </label>
      <label className="block">
        <span className="field-label">{t("Password")}</span>
        <input name="password" type="password" required maxLength={72} autoComplete="current-password" className="input-big" />
      </label>
      {error && <p role="alert" className={cn("notice-bad", pending && "is-trying")}>{say(error)}</p>}
      <button type="submit" disabled={pending} className="btn-big h-20 w-full bg-brand-navy text-2xl text-white">
        {pending && <LoaderCircle aria-hidden className="animate-spin" />} {t("Sign in")}
      </button>
      <p className="text-center text-base text-muted-foreground">{t("An admin gives you the Kiosk ID and password.")}</p>
    </form>
  );
}
