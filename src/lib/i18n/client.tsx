"use client";

import { createContext, useContext, useMemo } from "react";
import { createTranslator, type Language } from "@/lib/i18n/translator";

/** English, unless a provider above says otherwise. The admin pages have none. */
const Context = createContext(createTranslator("en", {}));
export const useTranslator = () => useContext(Context);

export function LanguageProvider(p: { language: Language; phrases: Record<string, string>; children: React.ReactNode }) {
  const translator = useMemo(() => createTranslator(p.language, p.phrases), [p.language, p.phrases]);
  return (
    <Context value={translator}>
      <div lang={p.language} className="flex flex-1 flex-col">{p.children}</div>
    </Context>
  );
}
