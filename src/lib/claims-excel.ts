import { BASES, type ClaimDay, type ClaimItem, claimTotal, lineName, OTHER_ROLES } from "@/lib/claim-sheets";
import { difference, GROUPS, type Group, hoursOf, PROBLEMS, type ReportRow, type Total, totalOf, totalsBy } from "@/lib/claims";
import { claimLineSchema, type ClaimLineInput, type ClaimsInput } from "@/lib/claims-schema";
import type { ClaimLine, ClaimSheet, Client } from "@/lib/database.types";
import { formatDate, monthName } from "@/lib/dates";
import { money } from "@/lib/pay";
import { type Cell, dateOf, excelDate, numberOf, reader, type Sheets, table, words } from "@/lib/pay-excel";
import { plain } from "@/lib/pay-schema";

// The Excel files of the claims pages, as plain tables. table-file.ts reads and writes the files.

export type ClaimSetup = {
  clients: Client[];
  packages: { id: string; code: string; name: string; site: string | null; is_active: boolean; sheet_id: string | null }[];
  roles: { id: string; name: string; is_active: boolean }[];
  sheets: ClaimSheet[];
  /** In the order of their sheet. */
  lines: ClaimLine[];
};

export const BASIS = { day: "Man-day", hour: "Hour", month: "Month", fixed: "Fixed charge" } satisfies Record<keyof typeof BASES, string>;
export type Column = Exclude<keyof ClaimLineInput, "id" | "sheet" | "role_id" | "basis">;
/** Every column after the sheet, role and kind of price. */
export const COLUMNS: [string, Column, "text" | "number" | "date" | "time"][] = [
  ["Price", "price", "number"], ["Overtime an hour", "ot_price", "number"], ["Hours a day", "day_hours", "number"], ["Days a month", "month_days", "number"],
  ["Sunday times", "sunday_times", "number"], ["Public holiday times", "holiday_times", "number"], ["Night times", "night_times", "number"], ["Night from", "night_from", "time"], ["Night to", "night_to", "time"],
  ["Item code", "code", "text"], ["Overtime item code", "ot_code", "text"], ["Ordered", "ordered", "number"], ["Overtime ordered", "ot_ordered", "number"],
  ["Used before", "used_before", "number"], ["Overtime used before", "ot_used_before", "number"], ["From", "from_date", "date"], ["To", "to_date", "date"],
];
const PRICE_COLUMNS = ["Claim sheet", "Role", "Description", "Price for a", ...COLUMNS.map(([name]) => name)];
/** When the cell is left empty. */
const EMPTY: Partial<Record<Column, number>> = { day_hours: 8, used_before: 0, ot_used_before: 0 };

export const priceCells = (l: ClaimLine, columns = COLUMNS) =>
  columns.map(([, key, type]): Cell => { const v = l[key]; return v === null ? null : type === "number" ? Number(v) : type === "date" ? excelDate(String(v)) : v; });

/** What the columns of a price mean, for the sheet "How to fill in". */
export const PRICE_HELP: [string, string][] = [
  ["Prices: Price for a", `${Object.values(BASIS).join(", ")}. A month counts by the days worked. A fixed charge has no worker and comes every month.`],
  ["Prices: Hours a day", "The hours of one man-day, such as 8 or 9. Hours after them are overtime. Empty: 8."],
  ["Prices: Days a month", "A monthly price is divided by this for each day worked, such as 26. Empty: the working days of that month, Monday to Saturday without public holidays."],
  ["Prices: Overtime an hour", "Dollars. Empty: the same as a normal hour."],
  ["Prices: Sunday, Public holiday and Night times", "1.5 means 1.5 times the normal price. Empty: no difference. They do not add up: the highest counts."],
  ["Prices: Night from, Night to", "Such as 22:00 and 07:00"],
];
export const FROM_TO_HELP: [string, string] = ["Prices: From, To", "The first and last day of the price. For a new price add a row with a later From: the days before keep the old price. To can stay empty."];

