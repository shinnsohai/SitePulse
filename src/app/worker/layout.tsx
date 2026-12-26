import { LanguageProvider } from "@/lib/i18n/client";
import { loadLanguage } from "@/lib/i18n/server";

export default async function WorkerLanguageLayout({ children }: { children: React.ReactNode }) {
  return <LanguageProvider {...await loadLanguage()}>{children}</LanguageProvider>;
}
