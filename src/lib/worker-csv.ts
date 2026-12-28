import Papa from "papaparse";
import { NO_EXPIRY } from "@/lib/certificates";
import { type ImportRow, importRowSchema, workerSchema } from "@/lib/validation";
import { workerSites } from "@/lib/work-scope";

/** What admins have set up. The template, the import and the export all follow it. */
export type KnownNames = {
  trades: string[];
  sites: string[];
  permits: string[];
  companies: string[];
  packages: { code: string; name: string; site: string | null; subs: { id: string; code: string; name: string }[] }[];
  ppe: { name: string; subs: string[] }[];
};
export type ParsedWorkers = { rows: ImportRow[]; errors: string[] };

const HEADERS: Record<string, string> = {
  workerid: "worker_code",
  workercode: "worker_code",
  id: "worker_code",
  fullname: "full_name",
  workername: "full_name",
  name: "full_name",
  fin: "fin",
  finno: "fin",
  nric: "fin",
  trade: "trade",
  tradedesignation: "trade",
  designationtrade: "trade",
  designation: "designation",
  pin: "pin",
  passcode: "pin",
  permit: "permits",
  permits: "permits",
  permitlist: "permits",
  certificate: "permits",
  certificates: "permits",
  certificatelist: "permits",
  namedemployer: "named_employer", // the older heading
  wpcompany: "named_employer",
  workpermitcompany: "named_employer",
  payoutcompany: "payout_company",
  wpno: "wp_no",
  workpermitno: "wp_no",
  wpexpiry: "wp_expires_on",
  wpexpirydate: "wp_expires_on",
  workpermitexpiry: "wp_expires_on",
  nationality: "nationality",
  site: "sites",
  sites: "sites",
  dob: "date_of_birth",
  dateofbirth: "date_of_birth",
  passportno: "passport_no",
  ppe: "ppe_issued",
  ppeissued: "ppe_issued",
  ppeissuedate: "ppe_issued_on",
};
const TEXT = ["full_name", "fin", "pin", "named_employer", "payout_company", "wp_no", "wp_expires_on", "nationality", "date_of_birth", "passport_no"] as const;

const packageColumn = (p: { code: string; site: string | null }) => `Package: ${p.site ? `${p.site} > ` : ""}${p.code}`;
const permitColumn = (name: string) => `Certificate Expiry: ${name}`;
const csvDate = (date: string | null | undefined) => date === NO_EXPIRY ? "No expiry" : date?.split("-").reverse().join("/") ?? "";
const ppeColumn = (p: { name: string }) => `PPE: ${p.name}`;
const DETAIL_COLUMNS = [
  "Worker ID",
  "FIN",
  "Worker Name",
  "Trade / Designation",
  "Certificate List",
  "WP Company",
  "Payout Company",
  "WP No",
  "WP Expiry",
  "Nationality",
  "Site",
  "DOB",
  "Passport No",
];

/** One column for each certificate, package and PPE type, so it changes whenever they do. A package's column also takes its sub-packages. */
export function workerTemplate(lists: KnownNames): string {
  const columns = [
    ...DETAIL_COLUMNS,
    ...lists.permits.map(permitColumn),
    ...lists.packages.map(packageColumn),
    ...lists.ppe.map(ppeColumn),
    "PPE Issue Date",
    "PIN",
  ];
  const example: Record<string, string> = {
    "Worker ID": "W101",
    FIN: "G0000000X",
    "Worker Name": "Example Worker",
    "Trade / Designation": lists.trades[0] ?? "",
    "WP Company": lists.companies[0] ?? "",
    "Payout Company": lists.companies[0] ?? "",
    Site: lists.sites.slice(0, 2).join(";"),
    DOB: "15/03/1990",
    PIN: "4826",
  };
  return tableToCsv([columns, columns.map((c) => example[c] ?? "")]);
}

