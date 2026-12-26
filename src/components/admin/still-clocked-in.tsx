import { AlarmClock, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { recordsHref } from "@/lib/attendance-report";
import type { StillClockedIn } from "@/lib/database.types";
import { formatDateTime, formatTime, sgDate } from "@/lib/dates";

type Props = { people: StillClockedIn[]; total: number; jobRanAt: string | null; jobIsLate: boolean };

/** Workers who clocked in over 12 hours ago, longest first. `people` is the first of `total`. */
export function StillClockedInList({ people, total, jobRanAt, jobIsLate }: Props) {
  if (total === 0 && !jobIsLate) return null;
  const when = (iso: string) => (sgDate(new Date(iso)) === sgDate(new Date()) ? formatTime(iso) : formatDateTime(iso));
  return (
    <Card role="region" aria-label="Still clocked in">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg font-semibold">
          <AlarmClock aria-hidden className="size-5" /> Clocked in for over 12 hours: {total}
        </CardTitle>
        {total > 0 && <p className="text-muted-foreground">After 16 hours the record is marked as a missed clock-out.</p>}
      </CardHeader>
      <CardContent className="space-y-3">
        {jobIsLate && (
          <p className="flex items-start gap-2">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
            <span>
              Reminders to workers&apos; phones are not running.{" "}
              {jobRanAt ? `They last ran ${formatDateTime(jobRanAt)}.` : "They have never run."} Old leave photos are not deleted until they do.
              See &quot;Turn on reminders&quot; in the README.
            </span>
          </p>
        )}
        {total > 0 && (
          <ul className="max-h-80 divide-y overflow-y-auto">
            {people.map((p) => (
              <li key={p.log_id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
                <div className="min-w-0">
                  <Link
                    href={recordsHref("", { from: p.attendance_date, to: p.attendance_date, q: p.worker_code })}
                    className="font-medium underline-offset-4 hover:underline"
                  >
                    {p.worker_name} ({p.worker_code})
                  </Link>
                  <p className="text-muted-foreground">Since {when(p.clock_in_at)}. {p.package_name}, {p.sub_package_name}</p>
                </div>
                <p className="text-muted-foreground">{p.reminded_at ? `Reminded at ${when(p.reminded_at)}` : "No reminder sent"}</p>
              </li>
            ))}
          </ul>
        )}
        {total > people.length && <p className="text-muted-foreground">Showing {people.length} of {total}.</p>}
      </CardContent>
    </Card>
  );
}