export function setupSheets(s: ClaimSetup): Sheets {
  const sheet = (id: string | null) => s.sheets.find((x) => x.id === id)?.name ?? null;
  return [
    {
      sheet: "Prices",
      data: [PRICE_COLUMNS, ...s.sheets.flatMap((x) => s.lines.filter((l) => l.sheet_id === x.id)).map((l): Cell[] => [
        sheet(l.sheet_id), l.basis === "fixed" ? null : (s.roles.find((r) => r.id === l.role_id)?.name ?? OTHER_ROLES), l.name, BASIS[l.basis],
        ...priceCells(l),
      ])],
    },
    { sheet: "Claim sheets", data: [["Claim sheet", "Client"], ...s.sheets.map((x): Cell[] => [x.name, s.clients.find((c) => c.id === x.client_id)?.name ?? null])] },
    { sheet: "Packages", data: [["Package", "Name", "Site", "Claim sheet"], ...s.packages.filter((p) => p.is_active || p.sheet_id).map((p): Cell[] => [p.code, p.name, p.site, sheet(p.sheet_id)])] },
    {
      sheet: "How to fill in",
      data: [
        ["Column", "What to write"],
        ["Claim sheets", "One row for each quotation or order, such as ABC-02, with the client you bill. New sheets and clients are added."],
        ["Packages", "Write the claim sheet of each package. Empty means none, so nothing can be claimed for it."],
        ["Prices: Role", `${OTHER_ROLES} for every role without a row of its own, or one of: ${s.roles.filter((r) => r.is_active).map((r) => r.name).join(", ")}. Empty for a fixed charge.`],
        ["Prices: Description", "What the claim calls it. Empty: the name of the role. A fixed charge needs one, such as Toiletries."],
        ...PRICE_HELP,
        ["Prices: Ordered, Used before", "The quantity on the order, and what was claimed before Site Pulse. Man-days, hours or man-months; overtime in hours."],
        FROM_TO_HELP,
        ["A row that is not in this file", "Stays as it is. To delete a price or a sheet, use the page."],
      ],
    },
  ];
}

/** "22:00", also from a cell that Excel keeps as a time. */
function timeOf(c: Cell | undefined): string | null {
  if (c instanceof Date) return c.toISOString().slice(11, 16);
  if (typeof c === "number" && c >= 0 && c < 1) return new Date(Math.round(c * 1440) * 60_000).toISOString().slice(11, 16);
  const s = words(c).replace(".", ":");
  return s === "" ? null : s.padStart(5, "0");
}

/** The price that this one is, when it is there already: the same sheet, role or charge, and first day. */
export const sameLine = (lines: ClaimLine[], sheetId: string | undefined, l: Pick<ClaimLineInput, "basis" | "role_id" | "name" | "from_date">) =>
  lines.find((x) => x.sheet_id === sheetId && x.from_date === l.from_date && (x.basis === "fixed") === (l.basis === "fixed") && (l.basis === "fixed" ? x.name!.toLowerCase() === l.name?.toLowerCase() : x.role_id === l.role_id));

export const basisOf = (c: Cell | undefined) => (Object.keys(BASIS) as (keyof typeof BASIS)[]).find((b) => plain(BASIS[b]) === plain(words(c)));
/** The cells of a price, for the schema to check. */
export const readPrice = (get: (column: string) => Cell | undefined, columns = COLUMNS): Record<string, unknown> =>
  Object.fromEntries(columns.map(([name, key, type]): [Column, unknown] => {
    const c = get(name);
    return [key, type === "number" ? (numberOf(c) ?? EMPTY[key] ?? null) : type === "time" ? timeOf(c) : type === "date" && words(c) ? dateOf(c) : words(c) || (key === "from_date" ? "" : null)];
  }));
/** Whether two prices are for the same thing from the same day. */
export const samePrice = (a: Pick<ClaimLineInput, "sheet" | "from_date" | "basis" | "name" | "role_id">, b: typeof a) =>
  a.sheet === b.sheet && a.from_date === b.from_date && (a.basis === "fixed") === (b.basis === "fixed") && (a.basis === "fixed" ? a.name!.toLowerCase() === b.name!.toLowerCase() : a.role_id === b.role_id);

