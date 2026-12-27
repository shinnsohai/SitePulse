"use client";

import { CalendarClock } from "lucide-react";
import Link from "next/link";
import type { DocumentExpiry } from "@/lib/database.types";
import { daysLeft, isUrgent } from "@/lib/expiry";
import { useTranslator } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";

/** "Expires on 5 Mar 2026", with the days left once that is soon. */
export function ExpiryText({ date, today }: { date: string; today: string }) {
  const { t, date: format } = useTranslator();
  const days = daysLeft(date, today);
  if (days < 0) return t("Expired on {date}", { date: format(date) });
  if (days === 0) return t("Today is the last day");
  if (days === 1) return t("Expires tomorrow");
  return days <= 60
    ? t("Expires on {date}, {days} days left", { date: format(date), days })
    : t("Expires on {date}", { date: format(date) });
}

/** Certificates and the work permit of this worker that have expired or soon will. It never stops anyone from clocking in. */
export function ExpiryWarnings({ documents, today }: { documents: Pick<DocumentExpiry, "permit" | "expires_on">[]; today: string }) {
  const { t } = useTranslator();
  if (documents.length === 0) return null;
  const urgent = documents.some((d) => isUrgent(d.expires_on, today));
  return (
    <section aria-labelledby="expiry-title" className={cn("space-y-2 rounded-xl bg-card p-5", urgent ? "border-2 border-destructive" : "border border-caution")}>
      <h2 id="expiry-title" className="flex items-center gap-2 text-lg font-semibold">
        <CalendarClock aria-hidden className="size-5 shrink-0" /> {t("Check these certificates")}
      </h2>
      <ul className="divide-y">
        {documents.map((d) => (
          <li key={d.permit} className="py-2 text-base">
            <p className="font-semibold break-words">{d.permit ?? t("Work permit")}</p>
            <p><ExpiryText date={d.expires_on} today={today} /></p>
          </li>
        ))}
      </ul>
      <p className="text-base">{t("You can still clock in. Tell your supervisor.")}</p>
      <Link href="/worker/details" className="inline-flex min-h-12 items-center text-lg font-semibold underline underline-offset-4">
        {t("My details")}
      </Link>
    </section>
  );
}
