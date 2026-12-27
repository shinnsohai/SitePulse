"use client";

import { ChevronRight, Signature } from "lucide-react";
import Link from "next/link";
import { useTranslator } from "@/lib/i18n/client";

/** On the Clock page, while something waits to be signed. */
export function SignReminder({ days, month, lastMonth }: { days: number; month: string; lastMonth: boolean }) {
  const { t } = useTranslator();
  return (
    <Link href={`/worker/timecard?month=${month}`} className="flex min-h-16 items-center gap-3 rounded-xl border-2 border-foreground bg-card p-4 text-lg font-semibold">
      <Signature aria-hidden className="size-6 shrink-0" />
      <span className="flex-1">{days > 0 ? t("Days to sign on your timecard: {days}", { days }) : t(lastMonth ? "Sign your timecard of last month" : "Sign your timecard of this month")}</span>
      <ChevronRight aria-hidden className="size-6 shrink-0" />
    </Link>
  );
}
