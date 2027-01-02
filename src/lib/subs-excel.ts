import { OTHER_ROLES } from "@/lib/claim-sheets";
import { basisOf, BASIS, type Column, COLUMNS, FROM_TO_HELP, PRICE_HELP, priceCells, readPrice, sameLine, samePrice } from "@/lib/claims-excel";
import { claimLineSchema, type ClaimLineInput } from "@/lib/claims-schema";
import type { ClaimLine } from "@/lib/database.types";
import { type Cell, reader, type Sheets, table, words } from "@/lib/pay-excel";
import { plain } from "@/lib/pay-schema";

// The Excel file of subcontractors' prices. Like the one of claim sheets, without what has to do with an order.

type Named = { id: string; name: string };
export type SubSetup = {
  subs: Named[];
  /** Companies that are not subcontractors. */
  others: Named[];
  roles: (Named & { is_active: boolean })[];
  /** Everyone who works for a subcontractor. */
  workers: { id: string; code: string; name: string; is_active: boolean; sub_id: string }[];
  /** From subLines: the sheet is the subcontractor, and a worker with their own price stands in the place of a role. */
  lines: ClaimLine[];
};
/** What the prices can be for, by ID. */
export const withWorkers = (s: Pick<SubSetup, "roles" | "workers">): Named[] => [...s.roles, ...s.workers.map((w) => ({ id: w.id, name: `${w.name} (${w.code})` }))];

const NOT_HERE: Column[] = ["code", "ot_code", "ordered", "ot_ordered", "used_before", "ot_used_before"];
const MINE = COLUMNS.filter(([, key]) => !NOT_HERE.includes(key));
const HEAD = ["Subcontractor", "Role", "Worker ID", "Description", "Price for a", ...MINE.map(([name]) => name)];

export function subSheets(s: SubSetup): Sheets {
  return [
    {
      sheet: "Prices",
      data: [HEAD, ...s.subs.flatMap((c) => s.lines.filter((l) => l.sheet_id === c.id).map((l): Cell[] => {
        const worker = s.workers.find((w) => w.id === l.role_id);
        return [c.name, l.basis === "fixed" || worker ? null : (s.roles.find((r) => r.id === l.role_id)?.name ?? OTHER_ROLES), worker?.code ?? null, l.name, BASIS[l.basis], ...priceCells(l, MINE)];
      }))],
    },
    { sheet: "Workers", data: [["Worker ID", "Name", "Subcontractor"], ...s.workers.filter((w) => w.is_active).map((w): Cell[] => [w.code, w.name, s.subs.find((c) => c.id === w.sub_id)!.name])] },
    {
      sheet: "How to fill in",
      data: [
        ["Column", "What to write"],
        ["Prices: Subcontractor", `One of: ${s.subs.map((c) => c.name).join(", ")}. Add others on the page first.`],
        ["Prices: Role", `${OTHER_ROLES} for every role without a row of its own, or one of: ${s.roles.filter((r) => r.is_active).map((r) => r.name).join(", ")}. Empty for one worker or a fixed charge.`],
        ["Prices: Worker ID", "Only for a worker with a price of their own, whatever their role. Empty for everyone else."],
        ["Prices: Description", "Can stay empty. A fixed charge needs one, such as Tools."],
        ...PRICE_HELP, FROM_TO_HELP,
        ["A row that is not in this file", "Stays as it is. To delete a price, use the page."],
      ],
    },
  ];
}

export function parseSubs(file: Sheets, s: SubSetup): { lines: ClaimLineInput[]; errors: string[] } {
  const errors: string[] = [];
  const rows = reader(table(file, "Prices"), HEAD, "Prices", errors);
  if (errors.length === 0 && rows.length === 0) errors.push("This file has no prices. Download the file here, fill it in, and upload it again.");
  const lines: ClaimLineInput[] = [];
  for (const { row, get } of rows) {
    const problem = (message: string) => void errors.push(`Prices, row ${row}: ${message}`);
    const [company, role, code] = ["Subcontractor", "Role", "Worker ID"].map((c) => words(get(c)));
    const sub = s.subs.find((c) => plain(c.name) === plain(company));
    const basis = basisOf(get("Price for a"));
    if (!sub) { problem(company ? `${company} is not a subcontractor. Add it on the page first.` : "write the subcontractor."); continue; }
    if (!basis) { problem(`write what the price is for: ${Object.values(BASIS).join(", ")}.`); continue; }
    let who: string | null = null;
    if (basis !== "fixed" && code) {
      const worker = s.workers.find((w) => w.sub_id === sub.id && plain(w.code) === plain(code));
      if (role) { problem("write a role or a worker ID, not both."); continue; }
      if (!worker) { problem(`${code} does not work for ${sub.name}.`); continue; }
      who = worker.id;
    } else if (basis !== "fixed" && plain(role) !== plain(OTHER_ROLES)) {
      const found = s.roles.find((r) => plain(r.name) === plain(role));
      if (!found) { problem(role ? `there is no role ${role}. Add it on the Trades page first.` : `write the role, or ${OTHER_ROLES}.`); continue; }
      who = found.id;
    }
    const nothing = { code: null, ot_code: null, ordered: null, ot_ordered: null, used_before: 0, ot_used_before: 0 };
    const parsed = claimLineSchema.safeParse({ ...nothing, sheet: sub.name, role_id: who, name: words(get("Description")) || null, basis, ...readPrice(get, MINE) });
    if (!parsed.success) { problem(parsed.error.issues[0].message); continue; }
    const line = parsed.data;
    if (lines.some((l) => samePrice(l, line))) { problem("this price is in the file twice."); continue; }
    const old = sameLine(s.lines, sub.id, line);
    lines.push({ ...(old && { id: old.id }), ...line });
  }
  return { lines, errors };
}
