"use client";

import { LoaderCircle } from "lucide-react";
import { useState, useTransition } from "react";
import type { MyRecord } from "@/app/worker/(portal)/attendance/page";
import { requestCorrection } from "@/app/worker/actions";
import { correctionTimes } from "@/lib/corrections";
import type { Shift } from "@/lib/database.types";
import { formatTime } from "@/lib/dates";
import { useTranslator } from "@/lib/i18n/client";
import type { ClockScope } from "@/lib/work-scope";

/** Asks an admin to correct `record`, or to add this day when there is none. */
export function CorrectionForm({ date, record, scope, onClose }: {
  date: string;
  record: MyRecord | null;
  scope: ClockScope;
  onClose: () => void;
}) {
  const { t, say, day } = useTranslator();
  const [shift, setShift] = useState<Shift | "">(record?.shift ?? "");
  const [packageId, setPackageId] = useState("");
  const [from, setFrom] = useState(record ? formatTime(record.clock_in_at) : "");
  const [to, setTo] = useState(record?.clock_out_at ? formatTime(record.clock_out_at) : "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const times = shift ? correctionTimes({ date, shift, from, to }) : null;

  function send(form: FormData) {
    setError(null);
    form.set("date", date);
    form.set("log_id", record?.id ?? "");
    start(async () => {
      try {
        const result = await requestCorrection(form);
        if (result.ok) onClose();
        else setError(result.error);
      } catch {
        setError("No signal. Refresh the page to see if it was sent.");
      }
    });
  }

  return (
    <form
      className="space-y-4 rounded-xl border bg-card p-5"
      // Not the action prop, which would empty the form after an error.
      onSubmit={(e) => {
        e.preventDefault();
        send(new FormData(e.currentTarget));
      }}
    >
      <h3 className="text-xl font-semibold">{t(record ? "Ask to correct the times" : "Ask to add this day")}</h3>
      {!record && (
        <>
          <label className="block">
            <span className="field-label">{t("Shift")}</span>
            <select name="shift" required className="select-big" value={shift} onChange={(e) => setShift(e.target.value as Shift)}>
              <option value="">{t("Choose shift")}</option>
              <option value="Day">{t("Day")}</option>
              <option value="Night">{t("Night")}</option>
            </select>
          </label>
          <label className="block">
            <span className="field-label">{t("Package")}</span>
            <select name="package_id" required className="select-big" value={packageId} onChange={(e) => setPackageId(e.target.value)}>
              <option value="">{t("Choose package")}</option>
              {scope.packages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="field-label">{t("Area (sub-package)")}</span>
            <select key={packageId} name="sub_package_id" required disabled={!packageId} className="select-big" defaultValue="">
              <option value="">{t(packageId ? "Choose area" : "Choose package first")}</option>
              {scope.subPackages.filter((s) => s.package_id === packageId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        </>
      )}
      {/* One above the other: side by side, a phone cuts off AM and PM. */}
      <label className="block">
        <span className="field-label">{t("I started")}</span>
        <input type="time" name="from" required className="input-big" value={from} onChange={(e) => setFrom(e.target.value)} />
      </label>
      <label className="block">
        <span className="field-label">{t("I left")}</span>
        <input type="time" name="to" required className="input-big" value={to} onChange={(e) => setTo(e.target.value)} />
      </label>
      {times && (
        <p role="status" className="text-lg">
          <strong className="font-semibold">{t("{hours} hours", { hours: times.hours.toFixed(1) })}</strong>
          {times.outDate !== date && `, ${t("leaving on {day}", { day: day(times.outDate) })}`}
        </p>
      )}
      <label className="block">
        <span className="field-label">{t("Why?")}</span>
        <textarea name="reason" required maxLength={300} rows={3} placeholder={t("My phone had no battery")} className="input-big h-auto py-3" />
      </label>
      {error && <p role="alert" className="notice-bad">{say(error)}</p>}
      <button type="submit" disabled={pending} className="btn-big w-full bg-primary text-primary-foreground">
        {pending && <LoaderCircle aria-hidden className="animate-spin" />} {t("Send")}
      </button>
      <button type="button" className="btn-big w-full border border-input bg-card" onClick={onClose}>{t("Back")}</button>
    </form>
  );
}
