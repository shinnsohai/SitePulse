import type { DayMark, PayItem, PayLine, PaySettings, PayVersion, Weekday, WorkerPay } from "@/lib/database.types";
import { addDays } from "@/lib/dates";

// How hours become pay. Everything an admin can choose is in the rules; nothing here is a rate.

export const WHENS = ["Normal day", "Rest day", "Public holiday", "Any day worked", "Night shift"] as const;
export const OWN_RATES = ["OT", "Bonus", "Rest day", "Public holiday"] as const;
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const PAYS = { times: "times the worker's rate", hour: "$ an hour", day: "$ a day" } as const;
export const UNITS = { month: "a month", day: "a day worked", hour: "an hour worked", rate: "hours of the worker's rate, each day worked" } as const;
export const UNPAID = {
  "working days": "Salary × paid days ÷ working days of the month (MOM's method)",
  "26 days": "Salary ÷ 26 for each unpaid day",
  "calendar days": "Salary ÷ calendar days of the month for each unpaid day",
} as const;
/** The first month with timecards, and so with pay. */
export const FIRST_PAY_DAY = "2026-12-01";

const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const money = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-SG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (n: number) => String(Math.round(n * 100) / 100);

/** What is in force on a day: the last one that has started. */
export const inForce = <T extends { from_date: string }>(list: T[], day: string): T | undefined =>
  list.filter((x) => x.from_date <= day).sort((a, b) => b.from_date.localeCompare(a.from_date))[0];
/** For the screens, which also show what has not started: what is in force, or else the first to come. */
export const currentOr = <T extends { from_date: string }>(list: T[], day: string): T | undefined =>
  inForce(list, day) ?? [...list].sort((a, b) => a.from_date.localeCompare(b.from_date))[0];

/** "1.5x" or "24.50", the way a worker's own rate is written. Null when it is neither. */
export function readOwnRate(typed: string): { times: number } | { dollars: number } | null {
  const [, value, x] = typed.trim().replace(/^\$\s*/, "").match(/^(\d{1,5}(?:\.\d{1,4})?)\s*([x×]?)$/i) ?? [];
  if (!value || Number(value) <= 0) return null;
  return x ? { times: Number(value) } : { dollars: Number(value) };
}

/** Dollars an hour. For a salary it is the basic hourly rate of the Ministry of Manpower. */
export const hourlyRate = (basis: "hour" | "month", rate: number, s: Pick<PaySettings, "week_hours">) => (basis === "hour" ? rate : (12 * rate) / (52 * s.week_hours));
/** One day's pay, which the "never less than" of a rule counts in. */
export const dayRate = (basis: "hour" | "month", rate: number, s: Pick<PaySettings, "day_hours" | "days_per_week">) =>
  basis === "hour" ? rate * s.day_hours : (12 * rate) / (52 * s.days_per_week);

export type DayKind = "Normal day" | "Rest day" | "Public holiday";
export type PayDay = {
  /** YYYY-MM-DD */
  day: string;
  kind: DayKind;
  hours: number;
  night?: boolean;
  /** Not at work, or for part of a month not in the job. */
  away?: "paid leave" | "unpaid";
  /** A day without work that is paid as a normal day, whatever the rules say about leave. */
  mark?: DayMark["kind"];
  /** Hours added or taken off by an admin, at the normal rate. */
  other?: number;
  /** At work, but the hours are not known yet. */
  unsettled?: boolean;
  /** Before the worker started, or after they left. */
  outside?: boolean;
};
export type PayRow = { name: string; /** "22 days × $20.00" */ sum: string; amount: number };
export type Contract = Pick<WorkerPay, "rate" | "own" | "items"> & { min_hours?: number | null };
export type Rules = { basis: "hour" | "month" } & Pick<PayVersion, "settings" | "lines">;

