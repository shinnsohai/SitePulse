import type { CostGroup, PayItem, PayLine, PayRuleSet, PaySettings, PayVersion, WorkerLeave, WorkerPay } from "@/lib/database.types";
import { formatDate } from "@/lib/dates";
import { bandWords, currentOr, lineWords, lowPay, money, OWN_RATES, UNPAID, WEEKDAYS, WHENS } from "@/lib/pay";
import { type PayItemInput, payItemSchema, paySetSchema, type PaySetInput, plain, WORKER_COLUMNS, workerLeaveSchema, type WorkerPayRow, workerPaySchema } from "@/lib/pay-schema";

// The two Excel files. Everything works on plain tables, header row first; table-file.ts reads and writes the files.

export type Cell = string | number | boolean | Date | null;
export type Sheets = { sheet: string; /** Rows above the header. */ title?: Cell[][]; data: Cell[][] }[];
export type PaySet = PayRuleSet & { versions: PayVersion[] };

const yes = (b: boolean) => (b ? "Yes" : "No");
export const words = (c: Cell | undefined): string => (c === null || c === undefined ? "" : c instanceof Date ? c.toISOString().slice(0, 10) : String(c)).trim();
const empty = (row: Cell[]) => row.every((c) => words(c) === "");

/** An empty cell is null. Text that is no number becomes NaN, which the schemas refuse. */
export function numberOf(c: Cell | undefined): number | null {
  const s = words(c).replace(/^\$\s*/, "").replace(/,(?=\d{3}\b)/g, "");
  return s === "" ? null : Number(s);
}
/** Undefined when it is neither yes nor no. */
function yesNo(c: Cell | undefined): boolean | undefined {
  return ({ yes: true, y: true, true: true, no: false, n: false, false: false } as Record<string, boolean>)[words(c).toLowerCase()];
}
/** An Excel date, or text such as 31/12/2027. */
export function dateOf(c: Cell | undefined): string {
  const s = words(c);
  const [, d, m, y] = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/) ?? [];
  return y ? `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}` : s;
}
/** The choice that was meant, whatever the capitals and spaces. Otherwise what was typed, which the schemas refuse. */
const choice = <T extends string>(c: Cell | undefined, options: Record<T, string>): T | string =>
  (Object.keys(options) as T[]).find((k) => plain(k) === plain(words(c)) || plain(options[k]) === plain(words(c))) ?? words(c);
const same = <T extends string>(list: readonly T[]) => Object.fromEntries(list.map((x) => [x, x] as const)) as unknown as Record<T, string>;

// ------------------------------------------------------------------- pay rules

const BASIS = { hour: "Hour", month: "Month" };
const PAYS = { times: "Times the rate", hour: "$ an hour", day: "$ a day" };
const KIND = { allowance: "Allowance", deduction: "Deduction", cost: "Company cost" };
const UNIT = { month: "Month", day: "Day worked", hour: "Hour worked", rate: "Hours of the rate, each day worked" };
const UNPAID_WORDS = { "working days": "Working days", "26 days": "26 days", "calendar days": "Calendar days" } satisfies Record<keyof typeof UNPAID, string>;
const RULE_COLUMNS = ["Rule set", "Rule", "When", "After hours", "Up to hours", "Pays", "Amount", "Never less than (days of pay)", "Worker's own rate"];
const SETTING_COLUMNS: [string, keyof PaySettings][] = [
  ["Hours a day", "day_hours"], ["Normal hours on Saturday", "saturday_hours"], ["Hours a week", "week_hours"], ["Days a week", "days_per_week"], ["Weekly rest day", "rest_day"], ["Minimum hours a month", "min_hours"],
  ["Unpaid days by", "unpaid"], ["Overtime over the hours of the week", "over_week"], ["Public holidays paid", "pay_holidays"], ["Leave paid", "pay_leave"],
  ["Annual leave, first year", "annual_first"], ["More each year", "annual_step"], ["Annual leave, most", "annual_max"], ["MC days", "sick_days"], ["Hospital leave days", "hospital_days"],
];
const ITEM_COLUMNS = ["Pay item", "Type", "Amount is for a", "Less for unpaid days", "In use"];

