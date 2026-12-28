import type { WorkerCompanies } from "@/lib/database.types";

/** A worker with neither a Work Permit company nor a payout company. */
export const NO_COMPANY = "No company";

/** Whether either company of a worker is one of these. An empty list means no limit. */
export const ofCompanies = (w: WorkerCompanies, companies: string[]) =>
  companies.length === 0 ||
  companies.some((c) => (c === NO_COMPANY ? !w.named_employer && !w.payout_company : c === w.named_employer || c === w.payout_company));

/** The same for .or(). A name may hold commas, spaces and brackets. */
export const companyCondition = (companies: string[]) =>
  companies.flatMap((c) => ["named_employer", "payout_company"].map((column) => `${column}.eq."${c.replace(/["\\]/g, "\\$&")}"`)).join(",");
