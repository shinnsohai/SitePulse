/** An Excel file from a table, header row first. Runs in the browser. */
export async function excelBlob(rows: (string | number)[][], sheet: string): Promise<Blob> {
  const { default: writeExcelFile } = await import("write-excel-file/browser");
  const [head, ...body] = rows;
  return writeExcelFile(
    // Text stays text, so that Excel keeps leading zeros and runs nothing.
    [
      head.map((value) => ({ value: String(value), type: String, fontWeight: "bold" as const })),
      ...body.map((row) => row.map((value) => (typeof value === "number" ? { value, type: Number } : value ? { value, type: String } : null))),
    ],
    { sheet, columns: head.map((h) => ({ width: Math.max(head.length > 40 ? 9 : 14, String(h).length + 2) })), stickyRowsCount: 1 },
  ).toBlob();
}

export function saveFile(blob: Blob, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

type Cell = string | number | boolean | Date | null;

/** An Excel file with several sheets, header rows first. Runs in the browser. */
export async function excelSheets(sheets: { sheet: string; title?: Cell[][]; data: Cell[][] }[]): Promise<Blob> {
  const { default: writeExcelFile } = await import("write-excel-file/browser");
  const cell = (value: Cell) =>
    value === null || value === "" ? null : value instanceof Date ? { value, type: Date, format: "dd/mm/yyyy" } : typeof value === "number" ? { value, type: Number } : { value: String(value), type: String, wrap: true };
  return writeExcelFile(
    sheets.map(({ sheet, title = [], data: [head, ...body] }) => ({
      sheet,
      data: [...title.map((row) => row.map(cell)), head.map((value) => ({ value: String(value), type: String, fontWeight: "bold" as const, wrap: true })), ...body.map((row) => row.map(cell))],
      columns: head.map((_, i) => ({ width: Math.min(70, Math.max(11, ...[head, ...body].slice(0, 300).map((row) => (row[i] instanceof Date ? 10 : String(row[i] ?? "").length) + 2))) })),
      stickyRowsCount: title.length + 1,
    })),
  ).toBlob();
}

/** Every sheet of an Excel file. Runs in the browser. */
export async function readSheets(file: File): Promise<{ sheet: string; data: Cell[][] }[]> {
  const { default: readExcelFile } = await import("read-excel-file/browser");
  return readExcelFile(file);
}
