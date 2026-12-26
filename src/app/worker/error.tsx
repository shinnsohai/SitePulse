"use client";

import { useTranslator } from "@/lib/i18n/client";

export default function WorkerErrorPage({ retry }: { error: unknown; retry: () => void }) {
  const { t } = useTranslator();
  return (
    <main className="mx-auto w-full max-w-md space-y-5 px-5 py-16 text-center">
      <h1 className="font-heading text-3xl font-semibold">{t("This page could not load")}</h1>
      <p className="text-lg">{t("Check your connection, then try again.")}</p>
      <button type="button" className="btn-big w-full bg-primary text-primary-foreground" onClick={() => retry()}>
        {t("Try again")}
      </button>
    </main>
  );
}
