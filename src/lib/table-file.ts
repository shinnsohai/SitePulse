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
