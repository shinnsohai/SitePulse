import { difference, GROUPS, type Group, hoursOf, PROBLEMS, type ReportRow, totalOf, totalsBy } from "@/lib/claims";
import { claimRateSchema, type ClaimRateInput, type ClaimsInput } from "@/lib/claims-schema";
import type { ClaimRate, Client } from "@/lib/database.types";
import { formatDate } from "@/lib/dates";
import { inForce, money } from "@/lib/pay";
import { type Cell, dateOf, excelDate, numberOf, reader, type Sheets, table, words } from "@/lib/pay-excel";
import { plain } from "@/lib/pay-schema";

// The Excel files of the claims pages, as plain tables. table-file.ts reads and writes the files.

export type Named = { id: string; name: string };
export type ClaimSetup = {
  clients: Client[];
  packages: { id: string; code: string; name: string; site: string | null; is_active: boolean; client_id: string | null }[];
  roles: (Named & { is_active: boolean })[];
  rates: ClaimRate[];
};

const ALL = "All";
export const RATE_FIELDS = { nt: "NT", ot: "OT", bonus: "Bonus", sunday: "Sunday", holiday: "Public holiday" } as const;
export type RateField = keyof typeof RATE_FIELDS;
const FIELDS = Object.keys(RATE_FIELDS) as RateField[];
const RATE_COLUMNS = ["Client", "Package", "Role", "From", ...Object.values(RATE_FIELDS)];

/** By client, then package and role with "all" first, then date. */
export function sortRates(rates: ClaimRate[], s: ClaimSetup): ClaimRate[] {
  const name = (list: Named[], id: string | null) => list.find((x) => x.id === id)?.name ?? "";
  const codes = s.packages.map((p) => ({ id: p.id, name: p.code }));
  const key = (r: ClaimRate) => [name(s.clients, r.client_id), name(codes, r.package_id), name(s.roles, r.role_id), r.from_date];
  return [...rates].sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    const at = x.findIndex((v, i) => v !== y[i]);
    return at < 0 ? 0 : x[at].localeCompare(y[at], "en", { numeric: true });
  });
}

export function rateSheets(s: ClaimSetup): Sheets {
  const client = (id: string | null) => s.clients.find((c) => c.id === id)?.name ?? null;
  return [
    {
      sheet: "Claim rates",
      data: [RATE_COLUMNS, ...sortRates(s.rates, s).map((r): Cell[] => [
        client(r.client_id), s.packages.find((p) => p.id === r.package_id)?.code ?? ALL, s.roles.find((x) => x.id === r.role_id)?.name ?? ALL, excelDate(r.from_date),
        ...FIELDS.map((f) => (r[f] === null ? null : Number(r[f]))),
      ])],
    },
    { sheet: "Packages", data: [["Package", "Name", "Site", "Client"], ...s.packages.filter((p) => p.is_active || p.client_id).map((p): Cell[] => [p.code, p.name, p.site, client(p.client_id)])] },
    {
      sheet: "How to fill in",
      data: [
        ["Column", "What to write"],
        ["Client", "Who you bill. A name that is not in Site Pulse yet is added."],
        ["Package", "The package code, or All for every package of the client"],
        ["Role", `All for every role without a rate of its own, or one of: ${s.roles.filter((r) => r.is_active).map((r) => r.name).join(", ")}`],
        ["From", "The day that the rate starts. For a new rate add a row with a later day: the days before keep the old rate."],
        ["NT, OT, Bonus", "Dollars an hour. OT left empty is charged as NT, and Bonus left empty as OT."],
        ["Sunday, Public holiday", "Dollars an hour for all hours of that day. Left empty, the day is charged like any other day."],
        ["The sheet Packages", "Write the client of each package. Empty means no client, so nothing can be claimed for it."],
        ["A rate or package that is not in this file", "Stays as it is. To delete a rate, use the page."],
      ],
    },
  ];
}

