import "server-only";
import type { requireMoney } from "@/lib/admin-auth";
import { loadClaimSetup, loadKeptPay, loadMonthlyPay, loadReport, loadStates, loadSubSetup } from "@/lib/claims-data";
import { fetchAll } from "@/lib/fetch-all";
import type { OfficeInput, OfficePerson } from "@/lib/office-excel";
import { loadHolidays } from "@/lib/timecards";

/** Everything in the Excel file for the office. */
export async function loadOffice(db: Awaited<ReturnType<typeof requireMoney>>["supabase"], month: string, until: string): Promise<OfficeInput> {
  const [setup, subs, states] = await Promise.all([loadClaimSetup(db), loadSubSetup(db), loadStates(db, month)]);
  const approved = states.find((s) => s.kind === "pay");
  const [rows, pay, people, holidays] = await Promise.all([
    loadReport(db, month, until, setup, subs),
    approved ? loadKeptPay(db, approved.id) : loadMonthlyPay(db, month, until).then((p) => p.rows),
    fetchAll<OfficePerson>((afterId, limit) => {
      const query = db.from("workers").select("id, worker_code, full_name, trade, fin, named_employer, payout_company");
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    loadHolidays(db, `${month}-01`, until),
  ]);
  return {
    month, until, rows, pay, people, states, holidays: new Set(holidays.map((h) => h.day)),
    names: new Map([...setup.sheets.map((s) => [s.id, s.name] as const), ...subs.subs.map((s) => [s.id, s.name] as const)]),
  };
}
