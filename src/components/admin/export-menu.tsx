"use client";

import { Popover } from "@base-ui/react/popover";
import { Download } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { recordExport } from "@/app/admin/log-actions";
import { Button } from "@/components/ui/button";
import { sgDate } from "@/lib/dates";
import { tableToCsv } from "@/lib/worker-csv";

type Props = { name: string; count: number; rows: () => (string | number)[][]; sheet?: string };

/** Downloads a table, header row first, as Excel or CSV. `rows` is only called when needed. */
export function ExportMenu({ name, count, rows, sheet = "Workers" }: Props) {
  const [open, setOpen] = useState(false);
  const file = `${name}-${sgDate(new Date())}`;

  async function excel() {
    const { default: writeExcelFile } = await import("write-excel-file/browser");
    const [head, ...body] = rows();
    await writeExcelFile(
      // Text stays text, so that Excel keeps leading zeros and runs nothing.
      [
        head.map((value) => ({ value: String(value), type: String, fontWeight: "bold" as const })),
        ...body.map((row) => row.map((value) => (typeof value === "number" ? { value, type: Number } : value ? { value, type: String } : null))),
      ],
      { sheet, columns: head.map((h) => ({ width: Math.max(head.length > 40 ? 9 : 14, String(h).length + 2) })), stickyRowsCount: 1 },
    ).toFile(`${file}.xlsx`);
  }
  function csv() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([tableToCsv(rows().map((row) => row.map(String)))], { type: "text/csv;charset=utf-8" }));
    link.download = `${file}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  }
  const download = async (ending: string, make: () => void | Promise<void>) => {
    setOpen(false);
    try {
      const kept = await recordExport(`${file}.${ending}`, count);
      if (!kept.ok) return void toast.error(kept.error);
      await make();
    } catch (e) {
      console.error("Export failed", e);
      toast.error("Could not make the file. Try again.");
    }
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger render={<Button variant="outline" disabled={count === 0} />}>
        <Download aria-hidden /> Export
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={4} align="end" className="z-50">
          <Popover.Popup className="w-56 space-y-1 rounded-xl border bg-popover p-2 text-sm shadow-md outline-none">
            <p className="px-2 py-1 text-muted-foreground">{count} shown {count === 1 ? "worker" : "workers"}</p>
            <Button variant="ghost" className="w-full justify-start" onClick={() => download("xlsx", excel)}>Excel (.xlsx)</Button>
            <Button variant="ghost" className="w-full justify-start" onClick={() => download("csv", csv)}>CSV</Button>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
