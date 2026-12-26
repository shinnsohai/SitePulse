"use client";

import { PageLoading } from "@/components/page-loading";
import { useTranslator } from "@/lib/i18n/client";

export default function WorkerLoading() {
  return <PageLoading label={useTranslator().t("Loading…")} />;
}
