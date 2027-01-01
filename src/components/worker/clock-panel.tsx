"use client";

import {
  LoaderCircle,
  LogIn,
  LogOut,
  MapPin,
  Moon,
  ScanFace,
  Sun,
  TriangleAlert,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { startTransition, useEffect, useRef, useState } from "react";
import { submitClock } from "@/app/worker/actions";
import { SuccessCheck } from "@/components/success-check";
import { FaceCamera } from "@/components/worker/face-camera";
import { SavedHere, WaitingNote } from "@/components/worker/waiting";
import type { FlagReason } from "@/lib/clock-decision";
import type { ClockResult, Receipt } from "@/lib/clocking";
import type { LocationAlert, Shift } from "@/lib/database.types";
import { readDevice } from "@/lib/device-client";
import { type Capture, loadFaceApi } from "@/lib/face-client";
import { formatDistance, mapsUrl, type Position } from "@/lib/geo";
import { getPosition, type PhonePosition } from "@/lib/geo-client";
import { useTranslator } from "@/lib/i18n/client";
import type { Phrase } from "@/lib/i18n/phrases";
import { cn } from "@/lib/utils";
import { keepClocking, phoneNow, recordNow, refreshOfflineCopy, UNKNOWN_RECORD, useBackOnline, useWaiting, withinTime } from "@/lib/offline-client";
import type { OpenRecord } from "@/lib/offline-types";
import { isElsewhere, type RosterNow } from "@/lib/roster";
import type { ClockScope } from "@/lib/work-scope";

type Props = ClockScope & {
  worker: { id: string; name: string };
  openRecord: OpenRecord | null;
  /** The worker's places on the roster now. */
  now?: RosterNow;
  /** The worker's own latest clockings outside the site, newest first. */
  alerts: Pick<LocationAlert, "log_id" | "side" | "at" | "distance_m" | "package_name">[];
  /** Shown above the form, but not during a scan. */
  children?: React.ReactNode;
  /** Shown under the button, for what can wait. */
  below?: React.ReactNode;
  /** Opened from the phone itself. Everything stays on it until the internet is back. */
  offline?: boolean;
};

export const WARNING: Record<FlagReason, Phrase> = {
  "Outside Geofence": "You are not at the site.",
  "Location Uncertain": "We are not sure where you are. Your GPS signal is weak.",
  "No Face Detected": "We could not see your face.",
  "Low Face Match": "Your face does not match the photo we have.",
};

type Step =
  | { name: "form"; error?: string }
  | { name: "scan" }
  | { name: "sending" }
  /** The signal dropped, so the server may or may not have saved it. Only on a phone that cannot keep it. */
  | { name: "unknown" }
  | { name: "warning"; result: Extract<ClockResult, { state: "warning" }>; capture: Capture; position: PhonePosition }
  | { name: "done"; receipt: Receipt }
  | { name: "kept"; type: "in" | "out"; at: number };

export function ClockPanel({ worker, packages, subPackages, openRecord: known, now, alerts, children, below, offline = false }: Props) {
  const { t, say, dateTime } = useTranslator();
  const router = useRouter();
  const [step, setStep] = useState<Step>({ name: "form" });
  // Until the worker chooses, it is what the roster says.
  const [chosen, setChoice] = useState<ClockChoice | null>(null);
  const choice = chosen ?? now?.planned ?? NO_CHOICE;
  const position = useRef<Promise<PhonePosition> | null>(null);
  const waiting = useWaiting(() => !offline && startTransition(() => router.refresh())).filter((w) => w.workerId === worker.id);
  // Without internet, what this phone knows may be old: the worker may have clocked on another one since.
  const [swapped, setSwapped] = useState(false);
  const shown = recordNow(known, waiting, worker.id);
  const openRecord = swapped ? (shown ? null : UNKNOWN_RECORD) : shown;
  useBackOnline(offline && step.name === "form" && chosen === null && !swapped, () => window.location.replace("/worker"));

  const type = openRecord ? "out" : "in";
  const ready = openRecord !== null || isComplete(choice);

  // Fetches the face check while the worker is still choosing. The phone keeps it after the first time.
  useEffect(() => {
    const timer = setTimeout(() => void loadFaceApi().catch(() => {}), 1000); // the camera screen tries again
    return () => clearTimeout(timer);
  }, []);

  function startScan() {
    // Ask for GPS now so it settles while the camera is scanning.
    position.current = getPosition();
    position.current.catch(() => {}); // reported in send()
    setStep({ name: "scan" });
  }

  async function send(capture: Capture, acceptFlag: boolean) {
    setStep({ name: "sending" });
    const savedAt = phoneNow();
    let where: PhonePosition;
    try {
      where = await (position.current ?? getPosition());
    } catch (e) {
      setStep({ name: "form", error: e instanceof Error ? e.message : "Could not find your location." });
      return;
    }
    const form = await clockForm({ type, choice, where, capture, acceptFlag });
    // One that waits must arrive first.
    if (!offline && navigator.onLine && waiting.every((w) => w.answer)) {
      try {
        const result = await withinTime(submitClock(form));
        if (result.state === "saved") {
          setStep({ name: "done", receipt: result.receipt });
          void refreshOfflineCopy();
        } else if (result.state === "warning") setStep({ name: "warning", result, capture, position: where });
        else backToForm(result.error);
        return;
      } catch {
        // The phone keeps it. If the server did save it, the same key says so later.
      }
    }
    const record = openRecord ?? recordOf(choice, { packages, subPackages });
    if (await keepClocking({ form, who: "worker", worker, record, savedAt, gpsAt: acceptFlag ? undefined : where.at })) setStep({ name: "kept", type, at: savedAt });
    else if (offline) setStep({ name: "form", error: NOT_KEPT });
    else setStep({ name: "unknown" });
  }

  /** Shows the form together with the worker's real status from the server. */
  function backToForm(error?: string) {
    startTransition(() => {
      setStep({ name: "form", error });
      router.refresh();
    });
  }

  if (step.name === "kept") {
    return (
      <SavedHere
        type={step.type} at={step.at}
        onDone={() => {
          setChoice(null);
          setSwapped(false);
          setStep({ name: "form" });
        }}
      />
    );
  }

  if (step.name === "scan") {
    return (
      <div className="space-y-4">
        <h1 className="font-heading text-3xl font-semibold">{t(openRecord ? "Clock out: scan your face" : "Clock in: scan your face")}</h1>
        <FaceCamera mode="verify" onCapture={(capture) => void send(capture, false)} />
        <button
          type="button"
          className="btn-big w-full border border-input bg-card"
          onClick={() => setStep({ name: "form" })}
        >
          {t("Cancel")}
        </button>
      </div>
    );
  }

  if (step.name === "sending") {
    return (
      <div role="status" className="flex flex-col items-center gap-4 py-20">
        <LoaderCircle aria-hidden className="size-16 animate-spin" />
        <p className="font-heading text-2xl font-semibold">{t("Checking location and face…")}</p>
      </div>
    );
  }

  if (step.name === "unknown") {
    return (
      <div className="space-y-4">
        <div role="alert" className="space-y-3 rounded-xl border-2 border-caution bg-card p-5">
          <h1 className="font-heading text-2xl font-semibold">{t("Signal lost")}</h1>
          <p className="text-lg">{t(openRecord ? "We do not know yet if you are clocked out. Move to a place with signal, then check." : "We do not know yet if you are clocked in. Move to a place with signal, then check.")}</p>
        </div>
        <button
          type="button"
          className="btn-big w-full bg-primary text-primary-foreground"
          onClick={() => backToForm()}
        >
          {t("Check now")}
        </button>
      </div>
    );
  }

  if (step.name === "warning") {
    const { reasons, distance } = step.result;
    return (
      <div className="space-y-4">
        <div role="alert" className="space-y-4 rounded-xl border-2 border-caution bg-card p-5">
          <h1 className="flex items-center gap-3 font-heading text-2xl font-semibold">
            <TriangleAlert aria-hidden className="size-9 shrink-0" /> {t(openRecord ? "Not clocked out yet" : "Not clocked in yet")}
          </h1>
          <ul className="space-y-2 text-lg">
            {reasons.map((reason) => (
              <li key={reason}>
                {t(WARNING[reason])}
                {reason === "Outside Geofence" && distance !== null && ` ${t("You are {distance} away.", { distance: formatDistance(distance) })}`}
              </li>
            ))}
          </ul>
          <p className="text-base">{t("Try again, or send it for your supervisor to check.")}</p>
        </div>
        <button type="button" className="btn-big w-full bg-primary text-primary-foreground" onClick={startScan}>
          <ScanFace aria-hidden /> {t("Try again")}
        </button>
        <button
          type="button"
          className="btn-big w-full border border-input bg-card"
          onClick={() => {
            position.current = Promise.resolve(step.position);
            void send(step.capture, true);
          }}
        >
          {t("Send for checking")}
        </button>
      </div>
    );
  }

  if (step.name === "done") {
    return (
      <ReceiptCard
        receipt={step.receipt}
        onDone={() => {
          setChoice(null);
          backToForm();
        }}
      />
    );
  }

  return (
    <div className="space-y-6">
      <WaitingNote waiting={waiting} />
      {children}
      <h1 className="font-heading text-3xl font-semibold">{t(openRecord ? "You are at work" : "Start your shift")}</h1>
      {step.error && <p role="alert" className="notice-bad">{say(step.error)}</p>}

      {openRecord === UNKNOWN_RECORD ? null : openRecord ? (
        <dl className="space-y-3 rounded-xl border-2 border-go bg-card p-5 text-lg">
          <Row label={t("Clocked in")}>{dateTime(openRecord.clockInAt)}</Row>
          <Row label={t("Shift")}>{t(openRecord.shift)}</Row>
          <Row label={t("Package")}>{openRecord.packageName}</Row>
          <Row label={t("Area")}>{openRecord.subPackageName}</Row>
        </dl>
      ) : (
        <ClockFields packages={packages} subPackages={subPackages} now={now} choice={choice} onChange={setChoice} />
      )}

      <button
        type="button"
        disabled={!ready}
        onClick={startScan}
        className={cn(
          "btn-big h-24 w-full text-3xl",
          openRecord ? "bg-stop text-stop-foreground" : "bg-go text-go-foreground",
        )}
      >
        {openRecord ? <LogOut aria-hidden className="size-9!" /> : <LogIn aria-hidden className="size-9!" />}
        {t(openRecord ? "Clock Out" : "Clock In")}
      </button>
      {!ready && (
        <p className="text-center text-base text-muted-foreground">{t("Choose shift, package and area first.")}</p>
      )}
      {offline && <SwapButton isIn={openRecord === null} onSwap={() => setSwapped(!swapped)} />}
      {below}
      {alerts.length > 0 && (
        <section aria-labelledby="outside-title" className="space-y-2 rounded-xl border border-caution bg-card p-5">
          <h2 id="outside-title" className="flex items-center gap-2 text-lg font-semibold">
            <MapPin aria-hidden className="size-5 shrink-0" /> {t("Clocked outside the site")}
          </h2>
          <p className="text-base text-muted-foreground">{t("Your supervisor can see these too.")}</p>
          <ul className="divide-y">
            {alerts.map((a) => (
              <li key={a.log_id + a.side} className="py-2 text-base">
                <p className="font-semibold">{t(a.side === "in" ? "Clock in, {time}" : "Clock out, {time}", { time: dateTime(a.at) })}</p>
                <p>
                  {a.package_name}
                  {a.distance_m !== null && `, ${t("{distance} away", { distance: formatDistance(a.distance_m) })}`}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export type ClockChoice = { shift: Shift | null; packageId: string; subPackageId: string };
export const NO_CHOICE: ClockChoice = { shift: null, packageId: "", subPackageId: "" };
export const isComplete = (c: ClockChoice) => c.shift !== null && c.packageId !== "" && c.subPackageId !== "";

export const NOT_KEPT: Phrase = "This phone could not save it. Ask your supervisor to write down your time.";

/** What the worker chose, by name. */
export const recordOf = (c: ClockChoice, { packages, subPackages }: ClockScope) => ({
  shift: c.shift ?? ("Day" as const),
  packageName: packages.find((p) => p.id === c.packageId)?.name ?? "",
  subPackageName: subPackages.find((s) => s.id === c.subPackageId)?.name ?? "",
});

/** For a phone without internet that is wrong about whether the worker is at work. */
export function SwapButton({ isIn, onSwap }: { isIn: boolean; onSwap: () => void }) {
  const { t } = useTranslator();
  return (
    <button type="button" className="min-h-12 w-full text-lg font-semibold underline underline-offset-4" onClick={onSwap}>
      {t(isIn ? "I need to clock out instead" : "I need to clock in instead")}
    </button>
  );
}

/** What the server needs for one clocking. */
export async function clockForm(p: { type: "in" | "out"; choice: ClockChoice; where: Position; capture: Capture; acceptFlag: boolean }) {
  const form = new FormData();
  form.set("key", crypto.randomUUID());
  form.set("type", p.type);
  form.set("shift", p.choice.shift ?? "");
  form.set("packageId", p.choice.packageId);
  form.set("subPackageId", p.choice.subPackageId);
  form.set("lat", String(p.where.lat));
  form.set("lng", String(p.where.lng));
  form.set("accuracy", String(p.where.accuracy ?? ""));
  form.set("device", await readDevice());
  form.set("photo", p.capture.photo, "photo.jpg");
  if (p.capture.descriptor) form.set("descriptor", JSON.stringify(p.capture.descriptor));
  if (p.acceptFlag) form.set("acceptFlag", "yes");
  return form;
}

/** Shift, package and area for clocking in. */
export function ClockFields({ packages, subPackages, now, choice, onChange }: ClockScope & { now?: RosterNow; choice: ClockChoice; onChange: (choice: ClockChoice) => void }) {
  const { t } = useTranslator();
  const { shift, packageId, subPackageId } = choice;
  const ownFirst = <T extends { assigned: boolean }>(list: T[]) => list.toSorted((a, b) => Number(b.assigned) - Number(a.assigned));
  const chosen = packages.find((p) => p.id === packageId);
  const hasOwn = packages.some((p) => p.assigned);
  const [showOthers, setShowOthers] = useState(chosen?.assigned === false);
  const offered = hasOwn && !showOthers ? packages.filter((p) => p.assigned) : ownFirst(packages);
  const areas = ownFirst(subPackages.filter((s) => s.package_id === packageId));
  return (
    <>
      <fieldset>
        <legend className="field-label">{t("Shift")}</legend>
        <div className="grid grid-cols-2 gap-3">
          {(["Day", "Night"] as const).map((option) => {
            const Icon = option === "Day" ? Sun : Moon;
            return (
              <button
                key={option}
                type="button"
                aria-pressed={shift === option}
                onClick={() => onChange({ ...choice, shift: option })}
                className={cn(
                  "t-press flex h-20 items-center justify-center gap-3 rounded-full border-2 font-heading text-2xl font-semibold outline-offset-4 outline-ring focus-visible:outline-4",
                  shift === option
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-input bg-card",
                )}
              >
                <Icon aria-hidden className="size-8" /> {t(option)}
              </button>
            );
          })}
        </div>
      </fieldset>
      <label className="block">
        <span className="field-label">{t("Package")}</span>
        <select
          className="select-big"
          value={packageId}
          onChange={(e) => onChange({ ...choice, packageId: e.target.value, subPackageId: "" })}
        >
          <option value="">{t("Choose package")}</option>
          {offered.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </label>
      {hasOwn && !showOthers && packages.some((p) => !p.assigned) && (
        <button type="button" className="min-h-12 text-lg font-semibold underline underline-offset-4" onClick={() => setShowOthers(true)}>
          {t("Show other packages")}
        </button>
      )}
      {hasOwn && chosen && !chosen.assigned && (
        <p role="status" className="text-lg">{t("This is not one of your packages. Your supervisor will see that.")}</p>
      )}
      <label className="block">
        <span className="field-label">{t("Area (sub-package)")}</span>
        <select
          className="select-big"
          value={subPackageId}
          disabled={!packageId || areas.length === 0}
          onChange={(e) => onChange({ ...choice, subPackageId: e.target.value })}
        >
          <option value="">
            {t(!packageId ? "Choose package first" : areas.length ? "Choose area" : "No areas set up yet")}
          </option>
          {areas.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
      </label>
      {isElsewhere(now, choice) && (
        <p role="status" className="rounded-xl border-2 border-caution bg-card p-4 text-lg font-semibold">
          {t("This is not your place on the roster. You can still clock in. Your supervisor will see it.")}
        </p>
      )}
    </>
  );
}

export function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="shrink-0 text-base text-muted-foreground">{label}</dt>
      <dd className="text-right font-semibold">{children}</dd>
    </div>
  );
}

/** `who` is for a kiosk, where the next person may already be waiting. */
export function ReceiptCard({ receipt: r, who, onDone }: { receipt: Receipt; who?: string; onDone: () => void }) {
  const { t, dateTime } = useTranslator();
  const flagged = r.status === "Flagged";
  const isIn = r.type === "in";
  const distance = r.distance === null ? "" : formatDistance(r.distance);
  return (
    <div className="space-y-5">
      <div className={cn("overflow-hidden rounded-xl border-2 bg-card", flagged ? "border-caution" : "border-go")}>
        <div
          role="status"
          className={cn(
            "flex items-center gap-3 p-5 font-heading text-3xl font-semibold",
            flagged ? "bg-caution text-foreground" : "bg-go-soft text-go-foreground",
          )}
        >
          {flagged ? <TriangleAlert aria-hidden className="size-10" /> : <SuccessCheck className="size-10" />}
          {t(isIn ? "Clocked in" : "Clocked out")}
        </div>
        {r.locationUncertain && (
          <div role="alert" className="space-y-1 border-b-2 border-caution p-5 text-lg">
            <p className="font-semibold">{t("We are not sure where you are. Your GPS signal is weak.")}</p>
            <p>{t(isIn ? "Your clock-in is saved. Next time, stand in an open area." : "Your clock-out is saved. Next time, stand in an open area.")}</p>
          </div>
        )}
        {!r.withinFence && (
          <div role="alert" className="space-y-1 border-b-2 border-caution p-5 text-lg">
            <p className="font-semibold">
              {distance ? t("You are outside the site, {distance} away.", { distance }) : t("You are outside the site.")}
            </p>
            <p>{t(isIn ? "Your clock-in is saved. Your supervisor has been told about the location." : "Your clock-out is saved. Your supervisor has been told about the location.")}</p>
          </div>
        )}
        {r.elsewhere && (
          <p role="alert" className="border-b-2 border-caution p-5 text-lg font-semibold">{t("You clocked in at another place than your roster says. Your supervisor has been told.")}</p>
        )}
        <dl className="space-y-3 p-5 text-lg">
          {who && <p className="font-heading text-2xl font-semibold">{who}</p>}
          <Row label={t("Time")}>{dateTime(r.at)}</Row>
          {r.totalHours !== null && <Row label={t("Total hours")}>{r.totalHours.toFixed(2)}</Row>}
          <Row label={t("Shift")}>{t(r.shift)}</Row>
          <Row label={t("Package")}>{r.packageName}</Row>
          <Row label={t("Area")}>{r.subPackageName}</Row>
          {!who && <Row label={t("Location")}>
              <a
                href={mapsUrl(r.lat, r.lng)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 underline underline-offset-4"
              >
                <MapPin aria-hidden className="size-5" />
                {r.lat.toFixed(5)}, {r.lng.toFixed(5)}
              </a>
            </Row>}
          <Row label={t("Site check")}>
            {r.distance === null
              ? t("No site limit")
              : r.locationUncertain
                ? t("Not sure (weak GPS)")
                : t(r.withinFence ? "On site ({distance})" : "Outside site ({distance})", { distance })}
          </Row>
          <Row label={t("Face check")}>{t(r.faceMatched ? "Matched" : "Not matched")}</Row>
        </dl>
        {flagged && ((r.withinFence && !r.elsewhere) || !r.faceMatched) && (
          <p className="border-t-2 border-caution p-5 text-lg font-semibold">{t("Your supervisor will check this record.")}</p>
        )}
      </div>
      <button type="button" className="btn-big w-full bg-primary text-primary-foreground" onClick={onDone}>
        {t("Done")}
      </button>
    </div>
  );
}
