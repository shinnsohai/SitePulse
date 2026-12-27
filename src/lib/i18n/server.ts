import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { PHRASES } from "@/lib/i18n/phrases";
import { createTranslator, LANGUAGE_CODES } from "@/lib/i18n/translator";

export const LANGUAGE_COOKIE = "sitepulse_language";

/** The language chosen on this phone, with its phrases. */
export const loadLanguage = cache(async () => {
  const chosen = (await cookies()).get(LANGUAGE_COOKIE)?.value;
  const language = LANGUAGE_CODES.find((l) => l === chosen) ?? "en";
  const phrases: Record<string, string> =
    language === "en" ? {} : Object.fromEntries(Object.entries(PHRASES).map(([english, p]) => [english, p[language]]));
  return { language, phrases };
});

export const getTranslator = cache(async () => {
  const { language, phrases } = await loadLanguage();
  return createTranslator(language, phrases);
});
