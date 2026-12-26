"use client";

import { MessageSquareWarning } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { resolveDetailReport } from "@/app/admin/actions";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { DetailReportRow } from "@/lib/database.types";
import { formatDateTime } from "@/lib/dates";

/** Workers who say that something in their details is wrong, oldest first. `reports` is the first of `total`. */
export function DetailReports({ reports, total }: { reports: DetailReportRow[]; total: number }) {
  const { pending, run } = useAction();
  const [closing, setClosing] = useState<DetailReportRow | null>(null);
  if (total === 0) return null;
  return (
    <Card role="region" aria-label="Wrong details">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg font-semibold">
          <MessageSquareWarning aria-hidden className="size-5" /> Workers who say their details are wrong: {total}
        </CardTitle>
        <p className="text-muted-foreground">Correct the worker first, then close the report.</p>
      </CardHeader>
      <CardContent>
        <ul className="max-h-80 divide-y overflow-y-auto">
          {reports.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
              <div className="min-w-0">
                <Link href={`/admin/workers?q=${encodeURIComponent(r.worker_code)}`} className="font-medium underline-offset-4 hover:underline">
                  {r.worker_name} ({r.worker_code})
                </Link>
                <p className="break-words">{r.note}</p>
                <p className="text-muted-foreground">{formatDateTime(r.created_at)}</p>
              </div>
              <Button variant="outline" size="sm" aria-label={`Close the report of ${r.worker_name}`} onClick={() => setClosing(r)}>
                Close
              </Button>
            </li>
          ))}
        </ul>
        {total > reports.length && <p className="pt-3 text-muted-foreground">Showing {reports.length} of {total}.</p>}
      </CardContent>
      {closing && (
        <FormDialog
          title={`Close the report of ${closing.worker_name}?`}
          description={closing.note}
          submitLabel="Close report"
          pending={pending}
          onClose={() => setClosing(null)}
          onSubmit={(v) => run(() => resolveDetailReport(closing.id, v.reply), "Report closed", () => setClosing(null))}
        >
          <Field label="Answer to the worker" name="reply" maxLength={300} hint="Optional. The worker sees it under My details." />
        </FormDialog>
      )}
    </Card>
  );
}
