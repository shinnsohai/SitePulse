"use client";

import { createContext, useContext } from "react";
import { MultiSelect, named } from "@/components/admin/multi-select";
import { NO_COMPANY } from "@/lib/companies";

type Access = {
  /** They see every worker, and can change the shared lists. */
  allCompanies: boolean;
  superAdmin?: boolean;
  /** The names of the companies whose workers they see. */
  companies: string[];
};
const AccessContext = createContext<Access>({ allCompanies: true, companies: [] });

/** What the signed-in admin may see. The database enforces it; the screens only leave out what would be refused. */
export const AccessProvider = ({ value, children }: { value: Access; children: React.ReactNode }) => <AccessContext value={value}>{children}</AccessContext>;
export const useAccess = () => useContext(AccessContext);

/** Matches either company of a worker. Hidden from someone who has only one to choose. */
export function CompanyFilter({ value, onChange, className, orNone }: { value: string[]; onChange: (value: string[]) => void; className?: string; orNone?: boolean }) {
  const { allCompanies, companies } = useAccess();
  if (companies.length < 2) return null;
  return (
    <MultiSelect
      label="Company" all="All companies" className={className}
      options={[...companies, ...(orNone && allCompanies ? [NO_COMPANY] : [])].map(named)} value={value} onChange={onChange}
    />
  );
}

/** On the page of a list that this admin can only read. */
export function SharedListNote() {
  if (useAccess().allCompanies) return null;
  return <p className="rounded-lg border bg-card px-4 py-3">All companies share this list, so you can only read it here. Ask a Super Admin to change it.</p>;
}
