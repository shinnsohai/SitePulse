import { CalendarClock } from "lucide-react";
import Link from "next/link";
import { BAD } from "@/components/admin/badge-tones";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { DocumentExpiry } from "@/lib/database.types";
import { formatDate } from "@/lib/dates";
import { daysLeft, expiryStep, WARN_DAYS } from "@/lib/expiry";

const plural = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** How long is left, once a date is within the warning time. */
export function ExpiryBadge({ date, today }: { date: string; today: string }) {
  const step = expiryStep(date, today);
  if (step === null) return null;
  const days = daysLeft(date, today);
  return (
    <Badge variant="outline" className={step === 60 ? undefined : BAD}>
      {days < 0 ? `Expired ${plural(-days)} ago` : days === 0 ? "Last day today" : `${plural(days)} left`}
    </Badge>
  );
}

/** Certificates and work permits of active workers that have expired or soon will, soonest first. */
export function ExpiringDocuments({ documents, total, today }: { documents: DocumentExpiry[]; total: number; today: string }) {
  if (total === 0) return null;
  return (
    <Card role="region" aria-label="Expiry dates">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg font-semibold">
          <CalendarClock aria-hidden className="size-5" /> Expired or expiring within {WARN_DAYS} days: {total}
        </CardTitle>
        <p className="text-muted-foreground">
          The worker sees this too, and can still clock in. Add the renewed certificate, or the new work permit date on the worker, to clear it.
        </p>
      </CardHeader>
      <CardContent>
        <ul className="max-h-80 divide-y overflow-y-auto">
          {documents.map((d) => (
            <li key={`${d.worker_id} ${d.permit}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
              <div className="min-w-0">
                <Link href={d.permit ? `/admin/certificates?${new URLSearchParams({ q: d.worker_code, certificate: d.permit })}` : `/admin/workers?q=${encodeURIComponent(d.worker_code)}`} className="font-medium underline-offset-4 hover:underline">
                  {d.worker_name} ({d.worker_code})
                </Link>
                <p className="text-muted-foreground">{d.permit ?? "Work permit"}, {formatDate(d.expires_on)}</p>
              </div>
              <ExpiryBadge date={d.expires_on} today={today} />
            </li>
          ))}
        </ul>
        {total > documents.length && <p className="pt-3 text-muted-foreground">Showing {documents.length} of {total}.</p>}
      </CardContent>
    </Card>
  );
}