export type ParsedClaims = ClaimsInput & { errors: string[] };
export function parseClaims(file: Sheets, s: ClaimSetup): ParsedClaims {
  const errors: string[] = [];
  const rows = reader(table(file, "Prices"), PRICE_COLUMNS, "Prices", errors);
  const names = reader(table(file, "Claim sheets"), ["Claim sheet", "Client"], "Claim sheets", errors);
  const places = reader(table(file, "Packages"), ["Package", "Claim sheet"], "Packages", errors);
  if (errors.length === 0 && rows.length + names.length + places.length === 0) errors.push("This file has no claim sheets. Download the file here, fill it in, and upload it again.");

  const clients: ClaimsInput["clients"] = [];
  const sheets: ClaimsInput["sheets"] = [];
  const known = new Map(s.sheets.map((x) => [x.name.toLowerCase(), x.name]));
  for (const { row, get } of names) {
    const [name, typed] = [words(get("Claim sheet")), words(get("Client"))];
    const old = s.sheets.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!name || !typed) errors.push(`Claim sheets, row ${row}: write the claim sheet and its client.`);
    else if (name.length > 120 || typed.length > 120) errors.push(`Claim sheets, row ${row}: the name is too long.`);
    else if (sheets.some((x) => x.name.toLowerCase() === name.toLowerCase())) errors.push(`Claim sheets, row ${row}: ${name} is in the sheet twice.`);
    else {
      let client = [...s.clients, ...clients].find((c) => c.name.toLowerCase() === typed.toLowerCase())?.name;
      if (!client) { client = typed; clients.push({ name: typed }); }
      known.set(name.toLowerCase(), old?.name ?? name);
      sheets.push({ ...(old && { id: old.id }), name: old?.name ?? name, client });
    }
  }

  const packages: ClaimsInput["packages"] = [];
  for (const { row, get } of places) {
    const [code, name] = [words(get("Package")), words(get("Claim sheet"))];
    const found = s.packages.find((p) => plain(p.code) === plain(code));
    if (!found) errors.push(`Packages, row ${row}: there is no package ${code}.`);
    else if (packages.some((p) => p.package_id === found.id)) errors.push(`Packages, row ${row}: ${found.code} is in the sheet twice.`);
    else if (name && !known.has(name.toLowerCase())) errors.push(`Packages, row ${row}: ${name} is not in the sheet Claim sheets.`);
    else packages.push({ package_id: found.id, sheet: name ? known.get(name.toLowerCase())! : null });
  }

  const lines: ClaimLineInput[] = [];
  for (const { row, get } of rows) {
    const problem = (message: string) => void errors.push(`Prices, row ${row}: ${message}`);
    const sheet = known.get(words(get("Claim sheet")).toLowerCase());
    const basis = basisOf(get("Price for a"));
    const typed = words(get("Role"));
    const role = basis === "fixed" || plain(typed) === plain(OTHER_ROLES) ? null : s.roles.find((r) => plain(r.name) === plain(typed));
    if (!sheet) { problem(words(get("Claim sheet")) ? `${words(get("Claim sheet"))} is not in the sheet Claim sheets.` : "write the claim sheet."); continue; }
    if (!basis) { problem(`write what the price is for: ${Object.values(BASIS).join(", ")}.`); continue; }
    if (role === undefined) { problem(typed ? `there is no role ${typed}. Add it on the Trades page first.` : `write the role, or ${OTHER_ROLES}.`); continue; }
    const parsed = claimLineSchema.safeParse({ sheet, role_id: role?.id ?? null, name: words(get("Description")) || null, basis, ...readPrice(get) });
    if (!parsed.success) { problem(parsed.error.issues[0].message); continue; }
    const line = parsed.data;
    if (lines.some((l) => samePrice(l, line))) { problem("this price is in the file twice."); continue; }
    const old = sameLine(s.lines, s.sheets.find((x) => x.name === sheet)?.id, line);
    lines.push({ ...(old && { id: old.id }), ...line });
  }
  return { clients, sheets, packages, lines, errors };
}

const LABELS: [string, Column | "basis"][] = [["Price for a", "basis"], ["Description", "name"], ...COLUMNS.map(([name, key]): [string, Column] => [name, key])];
const shown = (key: Column | "basis", v: unknown) =>
  v === null || v === undefined ? "empty" : key === "basis" ? BASIS[v as keyof typeof BASIS] : key === "price" || key === "ot_price" ? money(Number(v)) : key === "from_date" || key === "to_date" ? formatDate(String(v)) : String(v);
const same = (key: Column | "basis", a: unknown, b: unknown) => (a === null || b === null || typeof b !== "number" ? a === b : Math.abs(Number(a) - b) < (key.endsWith("_times") ? 0.000001 : 0.00005));
export const lineChanges = (lines: ClaimLineInput[], before: ClaimLine[], roles: { id: string; name: string }[]) =>
  lines.map((l) => {
    const old = before.find((x) => x.id === l.id);
    const changes = LABELS.flatMap(([label, key]) =>
      old ? (same(key, old[key], l[key]) ? [] : [`${label}: ${shown(key, old[key])} → ${shown(key, l[key])}`]) : l[key] === null || key === "from_date" || key === "name" || l[key] === 0 || (key === "day_hours" && l.basis === "fixed") ? [] : [`${label}: ${shown(key, l[key])}`]);
    return { name: `${l.sheet}, ${lineName(l, roles)}, from ${formatDate(l.from_date)}`, changes };
  }).filter((c) => c.changes.length > 0);

