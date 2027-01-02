import type { ClaimMonth, CostGroupAmounts, DayMark, LeaveKind, LeaveRequest, RestDaySwap, WorkerPay } from "@/lib/database.types";
import { isRestDay, workingDaysOf } from "@/lib/leave-balance";
import { type ContractOn, currentOr, type DayKind, inForce, type PayDay } from "@/lib/pay";
import type { PaySet } from "@/lib/pay-excel";

// What each day of a worker's month is for their pay: work, a rest day, leave, a course. The money report and the monthly pay both use this.

export type MonthFacts = {
  /** Every day of the month. */
  month: string[];
  holidays: ReadonlySet<string>;
  sets: PaySet[];
  pays: WorkerPay[];
  /** What the cost groups cost. */
  groups: CostGroupAmounts[];
  joined: ReadonlyMap<string, string>;
  /** Last days of work that an admin entered. */
  lastDays: ReadonlyMap<string, string>;
  swaps: RestDaySwap[];
  /** Approved leave that touches the month. */
  leave: (Pick<LeaveRequest, "kind" | "from_date" | "to_date" | "unpaid_days"> & { worker_id: string })[];
  marks: Pick<DayMark, "worker_id" | "day" | "kind">[];
};
export type WorkerMonth = {
  days: PayDay[];
  contractOn: ContractOn;
  /** Days of approved leave. */
  away: ReadonlyMap<string, { kind: LeaveKind; paid: boolean }>;
  recorded: ReadonlyMap<string, ClaimMonth["days"][number]>;
};

export function workerMonths(facts: MonthFacts): (worker: ClaimMonth) => WorkerMonth {
  const { month, holidays } = facts;
  const sets = new Map(facts.sets.map((s) => [s.id, s]));
  const paysOf = Map.groupBy(facts.pays, (p) => p.worker_id);
  const amountsOf = Map.groupBy(facts.groups, (g) => g.group_id);
  const swapsOf = Map.groupBy(facts.swaps, (s) => s.worker_id);
  const leaveOf = Map.groupBy(facts.leave, (l) => l.worker_id);
  const markOf = new Map(facts.marks.map((m) => [`${m.worker_id} ${m.day}`, m.kind]));

  return (w) => {
    const pays = paysOf.get(w.id) ?? [];
    const recorded = new Map(w.days.map((d) => [d.day, d]));
    const swaps = (swapsOf.get(w.id) ?? []).map((s) => ({ from: s.from_day, to: s.to_day }));
    const contractOn: ContractOn = (day) => {
      const pay = inForce(pays, day);
      const set = pay && sets.get(pay.set_id);
      const version = set && currentOr(set.versions, day);
      if (!pay || !version) return undefined;
      const group = pay.group_id ? inForce(amountsOf.get(pay.group_id) ?? [], day)?.items : undefined;
      // An amount of the worker's own comes before the one of the group.
      const contract = { ...pay, rate: Number(pay.rate), min_hours: pay.min_hours === null ? null : Number(pay.min_hours), items: { ...group, ...pay.items } };
      return { contract, rules: { basis: set.basis, settings: version.settings, lines: version.lines } };
    };
    const restFacts = (day: string) => {
      const pay = inForce(pays, day);
      return { rest_day: pay?.rest_day ?? contractOn(day)?.rules.settings.rest_day ?? ("Sunday" as const), swaps };
    };
    const away = new Map<string, { kind: LeaveKind; paid: boolean }>();
    for (const l of leaveOf.get(w.id) ?? []) {
      const days = workingDaysOf(l, restFacts(l.from_date), holidays);
      days.forEach((day, i) => away.set(day, { kind: l.kind, paid: i < days.length - l.unpaid_days }));
    }

    const first = facts.joined.get(w.id) ?? "";
    // Without a last day, a worker who was switched off left after the last day seen.
    const last = facts.lastDays.get(w.id) ?? (w.is_active ? "9999" : (w.days.filter((d) => d.state !== "leave").at(-1)?.day ?? ""));
    const days = month.map((day): PayDay => {
      const kind: DayKind = isRestDay(day, restFacts(day)) ? "Rest day" : holidays.has(day) ? "Public holiday" : "Normal day";
      const r = recorded.get(day);
      const atWork = (r?.records.length ?? 0) > 0;
      const outside = !atWork && (day < first || day > last);
      const leave = away.get(day);
      const mark = atWork || outside ? undefined : markOf.get(`${w.id} ${day}`);
      return {
        day, kind, outside, mark, unsettled: r !== undefined && r.nt === null && atWork,
        hours: Number(r?.nt ?? 0) + Number(r?.ot ?? 0) + Number(r?.bonus ?? 0), other: Number(r?.other ?? 0), night: r?.records.some((x) => x.night),
        ...(outside ? { away: "unpaid" as const } : !mark && leave && { away: leave.paid ? ("paid leave" as const) : ("unpaid" as const) }),
      };
    });
    return { days, contractOn, away, recorded };
  };
}