export const isSaturday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() === 6;
/** The normal hours of a day, which are fewer on a Saturday when the rules say so. */
const normalHours = (s: PaySettings, day: string) => (isSaturday(day) && s.saturday_hours ? Math.min(s.saturday_hours, s.day_hours) : s.day_hours);
/** On a day with fewer normal hours, the rule that starts after the normal hours starts earlier. The later ones, such as over 10 hours, stay. */
function inBand(l: PayLine, hours: number, d: Pick<PayDay, "day" | "kind">, s: PaySettings): number {
  const normal = l.when === "Normal day" ? normalHours(s, d.day) : s.day_hours;
  const from = l.from === s.day_hours ? normal : l.from < s.day_hours ? Math.min(l.from, normal) : l.from;
  const to = l.to === null ? Infinity : l.to <= s.day_hours ? Math.min(l.to, normal) : l.to;
  return Math.max(0, Math.min(hours, to) - from);
}
/** Dollars an hour for a rule that pays by the hour. */
function lineRate(l: PayLine, own: WorkerPay["own"], hour: number): number {
  const mine = l.own && own[l.own] ? readOwnRate(own[l.own]!) : null;
  if (mine) return "times" in mine ? mine.times * hour : mine.dollars;
  return l.pays === "times" ? l.value * hour : l.value;
}

/** The pay for the work of one day, rule by rule. */
function dayLines(rules: Rules, c: Contract, d: PayDay) {
  const hour = hourlyRate(rules.basis, c.rate, rules.settings);
  const found = rules.lines.flatMap((l) => {
    const applies = l.when === "Any day worked" || (l.when === "Night shift" ? d.night : l.when === d.kind);
    const hours = applies && d.hours > 0 ? inBand(l, d.hours, d, rules.settings) : 0;
    if (hours === 0) return [];
    // A whole-day amount is paid once, as soon as the hours reach the rule.
    return [l.pays === "day" ? { line: l, hours: 0, rate: l.value, amount: l.value } : { line: l, hours, rate: lineRate(l, c.own, hour), amount: hours * lineRate(l, c.own, hour) }];
  });
  // Extras such as a night allowance do not count towards the least pay of the day.
  const base = found.filter((f) => f.line.when === d.kind);
  const floor = Math.max(0, ...base.map((f) => f.line.floor ?? 0));
  const short = floor * dayRate(rules.basis, c.rate, rules.settings) - base.reduce((sum, f) => sum + f.amount, 0);
  return { found, floor, short: short > 0.005 ? short : 0 };
}

/** Monday of the week that a day is in. */
const weekOf = (day: string) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

/** What the hours beyond those of the week add on this day. `weeks` holds the normal hours so far, so go through the days in order. */
function overWeek(rules: Rules, c: Contract, d: PayDay, weeks: Map<string, number>): { hours: number; rate: number } | null {
  const { settings: s, basis } = rules;
  if (!s.over_week || d.kind !== "Normal day") return null;
  const before = weeks.get(weekOf(d.day)) ?? 0;
  const after = before + Math.min(d.hours, normalHours(s, d.day));
  weeks.set(weekOf(d.day), after);
  const hours = Math.max(0, after - Math.max(before, s.week_hours));
  if (hours === 0) return null;
  const hour = hourlyRate(basis, c.rate, s);
  const overtime = rules.lines.find((l) => l.when === "Normal day" && l.own === "OT");
  // The normal rate was already paid for these hours, by a rule or by the salary. A salary pays for the hours of the week only.
  return { hours, rate: Math.max(0, (overtime ? lineRate(overtime, c.own, hour) : 1.5 * hour) - (basis === "hour" ? hour : 0)) };
}

export type At = { rules: Rules; contract: Contract };
/** The pay and the rules that are in force on a day. */
export type ContractOn = (day: string) => At | undefined;

const atWork = (d: PayDay) => d.hours > 0 || Boolean(d.unsettled) || Boolean(d.other);
/** A day off that is paid all the same. A day of work is not one. */
const paidOff = (d: PayDay, s: PaySettings) => !atWork(d) && (Boolean(d.mark) || (d.kind !== "Rest day" && (d.away === "paid leave" ? s.pay_leave : d.kind === "Public holiday" && !d.away && s.pay_holidays)));
/** A course or downtime is paid as a day of the usual length, also on a Saturday. */
const offHours = (d: PayDay, s: PaySettings) => (d.mark ? s.day_hours : normalHours(s, d.day));

