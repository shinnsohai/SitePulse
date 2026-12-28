import type { CertificateRow } from "@/lib/database.types";
import { expiryLabel, isPdf } from "@/lib/certificates";

export type ZipCertificate = Pick<
  CertificateRow,
  "worker_id" | "worker_code" | "worker_name" | "trade" | "certificate" | "expires_on" | "no_expiry" | "files" | "status"
>;
/** `path` is where it is stored, `name` what it is called in the folder. */
export type ZipFile = { path: string; name: string };
export type ZipWorker = { folder: string; files: ZipFile[]; certificates: ZipCertificate[] };

/** Windows and macOS refuse these characters, and names that end in a dot or space. */
const safe = (name: string) =>
  name
    .normalize("NFC")
    .replace(/[\\/:*?"<>|\p{Cc}]/gu, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .replace(/[. ]+$/, "") || "-";

/** The name itself, or with a number behind it when it is taken. Capitals make no difference on Windows. */
function unique(name: string, taken: Set<string>): string {
  let result = name;
  for (let n = 2; taken.has(result.toLowerCase()); n++) result = `${name} (${n})`;
  taken.add(result.toLowerCase());
  return result;
}

const isExpired = (c: ZipCertificate, today: string) => c.expires_on !== null && c.expires_on < today;

/** "Work at Height_exp 2027-06-30", "Hot Work_EXPIRED 2026-01-31", "Signalman_no expiry" */
function baseName(c: ZipCertificate, today: string): string {
  const ending = c.no_expiry ? "no expiry" : !c.expires_on ? "expiry not recorded" : `${isExpired(c, today) ? "EXPIRED" : "exp"} ${c.expires_on}`;
  return `${safe(c.certificate)}_${ending}`;
}

/**
 * One folder for each worker, named ID_NAME, with the certificates they hold now.
 * Ones that wait for a check are left out. Workers without files are kept, for the list.
 */
export function planZip(certificates: ZipCertificate[], today: string): ZipWorker[] {
  const folders = new Set<string>();
  const held = certificates.filter((c) => c.status === "Accepted");
  return [...Map.groupBy(held, (c) => c.worker_id).values()]
    .sort((a, b) => a[0].worker_code.localeCompare(b[0].worker_code, "en", { numeric: true }))
    .map((own) => {
      const names = new Set<string>();
      return {
        folder: unique(`${safe(own[0].worker_code)}_${safe(own[0].worker_name)}`, folders),
        certificates: own,
        files: own.flatMap((c) => {
          const base = unique(baseName(c, today), names);
          return c.files.map((path, i) => ({ path, name: `${base}${c.files.length > 1 ? `_${i + 1}` : ""}.${isPdf(path) ? "pdf" : "jpg"}` }));
        }),
      };
    });
}

/** The list inside the ZIP. `missing` holds the files that could not be downloaded. */
export function zipList(workers: ZipWorker[], missing: Set<string>, today: string): (string | number)[][] {
  return [
    ["Worker ID", "Worker Name", "Trade / Designation", "Certificate", "Expiry", "Expired", "Files", "Folder", "Note"],
    ...workers.flatMap((w) =>
      w.certificates.map((c) => {
        const lost = c.files.filter((f) => missing.has(f)).length;
        return [
          c.worker_code, c.worker_name, c.trade ?? "", c.certificate, expiryLabel(c), isExpired(c, today) ? "Yes" : "", c.files.length - lost,
          w.files.some((f) => !missing.has(f.path)) ? w.folder : "",
          c.files.length === 0 ? "No file" : lost > 0 ? `${lost} could not be downloaded` : "",
        ];
      }),
    ),
  ];
}
