"use client";

import { Languages } from "lucide-react";
import { usePathname } from "next/navigation";
import { useFormStatus } from "react-dom";
import { chooseLanguage } from "@/app/worker/actions";
import { useTranslator } from "@/lib/i18n/client";
import { type Language, LANGUAGE_CODES, LANGUAGES, ON_TRIAL } from "@/lib/i18n/translator";
import { cn } from "@/lib/utils";

type Props = {
  /** Under every page, except My details, which has its own. */
  footer?: boolean;
  /** Bigger buttons, which say which languages are on trial. */
  large?: boolean;
};

export function LanguagePicker({ footer, large }: Props) {
  const { language, t } = useTranslator();
  const pathname = usePathname();
  if (footer && pathname === "/worker/details") return null;
  return (
    <form
      action={chooseLanguage}
      role="group"
      aria-label={t("Language")}
      className={large ? "grid grid-cols-2 gap-3" : "flex w-full items-center gap-1.5"}
    >
      {!large && <Languages aria-hidden className="size-6 shrink-0 text-muted-foreground" />}
      {LANGUAGE_CODES.map((l) => <Choice key={l} language={l} current={l === language} large={large} />)}
    </form>
  );
}

function Choice({ language, current, large }: { language: Language; current: boolean; large?: boolean }) {
  const { t } = useTranslator();
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      name="language"
      value={language}
      aria-pressed={current}
      disabled={pending}
      className={cn(
        "flex flex-1 flex-col items-center justify-center font-semibold whitespace-nowrap disabled:opacity-50",
        large ? "min-h-16 rounded-xl px-2 text-lg" : "h-12 rounded-full px-1 text-base",
        current ? "bg-primary text-primary-foreground" : "border border-input",
      )}
    >
      <span lang={language}>{LANGUAGES[language]}</span>
      {large && ON_TRIAL.includes(language) && <span className="text-sm font-normal">{t("Trial")}</span>}
    </button>
  );
}