/** What the pay of a month and the pay of its days have in common. `days` holds the whole month; days after `until` have not happened yet. */
function monthFacts(contractOn: ContractOn, days: PayDay[], until: string) {
  const sorted = [...days].sort((a, b) => a.day.localeCompare(b.day));
  const past = sorted.filter((d) => d.day <= until);
  const ended = past.length === sorted.length;
  const isOff = (d: PayDay) => { const at = contractOn(d.day); return at !== undefined && paidOff(d, at.rules.settings); };
  // Public holidays are working days; rest days are not.
  const workingDays = sorted.filter((d) => d.kind !== "Rest day").length;
  const unpaid = past.filter((d) => d.kind !== "Rest day" && !atWork(d) && !isOff(d)).length;
  const share = workingDays === 0 ? 1 : (workingDays - unpaid) / workingDays;
  const worked = past.filter(atWork);
  const off = past.filter(isOff);
  // What is not for one day goes over the days worked. Someone who was away all month still costs something.
  const carriers = worked.length > 0 ? worked : off.length > 0 ? off : past.slice(-1);
  const last = past.length > 0 ? contractOn(past[past.length - 1].day) : undefined;
  let least = 0;
  let counted = 0;
  if (ended && last?.rules.basis === "hour") {
    least = (last.contract.min_hours ?? last.rules.settings.min_hours ?? 0) * share;
    counted = worked.reduce((sum, d) => sum + d.hours + (d.other ?? 0), 0) + off.reduce((sum, d) => sum + offHours(d, last.rules.settings), 0);
  }
  return {
    sorted, past, ended, workingDays, unpaid, share, carriers, least, counted,
    topUp: last ? Math.max(0, least - counted) * hourlyRate(last.rules.basis, last.contract.rate, last.rules.settings) : 0, topUpRate: last ? hourlyRate(last.rules.basis, last.contract.rate, last.rules.settings) : 0,
    /** The part of the month that is over, and the part of it in the job. */
    soFar: sorted.length === 0 ? 1 : past.length / sorted.length, employed: sorted.length === 0 ? 1 : past.filter((d) => !d.outside).length / sorted.length,
    /** What one paid working day of a salary is worth. */
    salaryDay: ({ rules, contract: c }: At) => {
      if (rules.settings.unpaid === "working days" || !ended) return c.rate / (workingDays || 1);
      return (c.rate - Math.min(c.rate, (c.rate / (rules.settings.unpaid === "26 days" ? 26 : sorted.length)) * unpaid)) / (workingDays - unpaid || 1);
    },
  };
}
const ofSalary = (d: PayDay, s: PaySettings) => d.kind !== "Rest day" && (atWork(d) || paidOff(d, s));

/**
 * One worker's pay for a month, line by line. A working day without hours counts as unpaid, unless it is paid leave.
 * Pay that changes within the month counts from its day on.
 */