/** What saving these would change, in words. */
export function claimChanges(parsed: ClaimsInput, s: ClaimSetup): { name: string; changes: string[] }[] {
  const sheet = (id: string | null | undefined) => s.sheets.find((x) => x.id === id);
  const client = (id: string | undefined) => s.clients.find((c) => c.id === id)?.name ?? "";
  return [
    { name: "New clients", changes: parsed.clients.filter((c) => !c.id).map((c) => c.name) },
    { name: "Claim sheets", changes: parsed.sheets.flatMap((x) => { const before = client(sheet(x.id)?.client_id); return !x.id ? [`${x.name}: new, for ${x.client}`] : before === x.client ? [] : [`${x.name}: ${before} → ${x.client}`]; }) },
    { name: "Claim sheets of packages", changes: parsed.packages.flatMap((p) => { const old = s.packages.find((x) => x.id === p.package_id)!; const before = sheet(old.sheet_id)?.name ?? null; return before === p.sheet ? [] : [`${old.code}: ${before ?? "none"} → ${p.sheet ?? "none"}`]; }) },
    ...lineChanges(parsed.lines, s.lines, s.roles),
  ].filter((c) => c.changes.length > 0);
}

// ------------------------------------------------------------- the monthly claim

export const claimSheets = (sheet: string, client: string, month: string, until: string, items: ClaimItem[], days: ClaimDay[]): Sheets =>
  monthSheets("Claim", [["Claim sheet", sheet], ["Client", client]], month, until, items, days, true);

/** A month of a claim sheet or a subcontractor: quantity x price, and then every day. */
export function monthSheets(name: string, about: Cell[][], month: string, until: string, items: ClaimItem[], days: ClaimDay[], withOrder = false, below: [string, number][] = []): Sheets {
  const order = (...cells: Cell[]) => (withOrder ? cells : []);
  return [
    {
      sheet: name,
      title: [...about, ["Month", monthName(month)], ["Up to", excelDate(until)], []],
      data: [
        ["Item", ...order("Item code"), "Description", "Unit", "Quantity", "Unit price (SGD)", "Amount (SGD)", ...order("Ordered", "Used so far", "Left")],
        ...items.map((i, n): Cell[] => [n + 1, ...order(i.code), i.name, i.unit, i.qty, i.price, i.amount, ...order(i.ordered, i.used, i.ordered === null || i.used === null ? null : Math.round((i.ordered - i.used) * 100) / 100)]),
        ...[["Total before GST", claimTotal(items)] as [string, number], ...below].map(([words, amount]): Cell[] => [null, ...order(null), words, null, null, null, amount, ...order(null, null, null)]),
      ],
    },
    { sheet: "Every day", data: [["Date", "Worker ID", "Name", "Role", "Package", "Quantity", "Unit", "Overtime hours", "Amount (SGD)"], ...days.map((d): Cell[] => [excelDate(d.day), d.code, d.worker, d.role, d.package, d.qty, d.unit, d.ot || null, d.amount])] },
  ];
}

// ------------------------------------------------------------------- the report

const cents = (n: number | null) => (n === null ? null : Math.round(n * 100) / 100);
const totalSheet = (name: string, list: Total[], total: Total): Sheets[number] => ({
  sheet: `By ${name.toLowerCase()}`.replace("'", ""),
  data: [
    [name, "Workers", "Days worked", "Hours", "Claimed", "Workers' pay", "Subcontractors", "Company cost", "Margin", "Rows left out of the money"],
    ...[...list, total].map((t): Cell[] => [t.name, t.workers, t.days, t.hours, t.claimed, t.pay, t.sub, t.cost, t.difference, t.missing || null]),
  ],
});
/** The totals on the dashboard. */
export const dashboardSheets = (groups: [string, Total[]][], total: Total): Sheets => groups.map(([name, list]) => totalSheet(name, list, total));

/** Every day, and then the totals of each kind. */
export function reportSheets(rows: ReportRow[]): Sheets {
  return [
    {
      sheet: "Every day",
      data: [
        ["Date", "Worker ID", "Name", "Worker's company", "Site", "Package", "Role claimed", "Client", "Claim sheet", "NT", "OT", "Bonus", "Other", "Hours", "Claimed", "Workers' pay", "Subcontractors", "Company cost", "Margin", "Remark"],
        ...rows.map((r): Cell[] => [
          excelDate(r.day), r.code, r.worker, r.company, r.site, r.package, r.role, r.client, r.sheet, ...[r.hours.nt, r.hours.ot, r.hours.bonus, r.hours.other, hoursOf(r.hours)].map(cents),
          cents(r.claimed), cents(r.pay), cents(r.sub), cents(r.cost), cents(r.problems.length > 0 ? null : difference(r)), [r.off, ...r.problems.map((p) => PROBLEMS[p])].filter(Boolean).join(", "),
        ]),
      ],
    },
    ...(Object.keys(GROUPS) as Group[]).map((g) => totalSheet(GROUPS[g], totalsBy(rows, g), totalOf(rows))),
  ];
}
