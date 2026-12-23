import type { Worker } from "@/lib/database.types";

export type WorkerDetails = Pick<
  Worker,
  | "fin"
  | "designation"
  | "permit_list"
  | "named_employer"
  | "wp_no"
  | "nationality"
  | "sites"
  | "date_of_birth"
  | "passport_no"
> & {
  /** Names of the PPE the worker holds now. */
  ppe_issued: string[];
};

const LABELS: Record<keyof WorkerDetails, string> = {
  fin: "FIN",
  designation: "Designation",
  permit_list: "Permit list",
  named_employer: "Named employer",
  wp_no: "WP No",
  nationality: "Nationality",
  sites: "Site",
  date_of_birth: "Date of birth",
  passport_no: "Passport No",
  ppe_issued: "PPE issued",
};

/** The details still to be filled in. S and T numbers are citizens and PRs, who hold no work permit. */
export function missingDetails(worker: WorkerDetails): string[] {
  const noPermit = /^[ST]/.test(worker.fin ?? "");
  return (Object.keys(LABELS) as (keyof WorkerDetails)[])
    .filter((key) => !worker[key]?.length && !(key === "wp_no" && noPermit))
    .map((key) => LABELS[key]);
}

/** Enough to tell workers apart without showing the whole number on screen. */
export const maskFin = (fin: string) => `•••••${fin.slice(-4)}`;