export function payOfMonth(contractOn: ContractOn, days: PayDay[], itemList: PayItem[], until: string) {
  const f = monthFacts(contractOn, days, until);
  const { past, workingDays, unpaid, share, carriers } = f;
  const rows: PayRow[] = [];
  const sums = new Map<string, { name: string; hours: number; days: number; rate: number; amount: number }>();
  const add = (name: string, rate: number, hours: number, amount: number) => {
    const key = `${name} ${rate.toFixed(6)}`;
    const e = sums.get(key) ?? { name, rate, hours: 0, days: 0, amount: 0 };
    sums.set(key, { ...e, hours: e.hours + hours, days: e.days + 1, amount: e.amount + amount });
  };
  const weeks = new Map<string, number>();
  const salaries = new Map<number, { at: At; days: number }>();
  const offs = new Map<string, { name: string; hours: number; rate: number }>();
  for (const d of past) {
    const at = contractOn(d.day);
    if (!at) continue;
    const { rules, contract: c } = at;
    const s = rules.settings;
    const hour = hourlyRate(rules.basis, c.rate, s);
    const { found, floor, short } = dayLines(rules, c, d);
    for (const l of found) add(l.line.name, l.rate, l.hours, l.amount);
    if (short > 0) add(`Topped up to ${num(floor)} ${floor === 1 ? "day" : "days"} of pay`, 0, 0, short);
    const extra = overWeek(rules, c, d, weeks);
    if (extra) add(`Extra for hours over ${num(s.week_hours)} a week`, extra.rate, extra.hours, extra.hours * extra.rate);
    if (d.other) add("Other hours", hour, d.other, d.other * hour);
    if (rules.basis === "month") {
      const e = salaries.get(c.rate) ?? { at, days: 0 };
      salaries.set(c.rate, { at, days: e.days + (ofSalary(d, s) ? 1 : 0) });
    } else if (paidOff(d, s)) {
      const name = d.mark ?? (d.away ? "Paid leave" : "Public holiday, not worked");
      const e = offs.get(`${name} ${hour}`) ?? { name, hours: 0, rate: hour };
      offs.set(`${name} ${hour}`, { ...e, hours: e.hours + offHours(d, s) });
    }
  }

  for (const [rate, { at, days: paid }] of salaries) {
    const how = at.rules.settings.unpaid;
    // One salary for the whole month that is over reads as it is in the contract.
    if (!f.ended || (how !== "working days" && paid !== workingDays - unpaid) || (how === "working days" && paid < workingDays)) {
      rows.push({ name: "Monthly salary", sum: `${money(rate)} × ${paid} of ${workingDays} working days`, amount: cents(paid * f.salaryDay(at)) });
      continue;
    }
    rows.push({ name: "Monthly salary", sum: "the whole month", amount: cents(rate) });
    if (unpaid > 0) {
      const per = how === "26 days" ? 26 : f.sorted.length;
      rows.push({ name: "Unpaid days", sum: `${unpaid} × ${money(rate)} ÷ ${per}`, amount: -cents(Math.min(rate, (rate / per) * unpaid)) });
    }
  }
  for (const e of sums.values()) {
    const sum = e.rate === 0 ? `${e.days} ${e.days === 1 ? "day" : "days"}` : e.hours !== 0 ? `${num(e.hours)} h × ${money(e.rate)}` : `${e.days} ${e.days === 1 ? "day" : "days"} × ${money(e.rate)}`;
    rows.push({ name: e.name, sum, amount: cents(e.amount) });
  }
  for (const o of offs.values()) rows.push({ name: o.name, sum: `${num(o.hours)} h × ${money(o.rate)}`, amount: cents(o.hours * o.rate) });
  if (f.least - f.counted > 0.005) rows.push({ name: "Up to the minimum hours", sum: `${num(f.least)} h less ${num(f.counted)} h, × ${money(f.topUpRate)}`, amount: cents(f.topUp) });

  const worked = past.filter((d) => d.hours > 0);
  /** The days by what they have of an item: one entry, unless it changed within the month. */
  const byAmount = (i: PayItem, list: PayDay[]) => [...Map.groupBy(list, (d) => Number(contractOn(d.day)?.contract.items[i.id] ?? 0))].filter(([amount]) => amount !== 0);
  const items = itemList.flatMap((i) => {
    const parts = byAmount(i, i.unit === "month" ? carriers : worked).flatMap(([amount, list]): [string, number][] => {
      if (i.unit === "month") {
        const part = (i.kind === "cost" ? f.employed : f.soFar) * (i.reduces ? share : 1) * (list.length / carriers.length);
        return [[Math.abs(part - 1) < 0.0005 ? `${money(amount)} a month` : `${money(amount)} × ${num(part * 100)}% of the month`, amount * part]];
      }
      const hours = list.reduce((sum, d) => sum + d.hours, 0);
      if (i.unit === "day") return [[`${list.length} ${list.length === 1 ? "day" : "days"} × ${money(amount)}`, list.length * amount]];
      if (i.unit === "hour") return [[`${num(hours)} h × ${money(amount)}`, hours * amount]];
      return [...Map.groupBy(list, (d) => { const at = contractOn(d.day)!; return hourlyRate(at.rules.basis, at.contract.rate, at.rules.settings); })].map(([hour, some]): [string, number] => [`${some.length} days × ${num(amount)} h × ${money(hour)}`, some.length * amount * hour]);
    });
    return parts.length === 0 ? [] : [{ name: i.name, sum: parts.map(([words]) => words).join(" + "), amount: (i.kind === "deduction" ? -1 : 1) * cents(parts.reduce((sum, [, n]) => sum + n, 0)), kind: i.kind }];
  });
  const of = (kind: PayItem["kind"]): PayRow[] => items.filter((i) => i.kind === kind).map(({ name, sum, amount }) => ({ name, sum, amount }));
  return { earnings: rows, additions: of("allowance"), deductions: of("deduction"), costs: of("cost"), unpaid, hours: worked.reduce((sum, d) => sum + d.hours, 0) };
}
export const sumOf = (rows: { amount: number }[]) => cents(rows.reduce((sum, r) => sum + r.amount, 0));

