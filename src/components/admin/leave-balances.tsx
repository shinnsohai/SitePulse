"use client";

import { useState } from "react";
import { CompanyFilter } from "@/components/admin/access";
import { SHORT } from "@/components/admin/multi-select";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ofCompanies } from "@/lib/companies";
import { formatDate } from "@/lib/dates";
import type { LeaveBalance } from "@/lib/leave-balance";
import { cn } from "@/lib/utils";

export type BalanceRow = { id: string; worker_code: string; full_name: string; named_employer: string | null; payout_company: string | null; /** Null until someone enters when they started work. */ balance: LeaveBalance | null };

export function LeaveBalances({ rows, year, payroll }: { rows: BalanceRow[]; year: number; payroll: boolean }) {
  const [search, setSearch] = useState("");
  const [companies, setCompanies] = useState<string[]>([]);
  const term = search.trim().toLowerCase();
  const shown = rows.filter((w) => [w.worker_code, w.full_name].some((v) => v.toLowerCase().includes(term)) && (companies.length === 0 || ofCompanies(w, companies)));
  const undated = rows.filter((w) => !w.balance).length;
  return (
    <>
      <p className="max-w-3xl text-muted-foreground">
        What each worker has left in {year}, in working days: rest days and public holidays inside a leave do not count. Annual and urgent leave use the same days. Hospital leave includes MC.
        {undated > 0 && ` ${undated} ${undated === 1 ? "worker has" : "workers have"} no balance yet, because the day they started work is not entered. ${payroll ? "Enter it under Pay, Workers' pay." : "A Payroll admin enters it."}`}
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <Input type="search" aria-label="Find a worker" placeholder="Find name or ID" className="w-56" value={search} onChange={(e) => setSearch(e.target.value)} />
        <CompanyFilter className={SHORT} value={companies} onChange={setCompanies} />
      </div>
      <div className="rounded-xl border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Worker</TableHead><TableHead>Annual leave left</TableHead><TableHead>MC left</TableHead><TableHead>Hospital leave left</TableHead></TableRow></TableHeader>
          <TableBody>
            {shown.map(({ balance: b, ...w }) => (
              <TableRow key={w.id}>
                <TableCell><p className="font-medium">{w.full_name}</p><p className="text-muted-foreground">{w.worker_code}</p></TableCell>
                {b ? (
                  <>
                    <TableCell><Left n={b.annual.left} /><p className="text-muted-foreground">{b.annual.from ? `Can be used from ${formatDate(b.annual.from)}` : `${b.annual.taken} taken of ${b.annual.days}${b.annual.carried > 0 ? ` and ${b.annual.carried} kept from ${year - 1}` : ""}`}</p></TableCell>
                    <TableCell><Left n={b.sick.left} /><p className="text-muted-foreground">{b.sick.taken} taken of {b.sick.days}</p></TableCell>
                    <TableCell><Left n={b.hospital.left} /><p className="text-muted-foreground">{b.hospital.taken} taken of {b.hospital.days}</p></TableCell>
                  </>
                ) : <TableCell colSpan={3} className="text-muted-foreground">No start date yet</TableCell>}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {shown.length === 0 && <p className="px-5 py-8 text-center text-muted-foreground">No workers match.</p>}
      </div>
    </>
  );
}
const Left = ({ n }: { n: number }) => <p className={cn("font-medium tabular-nums", n < 0 && "text-destructive")}>{n < 0 ? `${-n} too many` : n}</p>;
