"use client";

import { LoaderCircle, LogIn, LogOut, ScanFace, Search, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  closeWorkerPages, findByFace, findByText, type FoundName, type KioskAnswer, type KioskPerson, logoutKiosk, openPerson, readRosterHere, submitKioskClock,
} from "@/app/worker/kiosk/actions";
import { Brand } from "@/components/brand";
import { type ClockChoice, ClockFields, clockForm, isComplete, NO_CHOICE, NOT_KEPT, ReceiptCard, recordOf, Row, SwapButton, WARNING } from "@/components/worker/clock-panel";
import { FaceCamera } from "@/components/worker/face-camera";
import { LanguagePicker } from "@/components/worker/language";
import { RosterCards } from "@/components/worker/roster-cards";
import { NoInternet, SavedHere, WaitingNote } from "@/components/worker/waiting";
import type { ClockResult, Receipt } from "@/lib/clocking";
import { type Capture, loadFaceApi } from "@/lib/face-client";
import { formatDistance } from "@/lib/geo";
import { getPosition, type PhonePosition } from "@/lib/geo-client";
import { useTranslator } from "@/lib/i18n/client";
import type { Phrase } from "@/lib/i18n/phrases";
import {
  keepClocking, phoneNow, readCopy, recordNow, refreshOfflineCopy, searchPeople, UNKNOWN_RECORD, useBackOnline, useWaiting, withinTime,
} from "@/lib/offline-client";
import type { ActionResult } from "@/lib/action-result";
import type { KioskCopy } from "@/lib/offline-types";
import type { RosterCard } from "@/lib/roster";
import { cn } from "@/lib/utils";

type Step =
  | { name: "ready"; error?: string }
  /** Without a person, the face says who it is. */
  | { name: "scan"; person?: KioskPerson }
  | { name: "busy"; text: Phrase }
  | { name: "confirm"; person: KioskPerson; capture: Capture }
  /** A photo taken before is used again for the chosen name. */
  | { name: "search"; capture: Capture | null; notice?: Phrase }
  | { name: "person"; person: KioskPerson; capture: Capture | null; error?: string }
  | { name: "warning"; person: KioskPerson; capture: Capture; result: Extract<ClockResult, { state: "warning" }> }
  | { name: "unknown"; person: KioskPerson }
  | { name: "done"; person: KioskPerson; receipt: Receipt }
  | { name: "kept"; person: KioskPerson; type: "in" | "out"; at: number }
  | { name: "leave" };

/** Someone walked away: the next person must not clock as them. */
const IDLE_MS = 60_000;
const RECEIPT_MS = 8_000;
/** Keeps a phone that is on all day up to date, and notices that it was signed out. */
const REFRESH_MS = 10 * 60_000;
const NO_SIGNAL: Phrase = "Could not connect. Check the signal and try again.";
const NOT_RECOGNISED: Phrase = "We could not recognise you. Find your name instead.";
const FIND_OFFLINE: Phrase = "No internet. Find your name instead.";
const CANNOT_CLOCK: Phrase = "This worker cannot clock in. Ask your supervisor.";
const NAMES_SHOWN = 8;

/** What is the only choice needs no choosing. */
function withOnlyChoices(person: KioskPerson, choice: ClockChoice): ClockChoice {
  const packageId = choice.packageId || (person.packages.length === 1 ? person.packages[0].id : "");
  const areas = person.subPackages.filter((s) => s.package_id === packageId);
  return { ...choice, packageId, subPackageId: choice.subPackageId || (areas.length === 1 ? areas[0].id : "") };
}

type Props = {
  name: string;
  packages: string[];
  workerSignedIn: boolean;
  /** Opened from the phone itself, without internet. */
  offline?: KioskCopy;
};