/** The pay of a whole month on one contract. `days` holds every calendar day. */
export function monthPay(rules: Rules, contract: Contract, days: PayDay[], itemList: PayItem[]) {
  const pay = payOfMonth(() => ({ rules, contract }), days, itemList, "9999");
  const gross = cents(sumOf(pay.earnings) + sumOf(pay.additions));
  return { ...pay, gross, net: cents(gross + sumOf(pay.deductions)), warnings: deductionWarnings(pay.deductions, gross) };
}
/** What MOM's 50% does not count. */
const UNCAPPED = ["Advance", "Loan", "CPF"];
/** Where deductions look higher than the Ministry of Manpower allows. They are negative. */
export const deductionWarnings = (deductions: PayRow[], gross: number): string[] => [
  ...(-sumOf(deductions.filter((d) => !UNCAPPED.includes(d.name))) > gross / 2 + 0.005 ? ["The deductions are more than half of the pay. MOM allows at most 50%."] : []),
  ...deductions.filter((d) => -d.amount > gross / 4 + 0.005).map((d) => `${d.name} is more than a quarter of the pay. MOM allows at most 25% for most kinds of deduction.`),
  ...(deductions.some((d) => d.name === "Penalty") ? ["MOM does not list a penalty or fine among the deductions that it allows. Ask HR before you take it off."] : []),
];

// --------------------------------------------------------------- day by day

export type DayCost = { /** Before deductions. Null without pay. */ pay: number | null; /** What the company pays on top. */ cost: number };

/**
 * What each day of a month costs the company: the gross and the costs of payOfMonth, over its days. A salary goes over the
 * working days, and what is paid by the month otherwise goes over the days worked. `more` is for this month only, such as a
 * bonus. Days without pay or cost are left out.
 */
export function dailyPay(contractOn: ContractOn, days: PayDay[], itemList: PayItem[], until: string, more: { pay: number; cost: number } = { pay: 0, cost: 0 }): Map<string, DayCost> {
  const f = monthFacts(contractOn, days, until);
  const carries = new Set(f.carriers.map((d) => d.day));
  const weeks = new Map<string, number>();
  const result = new Map<string, DayCost>();
  for (const d of f.past) {
    const at = contractOn(d.day);
    if (!at) {
      if (atWork(d)) result.set(d.day, { pay: null, cost: 0 });
      continue;
    }
    const { rules, contract: c } = at;
    const s = rules.settings;
    const hour = hourlyRate(rules.basis, c.rate, s);
    const { found, short } = dayLines(rules, c, d);
    const extra = overWeek(rules, c, d, weeks);
    let pay = found.reduce((sum, l) => sum + l.amount, short) + (d.other ?? 0) * hour + (extra ? extra.hours * extra.rate : 0);
    if (rules.basis === "hour" && paidOff(d, s)) pay += offHours(d, s) * hour;
    if (rules.basis === "month" && ofSalary(d, s)) pay += f.salaryDay(at);
    let cost = 0;
    if (carries.has(d.day)) {
      pay += (f.topUp + more.pay) / f.carriers.length;
      cost += more.cost / f.carriers.length;
    }
    for (const i of itemList) {
      const amount = Number(c.items[i.id] ?? 0);
      if (amount === 0 || i.kind === "deduction") continue;
      const part =
        i.unit === "month" ? (carries.has(d.day) ? (amount * (i.kind === "cost" ? f.employed : f.soFar) * (i.reduces ? f.share : 1)) / f.carriers.length : 0)
        : d.hours <= 0 ? 0
        : i.unit === "day" ? amount : i.unit === "hour" ? amount * d.hours : amount * hour;
      if (i.kind === "cost") cost += part;
      else pay += part;
    }
    if (atWork(d) || Math.abs(pay) > 0.004 || cost > 0.004) result.set(d.day, { pay, cost });
  }
  return result;
}

// ------------------------------------------------------------------- MOM's least

