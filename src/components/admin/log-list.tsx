import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { actionWords, type LogLine, logLine, logSubject } from "@/lib/admin-logs";
import type { AdminLog } from "@/lib/database.types";
import { formatDateTime } from "@/lib/dates";

export function LogList({ entries }: { entries: AdminLog[] }) {
  if (entries.length === 0) return <p className="rounded-xl border bg-card py-12 text-center text-muted-foreground">Nothing here yet.</p>;
  return (
    <ol className="divide-y rounded-xl border bg-card">
      {entries.map((e) => {
        const lines = e.items.map((item) => logLine(e.action, item));
        return (
          <li key={e.id} className="grid gap-x-6 gap-y-1 px-5 py-4 md:grid-cols-[11rem_12rem_1fr]">
            <time dateTime={e.at} className="text-sm text-muted-foreground tabular-nums">{formatDateTime(e.at)}</time>
            <p className="min-w-0 text-sm break-words">
              {e.automatic ? <Badge variant="secondary">{e.admin_name}</Badge> : e.admin_name}
            </p>
            <div className="min-w-0 space-y-1">
              <p className="font-medium">
                {actionWords(e.action)}{e.times > 1 && ` (${e.times} times)`}
              </p>
              {lines.length === 1 && <Line {...lines[0]} />}
              {lines.length > 1 && (
                <details className="group">
                  <summary className="inline-flex min-h-8 cursor-pointer list-none items-center gap-1 rounded-md text-sm underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                    {logSubject(e.items)} <ChevronDown aria-hidden className="size-4 transition-transform group-open:rotate-180" />
                  </summary>
                  <ul className="mt-1 max-h-96 divide-y overflow-y-auto rounded-lg border px-3">
                    {lines.map((line, i) => <li key={i} className="py-2"><Line {...line} /></li>)}
                  </ul>
                </details>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function Line({ who, href, did, facts, reason }: LogLine) {
  return (
    <div className="space-y-0.5 text-sm break-words">
      <p>
        {href ? <Link href={href} className="underline underline-offset-4">{who}</Link> : who}
        {did && <span className="text-muted-foreground"> · {did}</span>}
      </p>
      {facts.map((fact) => <p key={fact} className="text-muted-foreground">{fact}</p>)}
      {reason && <p>Reason: {reason}</p>}
    </div>
  );
}
