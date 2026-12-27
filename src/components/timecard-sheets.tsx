"use client";

import { Eye, EyeOff, FileSpreadsheet, FileText, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ActionResult } from "@/lib/action-result";
import { useTranslator } from "@/lib/i18n/client";
import type { SheetCard } from "@/lib/timecard";
import { cn } from "@/lib/utils";

type Props = {
  load: () => Promise<ActionResult<SheetCard[]>>;
  /** Before a file is made. It can refuse. */
  beforeSave?: (file: string) => Promise<ActionResult>;
  /** Of the saved file, without its ending. */
  file: string;
  /** Changes when the timecard does, so that an open sheet is drawn again. */
  version: string;
  buttonClassName: string;
};
type Busy = "sheet" | "excel" | "pdf" | null;

/** Shows one timecard as the company's sheet, and saves it as Excel or PDF. */
export function TimecardSheet({ load, beforeSave, file, version, buttonClassName }: Props) {
  const { t, say } = useTranslator();
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<{ canvas: HTMLCanvasElement; version: string } | null>(null);
  const place = useRef<HTMLDivElement>(null);
  const visible = shown?.version === version ? shown.canvas : null;

  useEffect(() => {
    if (visible) place.current?.replaceChildren(visible);
  }, [visible]);

  async function run(what: Exclude<Busy, null>) {
    setBusy(what);
    setError(null);
    try {
      const kept = what === "sheet" ? undefined : await beforeSave?.(`${file}.${what === "excel" ? "xlsx" : "pdf"}`);
      if (kept && !kept.ok) return setError(kept.error);
      const [result, files] = await Promise.all([load(), import("@/lib/timecard-files")]);
      if (!result.ok) return setError(result.error);
      if (what === "excel") files.save(await files.timecardsExcel(result.data), `${file}.xlsx`);
      else if (what === "pdf") files.save(await files.timecardsPdf(result.data), `${file}.pdf`);
      else {
        const { timecardSheet } = await import("@/lib/timecard-sheet");
        const sheet = timecardSheet(result.data[0]);
        const canvas = files.drawSheet(sheet, await files.loadPictures([sheet]), 2);
        canvas.className = "block h-auto w-[56rem] max-w-none";
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", `Monthly Timesheet, ${result.data[0].worker_name}`);
        setShown({ canvas, version });
      }
    } catch (e) {
      console.error("Timecard sheet failed", e);
      setError("Could not make the file. Try again.");
    } finally {
      setBusy(null);
    }
  }
  const icon = (what: Busy, Icon: typeof Eye) => (busy === what ? <LoaderCircle aria-hidden className="animate-spin" /> : <Icon aria-hidden />);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy !== null} className={buttonClassName} onClick={() => (visible ? setShown(null) : void run("sheet"))}>
          {visible ? <EyeOff aria-hidden /> : icon("sheet", Eye)} {t(visible ? "Hide the sheet" : "Show the sheet")}
        </button>
        <button type="button" disabled={busy !== null} className={buttonClassName} onClick={() => void run("pdf")}>{icon("pdf", FileText)} {t("Save as PDF")}</button>
        <button type="button" disabled={busy !== null} className={buttonClassName} onClick={() => void run("excel")}>{icon("excel", FileSpreadsheet)} {t("Save as Excel")}</button>
      </div>
      {error && <p role="alert" className="notice-bad">{say(error)}</p>}
      <div
        ref={place} tabIndex={visible ? 0 : undefined} role={visible ? "region" : undefined} aria-label={visible ? t("Show the sheet") : undefined}
        className={cn("overflow-x-auto rounded-lg border bg-white", !visible && "hidden")}
      />
    </div>
  );
}
