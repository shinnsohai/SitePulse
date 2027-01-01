import { OfflineKeeper } from "@/components/worker/offline-keeper";
import { LanguageProvider } from "@/lib/i18n/client";
import { loadLanguage } from "@/lib/i18n/server";

export default async function WorkerLanguageLayout({ children }: { children: React.ReactNode }) {
  const chosen = await loadLanguage();
  return (
    <LanguageProvider {...chosen}>
      {/* The kept page has its language in it, and its files change with each release. */}
      <OfflineKeeper version={`${process.env.VERCEL_GIT_COMMIT_SHA ?? "local"}-${chosen.language}`} />
      {children}
    </LanguageProvider>
  );
}