const clean = (value: string | undefined) =>
  // Undoes the quote that tableToCsv puts before anything a spreadsheet would run.
  (value ?? "").trim().replace(/^'(?=[=+\-@])/, "");
const split = (value: string) => value.split(";").map((s) => s.trim()).filter(Boolean);
const same = (a: string, b: string) => a.toLowerCase() === b.trim().toLowerCase();
const isYes = (value: string) => /^(yes|y|x|1|true)$/i.test(value);
const isNo = (value: string) => /^(no|n|0|false)$/i.test(value);

/**
 * Reads new workers in full. For a worker ID in `existing`, only the filled
 * cells are read, so an empty cell never clears a detail. Names match whatever
 * their capitals; one that is not set up is an error, not a new entry.
 * `mine` holds the companies of an admin who can add workers only to those.
 */
export function parseWorkerCsv(text: string, lists: KnownNames, existing: ReadonlySet<string>, mine: string[] | null = null): ParsedWorkers {
  const { data, meta } = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => HEADERS[h.toLowerCase().replace(/[^a-z]/g, "")] ?? h.trim(),
  });
  const fields = meta.fields ?? [];
  if (!fields.includes("worker_code")) return { rows: [], errors: ["The first row must have a Worker ID column."] };

  const headerErrors: string[] = [];
  const packages: { header: string; pkg: KnownNames["packages"][number] }[] = [];
  const permits: { header: string; name: string }[] = [];
  const ppe: { header: string; type: KnownNames["ppe"][number] }[] = [];
  for (const header of fields) {
    const [, kind, name] = header.match(/^(package|ppe|permit expiry|certificate expiry)\s*:\s*(.+)$/i) ?? [];
    if (!kind) continue;
    // Files made before permits became certificates still work.
    if (/expiry/i.test(kind)) {
      const permit = lists.permits.find((p) => same(p, name));
      if (permit) permits.push({ header, name: permit });
      else headerErrors.push(`The column ${header} is not in your certificates.`);
    } else if (kind.toLowerCase() === "ppe") {
      const type = lists.ppe.find((p) => same(p.name, name));
      if (type) ppe.push({ header, type });
      else headerErrors.push(`The column ${header} is not in your PPE types.`);
    } else {
      // The site before ">" is only there for the reader: a code belongs to one package.
      const typed = name.split(">").at(-1) ?? name;
      const found = lists.packages.find((p) => same(p.code, typed) || same(p.name, typed));
      if (found) packages.push({ header, pkg: found });
      else headerErrors.push(`The column ${header} is not in your packages.`);
    }
  }
  if (headerErrors.length > 0) return { rows: [], errors: headerErrors };

  const rows: ImportRow[] = [];
  const errors: string[] = [];
  const codes = new Set<string>();
  const fins = new Set<string>();

  /** Builds one row, or returns what is wrong with it. */
  const read = (record: Record<string, string>): ImportRow | string => {
    const cell = (header: string) => clean(record[header]);
    const row: ImportRow = { worker_code: cell("worker_code") };
    for (const key of TEXT) if (cell(key)) row[key] = cell(key);
    const typedTrade = cell("trade") || cell("designation");
    if (typedTrade) row.trade = typedTrade;

    const parsed = importRowSchema.safeParse(row);
    if (!parsed.success) return parsed.error.issues[0].message;
    const { worker_code, fin } = parsed.data;
    if (!existing.has(worker_code)) {
      const complete = workerSchema.safeParse({ ...EMPTY_WORKER, ...row });
      if (!complete.success) return complete.error.issues[0].message;
    }
    if (codes.has(worker_code)) return `${worker_code} is repeated.`;
    if (fin && fins.has(fin)) return "This FIN is repeated.";

    if (row.trade) {
      const trade = lists.trades.find((t) => same(t, typedTrade));
      if (!trade) return `${typedTrade} is not in your trade list.`;
      row.trade = trade;
    }
    for (const key of ["named_employer", "payout_company"] as const) {
      if (!row[key]) continue;
      const company = lists.companies.find((c) => same(c, cell(key)));
      if (!company) return `${cell(key)} is not in your companies. A Super Admin can add it.`;
      row[key] = company;
    }
    if (mine && !existing.has(worker_code) && ![row.named_employer, row.payout_company].some((c) => c && mine.includes(c))) {
      return `WP Company or Payout Company must be one of yours: ${mine.join(", ")}.`;
    }
    for (const [key, label] of [["sites", "site"], ["permits", "certificate"]] as const) {
      const names: string[] = [];
      for (const typed of split(cell(key))) {
        const name = lists[key].find((n) => same(n, typed));
        if (!name) return `${typed} is not in your ${label} list.`;
        if (!names.includes(name)) names.push(name);
      }
      if (names.length > 0) row[key] = names;
    }

    const dated = permits.filter((p) => cell(p.header));
    if (dated.length > 0) {
      row.permit_expiry = Object.fromEntries(dated.map((p) => [p.name, cell(p.header)]));
      const checked = importRowSchema.safeParse(row);
      if (!checked.success) return checked.error.issues[0].message;
      // A date also gives the worker that certificate. The server adds it to those an existing worker already has.
      if (row.permits || !existing.has(worker_code)) row.permits = [...new Set([...(row.permits ?? []), ...dated.map((p) => p.name)])];
    }

    const filled = packages.filter((p) => cell(p.header));
    if (filled.length > 0) {
      row.packages = [];
      row.sub_packages = [];
      for (const { header, pkg } of filled) {
        if (isNo(cell(header))) continue;
        row.packages.push(pkg.code);
        for (const typed of split(cell(header))) {
          if (isYes(typed)) continue;
          const sub = pkg.subs.find((s) => same(s.code, typed)) ?? pkg.subs.find((s) => same(s.name, typed));
          if (!sub) return `${typed} is not a sub-package of ${pkg.code}. Write Yes, its sub-packages, or leave it empty.`;
          row.sub_packages.push(sub.id);
        }
      }
    }

    const held: NonNullable<ImportRow["ppe"]> = [];
    const add = (type: KnownNames["ppe"][number], typed: string): string | null => {
      const sub = isYes(typed) ? null : type.subs.find((s) => same(s, typed));
      if (sub === undefined) return `${typed} is not a sub-category of ${type.name}.`;
      held.push({ item: type.name, sub });
      return null;
    };
    for (const typed of split(cell("ppe_issued"))) {
      const at = typed.indexOf(":");
      const name = at < 0 ? typed : typed.slice(0, at);
      const type = lists.ppe.find((p) => same(p.name, name));
      if (!type) return `${name.trim()} is not in your PPE types.`;
      const problem = add(type, at < 0 ? "Yes" : typed.slice(at + 1).trim());
      if (problem) return problem;
    }
    for (const { header, type } of ppe) {
      for (const typed of split(cell(header))) {
        const problem = isNo(typed) ? null : add(type, typed);
        if (problem) return problem;
      }
    }
    if (held.length > 0) {
      row.ppe = held;
      if (cell("ppe_issued_on")) row.ppe_issued_on = cell("ppe_issued_on");
      const checked = importRowSchema.safeParse(row);
      if (!checked.success) return checked.error.issues[0].message;
    }
    codes.add(worker_code);
    if (fin) fins.add(fin);
    return row;
  };

  data.forEach((record, i) => {
    const row = read(record);
    if (typeof row === "string") errors.push(`Row ${i + 2}: ${row}`); // row 1 is the header
    else rows.push(row);
  });
  return { rows, errors };
}