export function rulesSheets(sets: PaySet[], items: PayItem[], day: string): Sheets {
  const now = sets.flatMap((s) => {
    const v = currentOr(s.versions, day);
    return v ? [{ ...s, ...v, name: s.name, note: s.note }] : [];
  });
  const setting = (v: PaySettings[keyof PaySettings]): Cell => (typeof v === "boolean" ? yes(v) : (v ?? null));
  return [
    { sheet: "Rules", data: [RULE_COLUMNS, ...now.flatMap((s) => s.lines.map((l): Cell[] => [s.name, l.name, l.when, l.from, l.to, PAYS[l.pays], l.value, l.floor, l.own]))] },
    { sheet: "Settings", data: [["Rule set", "Paid by the", "Note", ...SETTING_COLUMNS.map(([name]) => name)], ...now.map((s): Cell[] => [s.name, BASIS[s.basis], s.note, ...SETTING_COLUMNS.map(([, key]) => (key === "unpaid" ? UNPAID_WORDS[s.settings.unpaid] : setting(s.settings[key])))])] },
    { sheet: "Pay items", data: [ITEM_COLUMNS, ...items.map((i): Cell[] => [i.name, KIND[i.kind], UNIT[i.unit], yes(i.reduces), yes(i.is_active)])] },
    {
      sheet: "How to fill in",
      data: [
        ["Column", "What to write"],
        ["Rules: When", WHENS.join(", ")],
        ["Rules: After hours, Up to hours", "The hours of the day that the rule pays for. 8 and 10 means the 9th and 10th hour. Leave Up to hours empty for no end."],
        ["Rules: Pays", Object.values(PAYS).join(", ")],
        ["Rules: Never less than", "The least pay for the work of the whole day, in days of pay, once the rule is reached. Leave empty for none."],
        ["Rules: Worker's own rate", `The worker's own rate that replaces this one: ${OWN_RATES.join(", ")}. Leave empty for none.`],
        ["Settings: Normal hours on Saturday", "After these hours a Saturday pays overtime. Leave empty when a Saturday is like other days."],
        ["Settings: Unpaid days by", Object.values(UNPAID_WORDS).join(", ")],
        ["Pay items: Type", `${Object.values(KIND).join(", ")}. A company cost, such as the levy, is never on the payslip.`],
        ["Pay items: Amount is for a", Object.values(UNIT).join(", ")],
        ["A rule set that is not in this file", "Stays as it is."],
        ["A rule that is missing from a rule set in this file", "Is taken out of that rule set."],
      ],
    },
  ];
}

export const table = (sheets: Sheets, name: string) => sheets.find((s) => plain(s.sheet) === plain(name))?.data ?? [];
/** Reads cells by the name of their column, in any order. */
export function reader(data: Cell[][], columns: readonly string[], sheet: string, errors: string[]) {
  const head = (data[0] ?? []).map((c) => plain(words(c)));
  const missing = columns.filter((c) => !head.includes(plain(c)));
  if (data.length > 0 && missing.length > 0) errors.push(`The sheet ${sheet} has no column ${missing.join(", ")}.`);
  return data.length === 0 || missing.length > 0 ? [] : data.slice(1).flatMap((row, i) => (empty(row) ? [] : [{ row: i + 2, get: (column: string) => row[head.indexOf(plain(column))] }]));
}

