import Papa from "papaparse";
import { type WorkerInput, workerSchema } from "@/lib/validation";

const HEADERS: Record<string, keyof WorkerInput> = {
  workerid: "worker_code",
  workercode: "worker_code",
  id: "worker_code",
  fullname: "full_name",
  name: "full_name",
  trade: "trade",
  pin: "pin",
  passcode: "pin",
};

export const WORKER_CSV_TEMPLATE = "Worker ID,Full Name,Trade,PIN\r\nW101,Example Worker,Rigger,4826\r\n";

export type ParsedWorkers = { rows: WorkerInput[]; errors: string[] };

/** Trades match whatever their capitals; one that is not in the list is an error, not a new trade. */
export function parseWorkerCsv(text: string, trades: string[]): ParsedWorkers {
  const { data, meta } = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => HEADERS[h.toLowerCase().replace(/[^a-z]/g, "")] ?? h,
  });
  const missing = (["worker_code", "full_name", "trade", "pin"] as const).filter((h) => !meta.fields?.includes(h));
  if (missing.length > 0) {
    return { rows: [], errors: ["The first row must have these columns: Worker ID, Full Name, Trade, PIN."] };
  }

  const rows: WorkerInput[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  const known = new Map(trades.map((t) => [t.toLowerCase(), t]));
  data.forEach((record, i) => {
    const row: WorkerInput = {
      worker_code: record.worker_code ?? "",
      full_name: record.full_name ?? "",
      trade: record.trade ?? "",
      pin: record.pin ?? "",
    };
    const line = `Row ${i + 2}`; // row 1 is the header
    const trade = known.get(row.trade.trim().toLowerCase());
    const parsed = workerSchema.safeParse(row);
    if (!parsed.success) errors.push(`${line}: ${parsed.error.issues[0].message}`);
    else if (seen.has(parsed.data.worker_code)) errors.push(`${line}: ${parsed.data.worker_code} is repeated.`);
    else if (!trade) errors.push(`${line}: ${parsed.data.trade} is not in your trade list.`);
    else {
      seen.add(parsed.data.worker_code);
      rows.push({ ...row, trade });
    }
  });
  return { rows, errors };
}
