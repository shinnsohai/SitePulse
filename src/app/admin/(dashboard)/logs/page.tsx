import { Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { LogFilters } from "@/components/admin/log-filters";
import { LogList } from "@/components/admin/log-list";
import { buttonVariants } from "@/components/ui/button";
import { fetchLogs } from "@/lib/admin-log";
import { parseLogFilters } from "@/lib/admin-logs";
import { requireSuperAdmin } from "@/lib/admin-auth";
import { type SearchParams, toQuery } from "@/lib/attendance-report";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Logs" };
const PAGE = 50;

export default async function LogsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { supabase } = await requireSuperAdmin();
  const params = await searchParams;
  const before = Number(params.before) || undefined;
  const [found, admins] = await Promise.all([
    // One more, to know whether there are older ones.
    fetchLogs(supabase, parseLogFilters(params), PAGE + 1, before),
    supabase.from("admin_log_admins").select("id, name").order("name"),
  ]);
  if (admins.error) throw new Error(`Could not load the admins: ${admins.error.message}`);
  const entries = found.slice(0, PAGE);
  const query = toQuery(params, Object.keys(params).filter((key) => key !== "before")).toString();
  const button = cn(buttonVariants({ variant: "outline" }));
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Logs</h1>
        <a href={`/admin/logs/export?${query}`} className={button}><Download aria-hidden /> Export CSV</a>
      </div>
      <p className="max-w-3xl text-muted-foreground">
        What admins did, newest first. Entries are kept for 24 months, and nobody can change or delete them here. Only Super Admins see this page.
      </p>
      <LogFilters admins={admins.data} />
      <LogList entries={entries} />
      <nav aria-label="Pages" className="flex flex-wrap gap-3">
        {before && <Link href={`/admin/logs?${query}`} className={button}>Newest</Link>}
        {found.length > PAGE && <Link href={`/admin/logs?${query && `${query}&`}before=${entries[PAGE - 1].id}`} className={button}>Older</Link>}
      </nav>
    </>
  );
}