export type ParsedRules = { sets: PaySetInput[]; items: PayItemInput[]; errors: string[] };
export function parseRules(sheets: Sheets, current: PaySet[], day: string): ParsedRules {
  const errors: string[] = [];
  const settings = reader(table(sheets, "Settings"), ["Rule set", "Paid by the", ...SETTING_COLUMNS.map(([name]) => name)], "Settings", errors);
  const rules = reader(table(sheets, "Rules"), RULE_COLUMNS, "Rules", errors);
  const rows = reader(table(sheets, "Pay items"), ITEM_COLUMNS, "Pay items", errors);
  if (errors.length === 0 && settings.length + rules.length + rows.length === 0) errors.push("This file has no pay rules. Download the file here, change it, and upload it again.");

  const names = new Map<string, string>();
  for (const r of [...settings, ...rules]) {
    const name = words(r.get("Rule set"));
    if (name) names.set(name.toLowerCase(), names.get(name.toLowerCase()) ?? name);
    else errors.push(`Row ${r.row}: write the rule set.`);
  }
  const sets: PaySetInput[] = [];
  for (const [key, name] of names) {
    const before = current.find((s) => s.name.toLowerCase() === key);
    const v = before && currentOr(before.versions, day);
    const mine = settings.filter((r) => words(r.get("Rule set")).toLowerCase() === key);
    if (mine.length > 1) errors.push(`${name} is twice in the sheet Settings.`);
    if (mine.length === 0 && !v) {
      errors.push(`${name} is new, so it needs a row in the sheet Settings.`);
      continue;
    }
    const get = mine[0]?.get;
    const lines = rules.filter((r) => words(r.get("Rule set")).toLowerCase() === key).map(({ get: cell }) => ({
      name: words(cell("Rule")), when: choice(cell("When"), same(WHENS)), from: numberOf(cell("After hours")) ?? 0, to: numberOf(cell("Up to hours")), pays: choice(cell("Pays"), PAYS),
      value: numberOf(cell("Amount")), floor: numberOf(cell("Never less than (days of pay)")), own: choice(cell("Worker's own rate"), same(OWN_RATES)) || null,
    }));
    const parsed = paySetSchema.safeParse({
      ...(before && { id: before.id }), name,
      basis: get ? choice(get("Paid by the"), BASIS) : before!.basis,
      note: get ? words(get("Note")) : before!.note,
      settings: get
        ? Object.fromEntries(SETTING_COLUMNS.map(([column, field]) => [field, field === "rest_day" ? choice(get(column), same(WEEKDAYS)) : field === "unpaid" ? choice(get(column), UNPAID_WORDS) : ["over_week", "pay_holidays", "pay_leave"].includes(field) ? yesNo(get(column)) : numberOf(get(column))]))
        : v!.settings,
      lines,
    });
    if (parsed.success) sets.push(parsed.data);
    else for (const i of parsed.error.issues) {
      const at = i.path[0] === "lines" && typeof i.path[1] === "number" ? `, ${lines[i.path[1]].name || `rule ${i.path[1] + 1}`}` : i.path[0] === "settings" ? `, ${SETTING_COLUMNS.find(([, f]) => f === i.path[1])?.[0]}` : "";
      errors.push(`${name}${at}: ${i.message}`);
    }
  }
  const items: PayItemInput[] = [];
  for (const { row, get } of rows) {
    const parsed = payItemSchema.safeParse({ name: words(get("Pay item")), kind: choice(get("Type"), KIND), unit: choice(get("Amount is for a"), UNIT), reduces: yesNo(get("Less for unpaid days")) ?? false, is_active: yesNo(get("In use")) ?? true });
    if (!parsed.success) errors.push(`Pay items, row ${row}: ${parsed.error.issues[0].message}`);
    else if (items.some((i) => plain(i.name) === plain(parsed.data.name))) errors.push(`${parsed.data.name} is twice in the sheet Pay items.`);
    else items.push(parsed.data);
  }
  return { sets, items, errors };
}

const shown = (v: unknown): string => (v === null || v === undefined || v === "" ? "none" : typeof v === "boolean" ? yes(v) : String(v));
const wordsOf = (l: PayLine) => [l.when, bandWords(l).toLowerCase(), lineWords(l), l.floor && `at least ${l.floor} ${l.floor === 1 ? "day" : "days"} of pay`, l.own && `own ${l.own}`].filter(Boolean).join(", ");

/** What saving these would change, in words. */
export function rulesChanges(parsed: Pick<ParsedRules, "sets" | "items">, current: PaySet[], items: PayItem[], day: string): { name: string; changes: string[] }[] {
  const ofItems = parsed.items.flatMap((i) => {
    const old = items.find((o) => (i.id ? o.id === i.id : o.name.toLowerCase() === i.name.toLowerCase()));
    if (!old) return [`Add ${i.name}: ${KIND[i.kind]}, ${UNIT[i.unit]}`];
    const c = [
      old.name !== i.name && `${old.name} is now called ${i.name}`, old.kind !== i.kind && `${i.name}: ${KIND[old.kind]} → ${KIND[i.kind]}`, old.unit !== i.unit && `${i.name}: ${UNIT[old.unit]} → ${UNIT[i.unit]}`,
      old.reduces !== i.reduces && `${i.name}, less for unpaid days: ${yes(old.reduces)} → ${yes(i.reduces)}`, old.is_active !== i.is_active && `${i.name}, in use: ${yes(old.is_active)} → ${yes(i.is_active)}`,
    ];
    return c.filter((x): x is string => Boolean(x));
  });
  const ofSets = parsed.sets.map((s) => {
    const before = current.find((c) => (s.id ? c.id === s.id : c.name.toLowerCase() === s.name.toLowerCase()));
    const v = before && (before.versions.filter((x) => x.from_date <= day).sort((a, b) => b.from_date.localeCompare(a.from_date))[0]);
    if (!before || !v) return { name: s.name, changes: [`New rule set with ${s.lines.length} ${s.lines.length === 1 ? "rule" : "rules"}`] };
    const changes = [
      before.name !== s.name && `Name: ${before.name} → ${s.name}`,
      before.basis !== s.basis && `Paid by the: ${BASIS[before.basis]} → ${BASIS[s.basis]}`,
      (before.note ?? "") !== (s.note ?? "") && "Note changed",
      ...SETTING_COLUMNS.map(([name, key]) => (v.settings[key] ?? null) !== (s.settings[key] ?? null) && `${name}: ${shown(v.settings[key])} → ${shown(s.settings[key])}`),
      ...s.lines.map((l) => {
        const old = v.lines.find((o) => o.name === l.name);
        if (!old) return `Add rule ${l.name}: ${wordsOf(l)}`;
        return wordsOf(old) !== wordsOf(l) && `${l.name}: ${wordsOf(old)} → ${wordsOf(l)}`;
      }),
      ...v.lines.filter((o) => !s.lines.some((l) => l.name === o.name)).map((o) => `Take out rule ${o.name}`),
    ];
    return { name: s.name, changes: changes.filter((x): x is string => Boolean(x)) };
  });
  return [{ name: "Pay items", changes: ofItems }, ...ofSets].filter((x) => x.changes.length > 0);
}

