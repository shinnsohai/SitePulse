import type { Metadata } from "next";
import Link from "next/link";
import { LeaveList } from "@/components/admin/leave";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { requireAdmin } from "@/lib/admin-auth";
import { parseFilters, type SearchParams } from "@/lib/attendance-report";
import type { LeaveRow } from "@/lib/database.types";
import { sgDate } from "@/lib/dates";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Leave" };

const SHOWN = 100;

export default async function LeavePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { supabase } = await requireAdmin();
  const { search } = parseFilters(await searchParams);
  const today = sgDate(new Date());
  const list = () => {
    const query = supabase.from("leave_report").select("*", { count: "exact" });
    return search ? query.or(["worker_name", "worker_code"].map((c) => `${c}.ilike.*${search}*`).join(",")) : query;
  };
  const [pending, next, now, earlier] = await Promise.all([
    list().eq("status", "Pending").order("created_at").limit(SHOWN),
    list().eq("status", "Approved").gt("from_date", today).order("from_date").limit(SHOWN),
    list().eq("status", "Approved").lte("from_date", today).gte("to_date", today).order("to_date").limit(SHOWN),
    list().in("status", ["Approved", "Rejected", "Cancelled"]).or(`to_date.lt.${today},status.neq.Approved`).order("from_date", { ascending: false }).limit(SHOWN),
  ]);
  const error = pending.error ?? next.error ?? now.error ?? earlier.error;
  if (error) throw new Error(`Could not load leave: ${error.message}`);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Leave</h1>
        <form className="flex flex-wrap items-center gap-2" role="search">
          <Input type="search" name="q" aria-label="Find a worker" placeholder="Name or Worker ID" defaultValue={search} className="h-10 w-56" />
          <Button type="submit" variant="outline">Search</Button>
          {search && <Link href="/admin/leave" className={cn(buttonVariants({ variant: "ghost" }))}>Clear</Link>}
        </form>
      </div>
      <p className="text-muted-foreground">
        Workers send requests from their phones. Approved leave shows on their calendar and on the attendance dashboard. It never stops anyone from clocking in.
      </p>
      <Section title="To decide" rows={pending.data ?? []} total={pending.count ?? 0} empty="Nothing waits for a decision." />
      <Section title="Away today" rows={now.data ?? []} total={now.count ?? 0} empty="Nobody is on approved leave today." />
      <Section title="Coming up" rows={next.data ?? []} total={next.count ?? 0} empty="No approved leave is coming up." />
      <Section title="Past, rejected and cancelled" rows={earlier.data ?? []} total={earlier.count ?? 0} empty="Nothing yet." />
    </>
  );
}

function Section({ title, rows, total, empty }: { title: string; rows: LeaveRow[]; total: number; empty: string }) {
  return (
    <Card role="region" aria-label={title}>
      <CardHeader><CardTitle className="text-lg font-semibold">{title}: {total}</CardTitle></CardHeader>
      <CardContent>
        {rows.length > 0 ? <LeaveList requests={rows} /> : <p className="text-muted-foreground">{empty}</p>}
        {total > rows.length && <p className="pt-3 text-muted-foreground">Showing {rows.length} of {total}. Search for a worker to see theirs.</p>}
      </CardContent>
    </Card>
  );
}