export type ParsedClaims = ClaimsInput & { errors: string[] };
export function parseClaims(sheets: Sheets, s: ClaimSetup): ParsedClaims {
  const errors: string[] = [];
  const rows = reader(table(sheets, "Claim rates"), RATE_COLUMNS, "Claim rates", errors);
  const places = reader(table(sheets, "Packages"), ["Package", "Client"], "Packages", errors);
  if (errors.length === 0 && rows.length + places.length === 0) errors.push("This file has no claim rates. Download the file here, fill it in, and upload it again.");
  const pkg = (code: string) => s.packages.find((p) => plain(p.code) === plain(code));

  const names = new Map(s.clients.map((c) => [c.name.toLowerCase(), c.name]));
  const clients: ClaimsInput["clients"] = [];
  const clientOf = (typed: string) => {
    const key = typed.toLowerCase();
    if (!names.has(key)) {
      names.set(key, typed);
      clients.push({ name: typed });
    }
    return names.get(key)!;
  };

  const packages: ClaimsInput["packages"] = [];
  for (const { row, get } of places) {
    const found = pkg(words(get("Package")));
    const client = words(get("Client"));
    if (!found) errors.push(`Packages, row ${row}: there is no package ${words(get("Package"))}.`);
    else if (packages.some((p) => p.package_id === found.id)) errors.push(`Packages, row ${row}: ${found.code} is in the sheet twice.`);
    else if (client.length > 120) errors.push(`Packages, row ${row}: the name of the client is too long.`);
    else packages.push({ package_id: found.id, client: client ? clientOf(client) : null });
  }

  const rates: ClaimRateInput[] = [];
  const isAll = (v: string) => v === "" || plain(v) === plain(ALL);
  for (const { row, get } of rows) {
    const problem = (message: string) => void errors.push(`Claim rates, row ${row}: ${message}`);
    const [client, code, roleName] = [words(get("Client")), words(get("Package")), words(get("Role"))];
    const place = isAll(code) ? null : pkg(code);
    const role = isAll(roleName) ? null : s.roles.find((r) => plain(r.name) === plain(roleName));
    if (!client) { problem("write the client."); continue; }
    if (place === undefined) { problem(`there is no package ${code}.`); continue; }
    if (role === undefined) { problem(`there is no role ${roleName}. Add it on the Trades page first.`); continue; }
    const parsed = claimRateSchema.safeParse({ client, package_id: place?.id ?? null, role_id: role?.id ?? null, from_date: dateOf(get("From")), ...Object.fromEntries(FIELDS.map((f) => [f, numberOf(get(RATE_FIELDS[f]))])) });
    if (!parsed.success) { problem(parsed.error.issues[0].message); continue; }
    const rate = { ...parsed.data, client: clientOf(client) };
    if (rates.some((r) => r.client === rate.client && r.package_id === rate.package_id && r.role_id === rate.role_id && r.from_date === rate.from_date)) { problem("this rate is in the file twice."); continue; }
    rates.push(rate);
  }
  // Each rate is compared with the one before it, so the earlier one is saved first.
  rates.sort((a, b) => a.from_date.localeCompare(b.from_date));
  return { clients, packages, rates, errors };
}

/** What saving these would change, in words. */
export function claimChanges(parsed: ClaimsInput, s: ClaimSetup): { name: string; changes: string[] }[] {
  const client = (id: string | null | undefined) => s.clients.find((c) => c.id === id)?.name ?? null;
  const shown = (v: number | null | undefined) => (v === null || v === undefined ? "empty" : money(Number(v)));
  const ofPackages = parsed.packages.flatMap((p) => {
    const old = s.packages.find((x) => x.id === p.package_id)!;
    const before = client(old.client_id);
    return before === p.client ? [] : [`${old.code}: ${before ?? "no client"} → ${p.client ?? "no client"}`];
  });
  const earlier: (ClaimRateInput | (RateValuesOf & { client: string | null }))[] = s.rates.map((r) => ({ ...r, client: client(r.client_id) }));
  const ofRates = parsed.rates.map((r) => {
    const same = earlier.filter((x) => x.client === r.client && x.package_id === r.package_id && x.role_id === r.role_id);
    const old = inForce(same, r.from_date);
    const changes = FIELDS.filter((f) => (old?.[f] == null ? null : Number(old[f])) !== r[f]).map((f) => `${RATE_FIELDS[f]}: ${old ? `${shown(old[f])} → ` : ""}${shown(r[f])}`);
    earlier.splice(0, earlier.length, ...earlier.filter((x) => !(same.includes(x) && x.from_date === r.from_date)), r);
    const name = [r.client, s.packages.find((p) => p.id === r.package_id)?.code ?? "all packages", s.roles.find((x) => x.id === r.role_id)?.name ?? "all roles"].join(", ");
    return { name: `${name}, from ${formatDate(r.from_date)}`, changes };
  });
  return [{ name: "New clients", changes: parsed.clients.filter((c) => !c.id).map((c) => c.name) }, { name: "Clients of packages", changes: ofPackages }, ...ofRates].filter((c) => c.changes.length > 0);
}
type RateValuesOf = Pick<ClaimRate, "package_id" | "role_id" | "from_date" | RateField>;

// ------------------------------------------------------------------- the report

const cents = (n: number | null) => (n === null ? null : Math.round(n * 100) / 100);
/** Every day, and then the totals of each kind. */
export function reportSheets(rows: ReportRow[]): Sheets {
  const totals = (group: Group): Sheets[number] => ({
    sheet: `By ${GROUPS[group].toLowerCase()}`.replace("'", ""),
    data: [
      [GROUPS[group], "Workers", "Days worked", "Hours", "Claimed", "Pay", "Company cost", "Difference", "Rows left out of the money"],
      ...[...totalsBy(rows, group), totalOf(rows)].map((t): Cell[] => [t.name, t.workers, t.days, t.hours, t.claimed, t.pay, t.cost, t.difference, t.missing || null]),
    ],
  });
  return [
    {
      sheet: "Every day",
      data: [
        ["Date", "Worker ID", "Name", "Worker's company", "Site", "Package", "Role claimed", "Client", "NT", "OT", "Bonus", "Other", "Hours", "Claimed", "Pay", "Company cost", "Difference", "Remark"],
        ...rows.map((r): Cell[] => [
          excelDate(r.day), r.code, r.worker, r.company, r.site, r.package, r.role, r.client, ...[r.hours.nt, r.hours.ot, r.hours.bonus, r.hours.other, hoursOf(r.hours)].map(cents),
          cents(r.claimed), cents(r.pay), cents(r.cost), cents(r.problems.length > 0 ? null : difference(r)), [r.off, ...r.problems.map((p) => PROBLEMS[p])].filter(Boolean).join(", "),
        ]),
      ],
    },
    ...(Object.keys(GROUPS) as Group[]).map(totals),
  ];
}
