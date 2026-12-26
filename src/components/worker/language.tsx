"use client";

import { Languages } from "lucide-react";
import { useFormStatus } from "react-dom";
import { chooseLanguage } from "@/app/worker/actions";
import { useTranslator } from "@/lib/i18n/client";
import { type Language, LANGUAGES } from "@/lib/i18n/translator";
import { cn } from "@/lib/utils";

export function LanguagePicker({ offered }: { offered: Language[] }) {
  const { language, t } = useTranslator();
  if (offered.length < 2) return null;
  return (
    <form action={chooseLanguage} role="group" aria-label={t("Language")} className="flex w-full items-center gap-1.5">
      <Languages aria-hidden className="size-6 shrink-0 text-muted-foreground" />
      {offered.map((l) => <Choice key={l} language={l} current={l === language} />)}
    </form>
  );
}

function Choice({ language, current }: { language: Language; current: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      name="language"
      value={language}
      lang={language}
      aria-pressed={current}
      disabled={pending}
      className={cn(
        "flex h-12 flex-1 items-center justify-center rounded-full px-1 text-base font-semibold whitespace-nowrap disabled:opacity-50",
        current ? "bg-primary text-primary-foreground" : "border border-input",
      )}
    >
      {LANGUAGES[language]}
    </button>
  );
}