export function KioskPanel({ name, packages, workerSignedIn, offline }: Props) {
  const { t, say, dateTime } = useTranslator();
  const router = useRouter();
  const [step, setStep] = useState<Step>({ name: "ready" });
  const [choice, setChoice] = useState<ClockChoice>(NO_CHOICE);
  const position = useRef<Promise<PhonePosition> | null>(null);
  // Also once a page that was opened with internet has lost it.
  const [lost, setLost] = useState<KioskCopy | null>(null);
  const copy = offline ?? lost;
  const waiting = useWaiting(() => !copy && router.refresh());
  // What this phone knows may be old: the worker may have clocked on another one since.
  const [swapped, setSwapped] = useState(false);
  const openOf = (p: KioskPerson) => {
    const known = recordNow(p.openRecord, waiting, p.id);
    return swapped ? (known ? null : UNKNOWN_RECORD) : known;
  };
  useBackOnline(copy !== null && step.name === "ready", () => window.location.replace("/worker/kiosk"));
  // Raised by every new start, so that an answer for the person before is dropped.
  const turn = useRef(0);

  const ready = (error?: string) => {
    turn.current++;
    position.current = null;
    setChoice(NO_CHOICE);
    setSwapped(false);
    setStep({ name: "ready", error });
  };
  const signedOut = () => window.location.replace("/worker/kiosk/login");

  useEffect(() => {
    const timer = setTimeout(() => void loadFaceApi().catch(() => {}), 1000); // the camera screen tries again
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (workerSignedIn) void closeWorkerPages().catch(() => {});
  }, [workerSignedIn]);

  /** From here on, the phone works by itself. Null when it has nothing to work with. */
  async function goOffline() {
    if (copy) return copy;
    const kept = await readCopy("kiosk");
    setLost(kept);
    return kept;
  }
  const internetGone = useEffectEvent(() => void goOffline());
  useEffect(() => {
    const gone = () => internetGone();
    window.addEventListener("offline", gone);
    return () => window.removeEventListener("offline", gone);
  }, []);

  const giveUp = useEffectEvent(() => ready());
  useEffect(() => {
    if (step.name === "busy") return;
    if (step.name === "ready") {
      const timer = setInterval(() => navigator.onLine && router.refresh(), REFRESH_MS);
      return () => clearInterval(timer);
    }
    const wait = step.name === "done" || step.name === "kept" ? RECEIPT_MS : IDLE_MS;
    let timer = setTimeout(giveUp, wait);
    const again = () => {
      clearTimeout(timer);
      timer = setTimeout(giveUp, wait);
    };
    document.addEventListener("pointerdown", again);
    document.addEventListener("keydown", again);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", again);
      document.removeEventListener("keydown", again);
    };
  }, [step.name, router]);

  /** The answer, or null when it came too late or there was none. `instead` is for when the internet is gone. */
  async function ask<T>(question: () => Promise<KioskAnswer<T>>, instead: (copy: KioskCopy) => void): Promise<({ state: "ok" } & T) | null> {
    const mine = ++turn.current;
    if (copy) {
      instead(copy);
      return null;
    }
    setStep({ name: "busy", text: "Please wait…" });
    const answer = await withinTime(question()).catch(() => null);
    if (mine !== turn.current) return null;
    if (!answer) {
      const kept = await goOffline();
      if (mine !== turn.current) return null;
      if (kept) instead(kept);
      else ready(NO_SIGNAL);
      return null;
    }
    if (answer.state === "ok") return answer;
    if (answer.state === "signed-out") signedOut();
    else ready(answer.error);
    return null;
  }

  function startScan(person?: KioskPerson) {
    // Ask for GPS now so it settles while the camera is scanning.
    position.current = getPosition();
    position.current.catch(() => {}); // reported in send()
    setStep({ name: "scan", person });
  }

  /** Someone from the phone's own list. */
  function showKept(workerId: string, capture: Capture | null, kept: KioskCopy) {
    const person = kept.people.find((p) => p.id === workerId);
    if (person) show({ ...person, packages: kept.packages, subPackages: kept.subPackages }, capture);
    else ready(CANNOT_CLOCK);
  }

  function show(person: KioskPerson, capture: Capture | null, error?: string) {
    setChoice((c) => withOnlyChoices(person, c === NO_CHOICE ? (person.roster?.now.planned ?? c) : c));
    setStep({ name: "person", person, capture, error });
  }

  async function scanned(capture: Capture, person?: KioskPerson) {
    if (person) return send(person, capture, false);
    const { descriptor } = capture;
    if (!descriptor) return setStep({ name: "search", capture, notice: NOT_RECOGNISED });
    const answer = await ask(() => findByFace(descriptor), () => setStep({ name: "search", capture, notice: FIND_OFFLINE }));
    if (!answer) return;
    if (answer.person) setStep({ name: "confirm", person: answer.person, capture });
    else setStep({ name: "search", capture, notice: NOT_RECOGNISED });
  }

  async function choose(workerId: string, capture: Capture | null) {
    const answer = await ask(() => openPerson(workerId), (kept) => showKept(workerId, capture, kept));
    if (!answer) return;
    if (answer.person) show(answer.person, capture);
    else ready(CANNOT_CLOCK);
  }

  /** The same person stays on the screen, with what is left to read. */
  async function readRoster(person: KioskPerson, capture: Capture | null, days: RosterCard["days"]): Promise<ActionResult> {
    const mine = turn.current;
    const answer = await withinTime(readRosterHere(person.id, days));
    if (mine !== turn.current) return { ok: true };
    if (answer.state === "signed-out") signedOut();
    if (answer.state === "error") return { ok: false, error: answer.error };
    if (answer.state === "ok" && answer.person) setStep({ name: "person", person: answer.person, capture, error: answer.current ? undefined : "Your roster has changed. Read it again." });
    return { ok: true };
  }

  async function send(person: KioskPerson, capture: Capture, acceptFlag: boolean) {
    const mine = ++turn.current;
    setStep({ name: "busy", text: "Checking location and face…" });
    const savedAt = phoneNow();
    let where: PhonePosition;
    try {
      where = await (position.current ?? getPosition());
    } catch (e) {
      position.current = null;
      return show(person, capture, e instanceof Error ? e.message : "Could not find your location.");
    }
    const open = openOf(person);
    const type = open ? "out" : "in";
    const form = await clockForm({ type, choice, where, capture, acceptFlag });
    // One that waits must arrive first.
    const live = !copy && navigator.onLine && waiting.every((w) => w.answer || w.workerId !== person.id);
    const result = live ? await withinTime(submitKioskClock(person.id, form)).catch(() => null) : null;
    if (mine !== turn.current) return;
    if (!result) {
      // The phone keeps it. If the server did save it, the same key says so later.
      const record = open ?? recordOf(choice, person);
      const kept = await keepClocking({ form, who: "kiosk", worker: person, record, savedAt, gpsAt: acceptFlag ? undefined : where.at });
      if (mine !== turn.current) return;
      if (kept) {
        setStep({ name: "kept", person, type, at: savedAt });
        void goOffline();
      } else if (copy) show(person, capture, NOT_KEPT);
      else setStep({ name: "unknown", person });
    } else if (result.state === "signed-out") signedOut();
    else if (result.state === "saved") {
      setStep({ name: "done", person, receipt: result.receipt });
      void refreshOfflineCopy();
    } else if (result.state === "warning") setStep({ name: "warning", person, capture, result });
    else {
      // Clocked in or out on another phone meanwhile, perhaps.
      const now = await openPerson(person.id).catch(() => null);
      if (mine === turn.current) show((now?.state === "ok" && now.person) || person, capture, result.error);
    }
  }

  const back = (
    <button type="button" className="btn-big w-full border border-input bg-card" onClick={() => ready()}>{t("Cancel")}</button>
  );

  function content() {
    switch (step.name) {
      case "ready":
        return (
          <div className="space-y-5">
            <h1 className="text-center font-heading text-4xl font-semibold">{t("Clock in or out")}</h1>
            {step.error && <p role="alert" className="notice-bad">{say(step.error)}</p>}
            {packages.length === 0 && <p role="alert" className="notice-bad">{t("No package is set for this kiosk. Ask an admin.")}</p>}
            {/* Faces are compared by the server. */}
            {!copy && (
              <button type="button" className="btn-big h-32 w-full bg-primary text-3xl text-primary-foreground" onClick={() => startScan()}>
                <ScanFace aria-hidden className="size-12!" /> {t("Scan my face")}
              </button>
            )}
            <button
              type="button" onClick={() => setStep({ name: "search", capture: null })}
              className={cn("btn-big w-full", copy ? "h-32 bg-primary text-3xl text-primary-foreground" : "h-20 border border-input bg-card text-2xl")}
            >
              <Search aria-hidden /> {t("Find my name")}
            </button>
            <WaitingNote waiting={waiting} names />
          </div>
        );
      case "scan":
        return (
          <div className="space-y-4">
            <h1 className="text-center font-heading text-3xl font-semibold">{step.person ? step.person.name : t("Look at the camera")}</h1>
            <FaceCamera mode="verify" onCapture={(capture) => void scanned(capture, step.person)} />
            {back}
          </div>
        );
      case "busy":
        return (
          <div role="status" className="flex flex-col items-center gap-4 py-20">
            <LoaderCircle aria-hidden className="size-16 animate-spin" />
            <p className="text-center font-heading text-2xl font-semibold">{t(step.text)}</p>
          </div>
        );
      case "confirm":
        return (
          <div className="space-y-4">
            <div className="space-y-2 rounded-xl border-2 bg-card p-5 text-center">
              <h1 className="text-xl">{t("Is this you?")}</h1>
              <p className="font-heading text-4xl font-semibold wrap-anywhere">{step.person.name}</p>
              <p className="font-mono text-xl text-muted-foreground">{step.person.code}</p>
            </div>
            <button type="button" className="btn-big h-24 w-full bg-go text-3xl text-go-foreground" onClick={() => show(step.person, step.capture)}>{t("Yes")}</button>
            <button type="button" className="btn-big w-full border border-input bg-card" onClick={() => setStep({ name: "search", capture: step.capture })}>{t("No, find my name")}</button>
            {back}
          </div>
        );
      case "search":
        return (
          <div className="space-y-4">
            {step.notice && <p role="status" className="rounded-xl border-2 border-caution bg-card p-5 text-lg font-semibold">{t(step.notice)}</p>}
            <NameSearch copy={copy} onOffline={goOffline} onChoose={(id) => void choose(id, step.capture)} onSignedOut={signedOut} />
            {back}
          </div>
        );
      case "person":
        return person(step);
      case "warning":
        return (
          <div className="space-y-4">
            <div role="alert" className="space-y-4 rounded-xl border-2 border-caution bg-card p-5">
              <h1 className="flex items-center gap-3 font-heading text-2xl font-semibold">
                <TriangleAlert aria-hidden className="size-9 shrink-0" /> {t(openOf(step.person) ? "Not clocked out yet" : "Not clocked in yet")}
              </h1>
              <p className="text-xl font-semibold">{step.person.name}</p>
              <ul className="space-y-2 text-lg">
                {step.result.reasons.map((reason) => (
                  <li key={reason}>
                    {t(WARNING[reason])}
                    {reason === "Outside Geofence" && step.result.distance !== null && ` ${t("You are {distance} away.", { distance: formatDistance(step.result.distance) })}`}
                  </li>
                ))}
              </ul>
              <p className="text-base">{t("Try again, or send it for your supervisor to check.")}</p>
            </div>
            <button type="button" className="btn-big w-full bg-primary text-primary-foreground" onClick={() => startScan(step.person)}>
              <ScanFace aria-hidden /> {t("Try again")}
            </button>
            <button type="button" className="btn-big w-full border border-input bg-card" onClick={() => void send(step.person, step.capture, true)}>{t("Send for checking")}</button>
            {back}
          </div>
        );
      case "unknown":
        return (
          <div className="space-y-4">
            <div role="alert" className="space-y-3 rounded-xl border-2 border-caution bg-card p-5">
              <h1 className="font-heading text-2xl font-semibold">{t("Signal lost")}</h1>
              <p className="text-xl font-semibold">{step.person.name}</p>
              <p className="text-lg">{t(step.person.openRecord ? "We do not know yet if you are clocked out. Move to a place with signal, then check." : "We do not know yet if you are clocked in. Move to a place with signal, then check.")}</p>
            </div>
            <button type="button" className="btn-big w-full bg-primary text-primary-foreground" onClick={() => void choose(step.person.id, null)}>{t("Check now")}</button>
          </div>
        );
      case "done":
        return <ReceiptCard receipt={step.receipt} who={step.person.name} onDone={() => ready()} />;
      case "kept":
        return <SavedHere type={step.type} at={step.at} who={step.person.name} onDone={() => ready()} />;
      case "leave":
        return (
          <form action={logoutKiosk} className="space-y-4">
            <div className="space-y-2 rounded-xl border-2 border-caution bg-card p-5">
              <h1 className="font-heading text-2xl font-semibold">{t("Sign out this kiosk?")}</h1>
              <p className="text-lg">{t("Nobody can clock in on this phone until someone signs in with the Kiosk ID and password.")}</p>
            </div>
            <button type="submit" className="btn-big w-full bg-stop text-stop-foreground"><LogOut aria-hidden /> {t("Sign out")}</button>
            {back}
          </form>
        );
    }
  }

  function person({ person: p, capture, error }: Extract<Step, { name: "person" }>) {
    const open = openOf(p);
    const canClock = p.hasFace && (open !== null || isComplete(choice));
    return (
      <div className="space-y-6">
        <div>
          <h1 className="font-heading text-3xl font-semibold wrap-anywhere">{p.name}</h1>
          <p className="font-mono text-lg text-muted-foreground">{p.code}</p>
        </div>
        {error && <p role="alert" className="notice-bad">{say(error)}</p>}
        {p.roster && <RosterCards cards={p.roster.cards} onRead={(days) => readRoster(p, capture, days)} />}
        {!p.hasFace ? (
          <p role="alert" className="rounded-xl border-2 border-caution bg-card p-5 text-lg font-semibold">
            {t("Your face is not enrolled yet. Ask your supervisor to help you sign in once with your Worker ID and PIN.")}
          </p>
        ) : (
          <>
            {open === UNKNOWN_RECORD ? null : open ? (
              <dl className="space-y-3 rounded-xl border-2 border-go bg-card p-5 text-lg">
                <p className="text-xl font-semibold">{t("You are at work")}</p>
                <Row label={t("Clocked in")}>{dateTime(open.clockInAt)}</Row>
                <Row label={t("Shift")}>{t(open.shift)}</Row>
                <Row label={t("Package")}>{open.packageName}</Row>
                <Row label={t("Area")}>{open.subPackageName}</Row>
              </dl>
            ) : (
              <ClockFields packages={p.packages} subPackages={p.subPackages} now={p.roster?.now} choice={choice} onChange={(c) => setChoice(withOnlyChoices(p, c))} />
            )}
            <button
              type="button"
              disabled={!canClock}
              onClick={() => (capture ? void send(p, capture, false) : startScan(p))}
              className={cn("btn-big h-24 w-full text-3xl", open ? "bg-stop text-stop-foreground" : "bg-go text-go-foreground")}
            >
              {open ? <LogOut aria-hidden className="size-9!" /> : <LogIn aria-hidden className="size-9!" />} {t(open ? "Clock Out" : "Clock In")}
            </button>
            {copy && <SwapButton isIn={open === null} onSwap={() => setSwapped(!swapped)} />}
          </>
        )}
        {back}
      </div>
    );
  }

  return (
    <>
      {copy && <NoInternet />}
      <header className="border-b bg-card">
        <div className="mx-auto w-full max-w-md px-5 py-3">
          <p className="truncate font-heading text-xl font-semibold">{name}</p>
          <p className="text-base text-muted-foreground">{packages.join(", ")}</p>
        </div>
      </header>
      <main className="mx-auto w-full max-w-md px-5 py-6">{content()}</main>
      <footer className="mt-auto flex flex-col items-center gap-2 border-t bg-card px-5 py-4">
        {!copy && <div className="w-full max-w-md"><LanguagePicker footer /></div>}
        {!copy && step.name === "ready" && (
          <button type="button" className="min-h-12 text-base underline underline-offset-4" onClick={() => setStep({ name: "leave" })}>{t("Sign out this kiosk")}</button>
        )}
        <Brand />
      </footer>
    </>
  );
}

