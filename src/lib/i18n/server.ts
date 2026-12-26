import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { PHRASES } from "@/lib/i18n/phrases";
import { createTranslator, type Language, LANGUAGES } from "@/lib/i18n/translator";

export const LANGUAGE_COOKIE = "sitepulse_language";

/** Add a language here once someone who speaks it has checked every phrase. Until then workers are not offered it. */
const CHECKED: Language[] = ["en"];

/** What workers can choose. SHOW_UNCHECKED_LANGUAGES=yes adds the unchecked ones, for reviewing them. */
export const offeredLanguages = (): Language[] =>
  process.env.SHOW_UNCHECKED_LANGUAGES === "yes" ? (Object.keys(LANGUAGES) as Language[]) : CHECKED;

/** The language chosen on this phone, with its phrases. */
export const loadLanguage = cache(async () => {
  const chosen = (await cookies()).get(LANGUAGE_COOKIE)?.value;
  const language = offeredLanguages().find((l) => l === chosen) ?? "en";
  const phrases: Record<string, string> =
    language === "en" ? {} : Object.fromEntries(Object.entries(PHRASES).map(([english, p]) => [english, p[language]]));
  return { language, phrases };
});

export const getTranslator = cache(async () => {
  const { language, phrases } = await loadLanguage();
  return createTranslator(language, phrases);
});