/** What the Employment Act asks for the work of one day, in hours of the normal rate. */
function leastHours(kind: DayKind, hours: number, basis: "hour" | "month", dayHours: number): number {
  const extra = 1.5 * Math.max(0, hours - dayHours);
  if (kind === "Rest day") return (hours <= dayHours / 2 ? 1 : 2) * dayHours + extra;
  // A salary already holds the pay of a normal day, and of the holiday itself.
  if (kind === "Public holiday") return (basis === "hour" ? 2 : 1) * dayHours + extra;
  return (basis === "hour" ? Math.min(hours, dayHours) : 0) + extra;
}

/** Where pay looks lower than the Ministry of Manpower allows. Without a contract it is about the rules alone. */
export function lowPay(rules: Rules, own: WorkerPay["own"] = {}, rate = rules.basis === "hour" ? 10 : 2000, ratesOnly = false): string[] {
  const s = rules.settings;
  const found: string[] = [];
  const hour = hourlyRate(rules.basis, rate, s);
  for (const kind of ["Normal day", "Rest day", "Public holiday"] as const) {
    for (let hours = 1; hours <= 12; hours += 1) {
      const { found: lines, short } = dayLines(rules, { rate, own, items: {} }, { day: FIRST_PAY_DAY, kind, hours });
      const paid = lines.filter((l) => l.line.when === kind).reduce((sum, l) => sum + l.amount, 0) + short;
      // One day of a salary is not exactly 8 hours of its hourly rate, so the days are compared as days.
      const perDay = dayRate(rules.basis, rate, s);
      const wanted = leastHours(kind, hours, rules.basis, s.day_hours);
      const extra = 1.5 * Math.max(0, hours - s.day_hours);
      const least = kind === "Normal day" ? wanted * hour : ((wanted - extra) / s.day_hours) * perDay + extra * hour;
      if (paid < least - 0.01) {
        found.push(`${kind}: ${hours} ${hours === 1 ? "hour" : "hours"} of work pays ${num(paid / hour)} hours' pay. MOM's minimum looks like ${num(least / hour)}.`);
        break;
      }
    }
  }
  if (ratesOnly) return found;
  if (!s.pay_holidays) found.push("Public holidays are not paid. MOM asks for 11 paid public holidays a year.");
  if (!s.pay_leave) found.push("Annual leave, MC and hospital leave are not paid.");
  if (s.annual_first < 7 || (s.annual_max < 14 && s.annual_first < 14) || (s.annual_step < 1 && s.annual_first < 14)) found.push("Annual leave is less than 7 days in the first year, and 1 more each year up to 14.");
  if (s.sick_days < 14 || s.hospital_days < 60) found.push("MC is less than 14 days, or hospital leave less than 60 days a year.");
  if (s.day_hours > (s.days_per_week > 5 ? 8 : 9) || s.week_hours > 44) found.push("Normal hours are longer than 8 a day (9 for a 5-day week) or 44 a week.");
  return found;
}

/** "Normal day, over 8 to 10 hours" */
export function bandWords(l: Pick<PayLine, "from" | "to">): string {
  if (l.from === 0) return l.to === null ? "All hours" : `First ${num(l.to)} hours`;
  return l.to === null ? `Over ${num(l.from)} hours` : `Over ${num(l.from)} to ${num(l.to)} hours`;
}
export const lineWords = (l: Pick<PayLine, "pays" | "value">) => (l.pays === "times" ? `${num(l.value)}x rate` : `${money(l.value)} ${l.pays === "hour" ? "an hour" : "a day"}`);

export const NEW_SETTINGS: PaySettings = {
  day_hours: 8, saturday_hours: 4, week_hours: 44, days_per_week: 6, rest_day: "Sunday" satisfies Weekday, min_hours: null, unpaid: "working days", over_week: false,
  pay_holidays: true, pay_leave: true, annual_first: 7, annual_step: 1, annual_max: 14, sick_days: 14, hospital_days: 60,
};
export const NEW_LINES: PayLine[] = [
  { name: "Normal time", when: "Normal day", from: 0, to: 8, pays: "times", value: 1, floor: null, own: null },
  { name: "Overtime", when: "Normal day", from: 8, to: null, pays: "times", value: 1.5, floor: null, own: "OT" },
];