const SHORTEST = 3;

type SearchProps = {
  /** The phone's own list, when there is no internet. */
  copy: KioskCopy | null;
  onOffline: () => Promise<KioskCopy | null>;
  onChoose: (workerId: string) => void;
  onSignedOut: () => void;
};

/** Finds names while the worker types. */
function NameSearch({ copy, onOffline, onChoose, onSignedOut }: SearchProps) {
  const { t, say } = useTranslator();
  const [text, setText] = useState("");
  const [found, setFound] = useState<{ text: string; people: FoundName[]; more: boolean; error?: string } | null>(null);
  const query = text.trim();
  const leave = useEffectEvent(onSignedOut);
  const goOffline = useEffectEvent(onOffline);
  const local = copy !== null;
  useEffect(() => {
    if (local || query.length < SHORTEST) return;
    let stale = false;
    const timer = setTimeout(async () => {
      const answer = await withinTime(findByText(query)).catch(() => null);
      if (stale) return;
      if (!answer) {
        if (!(await goOffline())) setFound({ text: query, people: [], more: false, error: NO_SIGNAL });
        return;
      }
      if (answer.state === "signed-out") leave();
      else if (answer.state === "error") setFound({ text: query, people: [], more: false, error: answer.error });
      else setFound({ text: query, people: answer.people, more: answer.more });
    }, 300);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [query, local]);
  const online = query.length >= SHORTEST && found?.text === query ? found : null;
  const shown = copy && query.length >= SHORTEST ? { ...searchPeople(copy.people, query, NAMES_SHOWN), error: undefined } : online;
  return (
    <div className="space-y-4">
      <label className="block">
        <span className="field-label">{t(local ? "Your name or Worker ID" : "Your name, Worker ID or last 4 of your FIN")}</span>
        <input
          type="search" value={text} onChange={(e) => setText(e.target.value)} autoFocus maxLength={80}
          autoComplete="off" autoCorrect="off" spellCheck={false} className="input-big"
        />
      </label>
      <div aria-live="polite" className="space-y-3">
        {query.length < SHORTEST && <p className="text-base text-muted-foreground">{t("Type at least 3 letters or numbers.")}</p>}
        {query.length >= SHORTEST && !shown && <p className="text-base text-muted-foreground">{t("Please wait…")}</p>}
        {shown?.error && <p role="alert" className="notice-bad">{say(shown.error)}</p>}
        {shown && !shown.error && shown.people.length === 0 && <p className="text-lg font-semibold">{t("No name found. Check the spelling, or ask your supervisor.")}</p>}
        {shown?.people.map((p) => (
          <button
            key={p.id} type="button" onClick={() => onChoose(p.id)}
            className="flex min-h-18 w-full items-center justify-between gap-3 rounded-xl border-2 border-input bg-card px-5 py-3 text-left text-xl font-semibold"
          >
            <span className="min-w-0 wrap-anywhere">{p.name}</span>
            <span className="shrink-0 font-mono text-base font-normal text-muted-foreground">{p.code}</span>
          </button>
        ))}
        {shown?.more && <p className="text-base text-muted-foreground">{t("There are more names. Type more letters.")}</p>}
      </div>
    </div>
  );
}
