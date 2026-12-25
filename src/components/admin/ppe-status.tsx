import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { PpeReportRow } from "@/lib/database.types";
import { formatDateTime } from "@/lib/dates";
import { summarisePpe } from "@/lib/ppe-summary";
import { cn } from "@/lib/utils";

const REPORTS_SHOWN = 5;
const LINK = "rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring";

/** `rows` is the PPE held now by the active workers counted in `workers`. */
export function PpeStatus({ rows, workers, trades }: { rows: PpeReportRow[]; workers: number; trades: string[] }) {
  const s = summarisePpe(rows, workers);
  const reports = rows
    .filter((r) => r.status === "Damaged")
    .sort((a, b) => (b.damage_reported_at ?? "").localeCompare(a.damage_reported_at ?? ""));
  // The same workers that are counted here.
  const href = (path: string, params: [string, string][]) =>
    `${path}?${new URLSearchParams([...params, ...trades.map((t): [string, string] => ["trade", t])])}`;
  const ppe = (show: string, item?: string) =>
    href("/admin/ppe", [["show", show], ["workers", "active"], ...(item ? [["item", item] as [string, string]] : [])]);
  const figures = [
    { label: "In use", value: s.inUse, href: ppe("in-use") },
    { label: "Damage reported", value: s.damaged, href: ppe("damaged"), alert: s.damaged > 0 },
    { label: "No proof photo", value: s.withoutPhoto, href: ppe("no-photo") },
    { label: "Workers without PPE", value: s.workersWithout, href: href("/admin/workers", [["show", "noPpe"]]) },
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg font-semibold">PPE status</CardTitle>
        <p className="text-muted-foreground">What active workers hold right now. Only the Trade filter applies here.</p>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {figures.map((f) => (
            <Link
              key={f.label}
              href={f.href}
              className={cn(
                "rounded-lg border p-3 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring",
                f.alert && "border-destructive",
              )}
            >
              <p className="font-medium">{f.label}</p>
              <p className="font-heading text-3xl font-semibold">{f.value}</p>
            </Link>
          ))}
        </div>
        {rows.length > 0 && (
          <div className="grid items-start gap-5 lg:grid-cols-2">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>PPE</TableHead>
                  <TableHead className="text-right">In use</TableHead>
                  <TableHead className="text-right">Damaged</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {s.byItem.map((i) => (
                  <TableRow key={i.name}>
                    <TableCell><Link href={ppe("current", i.name)} className={LINK}>{i.name}</Link></TableCell>
                    <TableCell className="text-right tabular-nums"><Link href={ppe("in-use", i.name)} className={LINK}>{i.inUse}</Link></TableCell>
                    <TableCell className={cn("text-right tabular-nums", i.damaged > 0 && "font-semibold text-destructive")}>
                      <Link href={ppe("damaged", i.name)} className={LINK}>{i.damaged}</Link>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <section aria-label="Latest damage reports" className="space-y-2">
              <h3 className="font-semibold">Latest damage reports</h3>
              {reports.length === 0 && <p className="text-muted-foreground">None waiting.</p>}
              <ul className="divide-y">
                {reports.slice(0, REPORTS_SHOWN).map((r) => (
                  <li key={r.id} className="py-2">
                    <Link
                      href={`/admin/ppe?show=damaged&q=${encodeURIComponent(r.worker_code)}`}
                      className="font-medium underline-offset-4 hover:underline"
                    >
                      {r.worker_name}: {r.item_name}
                      {r.sub_item_name && `, ${r.sub_item_name}`}
                    </Link>
                    <p className="line-clamp-2 break-words">{r.damage_note}</p>
                    {r.damage_reported_at && (
                      <p className="text-xs text-muted-foreground">{formatDateTime(r.damage_reported_at)}</p>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
