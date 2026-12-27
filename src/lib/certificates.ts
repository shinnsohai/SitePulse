import type { Certificate, CertificateRow } from "@/lib/database.types";
import { formatDate } from "@/lib/dates";
import { expiryStep } from "@/lib/expiry";

/** In a worker's permit_expiry, in place of a date. */
export const NO_EXPIRY = "none";

export type Expiry = Pick<Certificate, "expires_on" | "no_expiry">;
export const expiryLabel = (c: Expiry) => (c.no_expiry ? "No expiry" : c.expires_on ? formatDate(c.expires_on) : "Not recorded");

/** What a worker's permit_expiry says about one certificate. */
export const heldExpiry = (value: string | undefined): Expiry => ({
  expires_on: value && value !== NO_EXPIRY ? value : null,
  no_expiry: value === NO_EXPIRY,
});

/** One that nobody ever put a file or a date on says nothing once it is over. */
export const isWorthKeeping = (c: Pick<Certificate, "files"> & Expiry) => c.files.length > 0 || c.no_expiry || c.expires_on !== null;

export const isPdf = (path: string) => path.endsWith(".pdf");

type Shown = Pick<CertificateRow, "status" | "files" | "sent_by_worker"> & Expiry;
/** The choices of the "Show" filter. */
export const CERTIFICATE_FILTERS: Record<string, { label: string; test: (c: Shown, today: string) => boolean }> = {
  waiting: { label: "Waiting for check", test: (c) => c.status === "Waiting" },
  expired: { label: "Expired", test: (c, today) => c.status === "Accepted" && c.expires_on !== null && c.expires_on < today },
  expiring: {
    label: "Expiring in 60 days",
    test: (c, today) => c.status === "Accepted" && c.expires_on !== null && c.expires_on >= today && expiryStep(c.expires_on, today) !== null,
  },
  undated: { label: "Expiry not recorded", test: (c) => c.status === "Accepted" && !c.no_expiry && c.expires_on === null },
  lasting: { label: "No expiry", test: (c) => c.status === "Accepted" && c.no_expiry },
  "no-file": { label: "No file", test: (c) => c.files.length === 0 },
};