/** Fills the gaps in a new worker, so that the usual checks say what is missing. */
export const EMPTY_WORKER = {
  full_name: "",
  fin: "",
  trade: "",
  pin: "",
  permits: [],
  named_employer: "",
  payout_company: "",
  wp_no: "",
  wp_expires_on: "",
  permit_expiry: {},
  nationality: "",
  sites: [],
  date_of_birth: "",
  passport_no: "",
  packages: [],
  sub_packages: [],
};

export type ExportWorker = {
  worker_code: string;
  full_name: string;
  fin: string | null;
  trade: string | null;
  permits: string[];
  named_employer: string | null;
  payout_company: string | null;
  wp_no: string | null;
  wp_expires_on: string | null;
  permit_expiry: Record<string, string>;
  nationality: string | null;
  sites: string[];
  date_of_birth: string | null;
  passport_no: string | null;
  packages: string[];
  sub_packages: string[];
  ppe: { item: string; sub: string | null }[];
  is_active: boolean;
  enrolled_at: string | null;
};

/** The same columns as the template, apart from the PIN, which nobody can read back. */
export function exportTable(workers: ExportWorker[], lists: Pick<KnownNames, "permits" | "packages" | "ppe">): string[][] {
  const yesNo = (value: boolean) => (value ? "Yes" : "No");
  return [
    [...DETAIL_COLUMNS, ...lists.permits.map(permitColumn), ...lists.packages.map(packageColumn), ...lists.ppe.map(ppeColumn), "Active", "Face Enrolled"],
    ...workers.map((w) => [
      w.worker_code,
      w.fin ?? "",
      w.full_name,
      w.trade ?? "",
      w.permits.join(";"),
      w.named_employer ?? "",
      w.payout_company ?? "",
      w.wp_no ?? "",
      csvDate(w.wp_expires_on),
      w.nationality ?? "",
      workerSites(w, lists.packages).join(";"),
      csvDate(w.date_of_birth),
      w.passport_no ?? "",
      ...lists.permits.map((name) => csvDate(w.permit_expiry[name])),
      ...lists.packages.map((p) => {
        if (!w.packages.includes(p.code)) return "";
        return p.subs.filter((s) => w.sub_packages.includes(s.id)).map((s) => s.code).join(";") || "Yes";
      }),
      ...lists.ppe.map((type) =>
        w.ppe
          .filter((p) => p.item === type.name)
          .map((p) => p.sub ?? "Yes")
          .join(";"),
      ),
      yesNo(w.is_active),
      yesNo(w.enrolled_at !== null),
    ]),
  ];
}

/** The BOM makes Excel read names as UTF-8; escaping stops a name such as "=cmd()" from running. */
export const tableToCsv = (table: string[][]) => `\uFEFF${Papa.unparse(table, { escapeFormulae: true })}`;