// ----------------------------------------------------------------- workers' pay

export type PayWorker = { id: string; worker_code: string; full_name: string; pays: WorkerPay[]; leave: WorkerLeave | null };
const OWN_COLUMNS = { OT: "OT", Bonus: "Bonus", "Rest day": "Rest day", "Public holiday": "Public holiday" } as const;
export const excelDate = (d: string) => new Date(`${d}T00:00:00Z`);

/** Switched-off items stay as a column while a worker still has them. */
const itemColumns = (items: PayItem[], workers: PayWorker[]) => items.filter((i) => i.is_active || workers.some((w) => w.pays.some((p) => p.items[i.id])));

export function workersSheets(workers: PayWorker[], sets: PaySet[], items: PayItem[], day: string, groups: CostGroup[] = []): Sheets {
  const columns = itemColumns(items, workers);
  const at = WORKER_COLUMNS.indexOf("Started work on");
  const own = Object.keys(OWN_COLUMNS) as (keyof typeof OWN_COLUMNS)[];
  return [
    {
      sheet: "Workers' pay",
      data: [
        [...WORKER_COLUMNS.slice(0, at), ...columns.map((i) => i.name), ...WORKER_COLUMNS.slice(at)],
        ...workers.map((w): Cell[] => {
          const p = currentOr(w.pays, day);
          const l = w.leave;
          return [
            w.worker_code, w.full_name, sets.find((s) => s.id === p?.set_id)?.name ?? null, p ? excelDate(p.from_date) : null, p ? Number(p.rate) : null,
            ...own.map((o) => p?.own[o] ?? null), p?.min_hours ?? null, p?.rest_day ?? null, p ? yes(p.cpf) : null, groups.find((g) => g.id === p?.group_id)?.name ?? null, ...columns.map((i) => p?.items[i.id] ?? null),
            l ? excelDate(l.joined_on) : null, l?.annual_days ?? null, l?.opening_year ?? null, l ? Number(l.carried) : null, l ? Number(l.annual_used) : null, l ? Number(l.sick_used) : null, l ? Number(l.hospital_used) : null,
          ];
        }),
      ],
    },
    {
      sheet: "How to fill in",
      data: [
        ["Column", "What to write"],
        ["Rule set", sets.filter((s) => s.is_active).map((s) => `${s.name} (rate for one ${s.basis})`).join(", ")],
        ["Pay from", "The day that this pay starts. To change a worker's pay, write a later day: the months before keep the old pay."],
        ["Rate", "Dollars an hour or a month, as the rule set says"],
        ["OT, Bonus, Rest day, Public holiday", "Only if the worker has a rate of their own: 1.5x, or dollars an hour such as 24.50. Empty: as in the rules."],
        ["Minimum hours, Weekly rest day", "Only if they differ from the rules"],
        ["CPF applies", "Yes for Singaporeans and permanent residents"],
        ["Cost group", groups.length > 0 ? `What the worker costs the company each month: ${groups.map((g) => g.name).join(", ")}. An amount of their own in a column of a company cost comes first.` : "Add cost groups under Pay rules first"],
        ...columns.map((i) => [i.name, `${KIND[i.kind]}. Dollars, for a: ${UNIT[i.unit]}`.replace("Dollars, for a: Hours", "Hours").replace(" of the rate", " of the worker's rate")]),
        ["Started work on", "The worker's first day, which leave is worked out from"],
        ["Annual leave days", "Only if the contract gives another number of days a year than the rules"],
        ["Leave year", "The year that the next four columns are about, such as 2027"],
        ["Carried over", "Days of annual leave kept from the year before"],
        ["Annual leave used, MC used, Hospital leave used", "Working days taken in that year that are not in Site Pulse"],
        ["A row with no Rule set and no Started work on", "Is left alone, and so is a worker who is not in this file"],
      ],
    },
  ];
}

