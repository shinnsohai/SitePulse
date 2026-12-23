import Papa from "papaparse";
import { type ImportRow, importRowSchema } from "@/lib/validation";

const HEADERS: Record<string, keyof ImportRow> = {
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
  pin: "pin",
  passcode: "pin",
  designation: "designation",
  permitlist: "permit_list",
  namedemployer: "named_employer",
  wpno: "wp_no",
  workpermitno: "wp_no",
  nationality: "nationality",
  site: "sites",
  sites: "sites",
  dob: "date_of_birth",
  dateofbirth: "date_of_birth",
  passportno: "passport_no",
  ppe: "ppe_issued",
  ppeissued: "ppe_issued",
};

export const WORKER_CSV_TEMPLATE =
  "Worker ID,FIN,Worker Name,Trade,Designation,Permit List,Named Employer,WP No,Nationality,Site,DOB,Passport No,PPE Issued,PIN\r\n" +
  "W101,G0000000X,Example Worker,Rigger,Rigger,,Example Pte Ltd,,,,15/03/1990,,,4826\r\n";

export type ParsedWorkers = { rows: ImportRow[]; errors: string[] };
/** The names an import may use. */
export type KnownNames = { trades: string[]; sites: string[]; ppe: string[] };

/** Names match whatever their capitals; one that is not in its list is an error, not a new entry. */
export function parseWorkerCsv(text: string, lists: KnownNames): ParsedWorkers {
  const { data, meta } = Papa.parse<Partial<Record<keyof ImportRow, string>>>(text, {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => HEADERS[h.toLowerCase().replace(/[^a-z]/g, "")] ?? h,
  });
  const missing = (["worker_code", "full_name", "fin", "trade", "pin"] as const).filter((h) => !meta.fields?.includes(h));
  if (missing.length > 0) {
    return { rows: [], errors: ["The first row must have these columns: Worker ID, FIN, Worker Name, Trade, PIN."] };
  }

  const rows: ImportRow[] = [];
  const errors: string[] = [];
  const codes = new Set<string>();
  const fins = new Set<string>();
  const index = (names: string[]) => new Map(names.map((name) => [name.toLowerCase(), name]));
  const known = { trade: index(lists.trades), site: index(lists.sites), PPE: index(lists.ppe) };
  const split = (value = "") => value.split(";").map((s) => s.trim()).filter(Boolean);

  data.forEach((record, i) => {
    const row: ImportRow = {
      worker_code: record.worker_code ?? "",
      full_name: record.full_name ?? "",
      fin: record.fin ?? "",
      trade: record.trade ?? "",
      pin: record.pin ?? "",
      designation: record.designation ?? "",
      permit_list: record.permit_list ?? "",
      named_employer: record.named_employer ?? "",
      wp_no: record.wp_no ?? "",
      nationality: record.nationality ?? "",
      sites: split(record.sites),
      date_of_birth: record.date_of_birth ?? "",
      passport_no: record.passport_no ?? "",
      ppe_issued: split(record.ppe_issued),
    };
    const problem = (message: string) => void errors.push(`Row ${i + 2}: ${message}`); // row 1 is the header
    const parsed = importRowSchema.safeParse(row);
    if (!parsed.success) return problem(parsed.error.issues[0].message);
    const { worker_code, fin, trade, sites, ppe_issued } = parsed.data;
    if (codes.has(worker_code)) return problem(`${worker_code} is repeated.`);
    if (fins.has(fin)) return problem("This FIN is repeated.");
    for (const [list, names] of [["trade", [trade]], ["site", sites], ["PPE", ppe_issued]] as const) {
      const unknown = names.find((name) => !known[list].has(name.toLowerCase()));
      if (unknown) return problem(`${unknown} is not in your ${list} list.`);
    }
    codes.add(worker_code);
    fins.add(fin);
    const listed = (list: keyof typeof known, name: string) => known[list].get(name.toLowerCase()) ?? name;
    rows.push({
      ...row,
      trade: listed("trade", trade),
      sites: sites.map((name) => listed("site", name)),
      ppe_issued: ppe_issued.map((name) => listed("PPE", name)),
    });
  });
  return { rows, errors };
}