export type ParsedPay = { rows: WorkerPayRow[]; errors: string[]; /** Workers left alone because their row is empty. */ skipped: number };
export function parseWorkersPay(sheets: Sheets, workers: PayWorker[], sets: PaySet[], items: PayItem[], thisYear: number, groups: CostGroup[] = []): ParsedPay {
  const errors: string[] = [];
  const data = table(sheets, "Workers' pay").length > 0 ? table(sheets, "Workers' pay") : (sheets[0]?.data ?? []);
  const rows = reader(data, ["Worker ID", "Rule set", "Pay from", "Rate"], "Workers' pay", errors);
  const known = new Map([...WORKER_COLUMNS, ...items.map((i) => i.name)].map((c) => [plain(c), c]));
  const head = (data[0] ?? []).map(words);
  const strange = head.filter((h) => h && !known.has(plain(h)));
  if (strange.length > 0) errors.push(`These columns are not known: ${strange.join(", ")}. Add them as pay items first.`);
  if (errors.length > 0) return { rows: [], errors, skipped: 0 };
  const has = (column: string) => head.some((h) => plain(h) === plain(column));

  const result: WorkerPayRow[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (const { row, get: cell } of rows) {
    const get = (column: string) => (has(column) ? cell(column) : undefined);
    const code = words(get("Worker ID"));
    const worker = workers.find((w) => w.worker_code.toUpperCase() === code.toUpperCase());
    const problem = (message: string) => void errors.push(`Row ${row}${code ? ` (${code})` : ""}: ${message}`);
    if (!worker) { problem(code ? "there is no such worker in your list." : "write the Worker ID."); continue; }
    if (seen.has(worker.id)) { problem("this worker is in the file twice."); continue; }
    seen.add(worker.id);
    const withPay = words(get("Rule set")) !== "";
    const withLeave = words(get("Started work on")) !== "";
    if (!withPay && (words(get("Rate")) !== "" || items.some((i) => words(get(i.name)) !== ""))) { problem("write the rule set."); continue; }
    if (!withPay && !withLeave) { skipped += 1; continue; }

    // A column that is not in the file at all leaves that value as it was.
    const old = currentOr(worker.pays, dateOf(get("Pay from")));
    const ownRates = Object.fromEntries(OWN_RATES.flatMap((o) => {
      const v = has(o) ? words(get(o)) : (old?.own[o] ?? "");
      return v ? [[o, v]] : [];
    }));
    const amounts = Object.fromEntries(items.flatMap((i) => {
      const v = has(i.name) ? numberOf(get(i.name)) : Number(old?.items[i.id] ?? 0);
      return v ? [[i.id, v]] : v !== null && Number.isNaN(v) ? [[i.id, v]] : [];
    }));
    const cpf = has("CPF applies") ? (words(get("CPF applies")) === "" ? false : yesNo(get("CPF applies"))) : (old?.cpf ?? false);
    const groupName = words(get("Cost group"));
    const group = has("Cost group") ? (groupName ? groups.find((g) => plain(g.name) === plain(groupName))?.id : null) : (old?.group_id ?? null);
    if (group === undefined) { problem(`there is no cost group ${groupName}. Add it under Pay rules first.`); continue; }
    const pay = withPay
      ? workerPaySchema.safeParse({
          from_date: dateOf(get("Pay from")), set_id: sets.find((s) => plain(s.name) === plain(words(get("Rule set"))))?.id ?? "", rate: numberOf(get("Rate")), own: ownRates, items: amounts,
          min_hours: has("Minimum hours") ? numberOf(get("Minimum hours")) : (old?.min_hours ?? null), rest_day: has("Weekly rest day") ? choice(get("Weekly rest day"), same(WEEKDAYS)) || null : (old?.rest_day ?? null), cpf, group_id: group,
        })
      : null;
    const was = worker.leave;
    const keep = (column: string, before: number | undefined) => (has(column) ? (numberOf(get(column)) ?? 0) : Number(before ?? 0));
    const leave = withLeave
      ? workerLeaveSchema.safeParse({
          joined_on: dateOf(get("Started work on")), annual_days: has("Annual leave days") ? numberOf(get("Annual leave days")) : (was?.annual_days ?? null), opening_year: (has("Leave year") ? numberOf(get("Leave year")) : was?.opening_year) ?? thisYear,
          carried: keep("Carried over", was?.carried), annual_used: keep("Annual leave used", was?.annual_used), sick_used: keep("MC used", was?.sick_used), hospital_used: keep("Hospital leave used", was?.hospital_used),
        })
      : null;
    const issue = [pay, leave].find((p) => p && !p.success)?.error?.issues[0];
    if (issue) {
      const item = issue.path[0] === "items" ? items.find((i) => i.id === issue.path[1])?.name : null;
      problem(issue.path[0] === "set_id" ? `there is no rule set ${words(get("Rule set"))}.` : issue.path[0] === "cpf" ? "write Yes or No for CPF applies." : item ? `${item}: write an amount from 0.` : issue.message);
      continue;
    }
    result.push({ worker_id: worker.id, pay: pay?.data ?? null, leave: leave?.data ?? null });
  }
  return { rows: result, errors, skipped };
}

/** What saving one worker's row would change, in words. Empty: nothing. */
export function payChanges(row: WorkerPayRow, worker: PayWorker, sets: PaySet[], items: PayItem[], groups: CostGroup[] = []): string[] {
  const changes: (string | false)[] = [];
  const name = (id: string | undefined) => sets.find((s) => s.id === id)?.name ?? "none";
  if (row.pay) {
    const p = row.pay;
    const old = worker.pays.filter((x) => x.from_date <= p.from_date).sort((a, b) => b.from_date.localeCompare(a.from_date))[0];
    const differs = (label: string, a: unknown, b: unknown, as: (v: unknown) => string = shown) => (a ?? null) !== (b ?? null) && `${label}: ${as(a)} → ${as(b)}`;
    const dollars = (v: unknown) => (v ? money(Number(v)) : "none");
    const pay = [
      differs("Rule set", old && name(old.set_id), name(p.set_id)), differs("Rate", old && Number(old.rate), p.rate, dollars),
      ...OWN_RATES.map((o) => differs(`Own ${o}`, old?.own[o], p.own[o])), ...items.map((i) => differs(i.name, old?.items[i.id] ? Number(old.items[i.id]) : null, p.items[i.id])),
      differs("Minimum hours", old?.min_hours == null ? null : Number(old.min_hours), p.min_hours), differs("Weekly rest day", old?.rest_day, p.rest_day), differs("CPF applies", old?.cpf ?? false, p.cpf),
      differs("Cost group", groups.find((g) => g.id === old?.group_id)?.name, groups.find((g) => g.id === p.group_id)?.name),
    ].filter((x): x is string => Boolean(x));
    if (pay.length > 0) changes.push(`From ${formatDate(p.from_date)}`, ...pay);
  }
  if (row.leave) {
    const l = row.leave;
    const old = worker.leave;
    const differs = (label: string, a: number | null | undefined, b: number | null) => (a == null ? null : Number(a)) !== b && `${label}: ${shown(a)} → ${shown(b)}`;
    changes.push(
      old?.joined_on !== l.joined_on && `Started work on: ${old ? formatDate(old.joined_on) : "none"} → ${formatDate(l.joined_on)}`, differs("Annual leave days", old?.annual_days, l.annual_days),
      Boolean(old) && differs("Leave year", old?.opening_year, l.opening_year), differs("Carried over", old?.carried ?? 0, l.carried), differs("Annual leave used", old?.annual_used ?? 0, l.annual_used),
      differs("MC used", old?.sick_used ?? 0, l.sick_used), differs("Hospital leave used", old?.hospital_used ?? 0, l.hospital_used),
    );
  }
  return changes.filter((x): x is string => Boolean(x));
}

/** Where a worker's own rates, with the rules they are on, look lower than MOM allows. */
export function workerLowPay(pay: NonNullable<WorkerPayRow["pay"]>, sets: PaySet[]): string[] {
  const set = sets.find((s) => s.id === pay.set_id);
  const v = set && currentOr(set.versions, pay.from_date);
  return set && v ? lowPay({ basis: set.basis, ...v }, pay.own, pay.rate, true) : [];
}
