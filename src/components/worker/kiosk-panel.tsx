"use client";

import { LoaderCircle, LogIn, LogOut, ScanFace, Search, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  closeWorkerPages, findByFace, findByText, type FoundName, type KioskAnswer, type KioskPerson, logoutKiosk, openPerson, submitKioskClock,
} from "@/app/worker/kiosk/actions";
import { Brand } from "@/components/brand";
import { type ClockChoice, ClockFields, clockForm, isComplete, NO_CHOICE, ReceiptCard, Row, WARNING } from "@/components/worker/clock-panel";
import { FaceCamera } from "@/components/worker/face-camera";
import { LanguagePicker } from "@/components/worker/language";
import type { ClockResult, Receipt } from "@/lib/clocking";
import { type Capture, loadFaceApi } from "@/lib/face-client";
import { formatDistance, type Position } from "@/lib/geo";
import { getPosition } from "@/lib/geo-client";
import { useTranslator } from "@/lib/i18n/client";
import type { Phrase } from "@/lib/i18n/phrases";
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
  | { name: "leave" };

/** Someone walked away: the next person must not clock as them. */
const IDLE_MS = 60_000;
const RECEIPT_MS = 8_000;
/** Keeps a phone that is on all day up to date, and notices that it was signed out. */
const REFRESH_MS = 10 * 60_000;
const NO_SIGNAL: Phrase = "Could not connect. Check the signal and try again.";

/** What is the only choice needs no choosing. */
function withOnlyChoices(person: KioskPerson, choice: ClockChoice): ClockChoice {
  const packageId = choice.packageId || (person.packages.length === 1 ? person.packages[0].id : "");
  const areas = person.subPackages.filter((s) => s.package_id === packageId);
  return { ...choice, packageId, subPackageId: choice.subPackageId || (areas.length === 1 ? areas[0].id : "") };
}

export function KioskPanel({ name, packages, workerSignedIn }: { name: string; packages: string[]; workerSignedIn: boolean }) {
  const { t, say, dateTime } = useTranslator();
  const router = useRouter();
  const [step, setStep] = useState<Step>({ name: "ready" });
  const [choice, setChoice] = useState<ClockChoice>(NO_CHOICE);
  const position = useRef<Promise<Position> | null>(null);
  // Raised by every new start, so that an answer for the person before is dropped.
  const turn = useRef(0);

  const ready = (error?: string) => {
    turn.current++;
    position.current = null;
    setChoice(NO_CHOICE);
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

  const giveUp = useEffectEvent(() => ready());
  useEffect(() => {
    if (step.name === "busy") return;
    if (step.name === "ready") {
      const timer = setInterval(() => navigator.onLine && router.refresh(), REFRESH_MS);
      return () => clearInterval(timer);
    }
    const wait = step.name === "done" ? RECEIPT_MS : IDLE_MS;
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

  /** The answer, or null when it came too late or there was none. */
  async function ask<T>(question: Promise<KioskAnswer<T>>): Promise<({ state: "ok" } & T) | null> {
    const mine = ++turn.current;
    setStep({ name: "busy", text: "Please wait…" });
    const answer = await question.catch((): KioskAnswer<T> => ({ state: "error", error: NO_SIGNAL }));
    if (mine !== turn.current) return null;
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

  function show(person: KioskPerson, capture: Capture | null, error?: string) {
    setChoice((c) => withOnlyChoices(person, c));
    setStep({ name: "person", person, capture, error });
  }

  async function scanned(capture: Capture, person?: KioskPerson) {
    if (person) return send(person, capture, false);
    if (!capture.descriptor) return setStep({ name: "search", capture, notice: "We could not recognise you. Find your name instead." });
    const answer = await ask(findByFace(capture.descriptor));
    if (!answer) return;
    if (answer.person) setStep({ name: "confirm", person: answer.person, capture });
    else setStep({ name: "search", capture, notice: "We could not recognise you. Find your name instead." });
  }

  async function choose(workerId: string, capture: Capture | null) {
    const answer = await ask(openPerson(workerId));
    if (!answer) return;
    if (answer.person) show(answer.person, capture);
    else ready("This worker cannot clock in. Ask your supervisor.");
  }

  async function send(person: KioskPerson, capture: Capture, acceptFlag: boolean) {
    const mine = ++turn.current;
    setStep({ name: "busy", text: "Checking location and face…" });
    let where: Position;
    try {
      where = await (position.current ?? getPosition());
    } catch (e) {
      position.current = null;
      return show(person, capture, e instanceof Error ? e.message : "Could not find your location.");
    }
    const form = await clockForm({ type: person.openRecord ? "out" : "in", choice, where, capture, acceptFlag });
    const result = await submitKioskClock(person.id, form).catch(() => null);
    if (mine !== turn.current) return;
    if (!result) setStep({ name: "unknown", person });
    else if (result.state === "signed-out") signedOut();
    else if (result.state === "saved") setStep({ name: "done", person, receipt: result.receipt });
    else if (result.state === "warning") setStep({ name: "warning", person, capture, result });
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
            <button type="button" className="btn-big h-32 w-full bg-primary text-3xl text-primary-foreground" onClick={() => startScan()}>
              <ScanFace aria-hidden className="size-12!" /> {t("Scan my face")}
            </button>
            <button type="button" className="btn-big h-20 w-full border border-input bg-card text-2xl" onClick={() => setStep({ name: "search", capture: null })}>
              <Search aria-hidden /> {t("Find my name")}
            </button>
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
            <NameSearch onChoose={(id) => void choose(id, step.capture)} onSignedOut={signedOut} />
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
                <TriangleAlert aria-hidden className="size-9 shrink-0" /> {t(step.person.openRecord ? "Not clocked out yet" : "Not clocked in yet")}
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
    const open = p.openRecord;
    const canClock = p.hasFace && (open !== null || isComplete(choice));
    return (
      <div className="space-y-6">
        <div>
          <h1 className="font-heading text-3xl font-semibold wrap-anywhere">{p.name}</h1>
          <p className="font-mono text-lg text-muted-foreground">{p.code}</p>
        </div>
        {error && <p role="alert" className="notice-bad">{say(error)}</p>}
        {!p.hasFace ? (
          <p role="alert" className="rounded-xl border-2 border-caution bg-card p-5 text-lg font-semibold">
            {t("Your face is not enrolled yet. Ask your supervisor to help you sign in once with your Worker ID and PIN.")}
          </p>
        ) : (
          <>
            {open ? (
              <dl className="space-y-3 rounded-xl border-2 border-go bg-card p-5 text-lg">
                <p className="text-xl font-semibold">{t("You are at work")}</p>
                <Row label={t("Clocked in")}>{dateTime(open.clockInAt)}</Row>
                <Row label={t("Shift")}>{t(open.shift)}</Row>
                <Row label={t("Package")}>{open.packageName}</Row>
                <Row label={t("Area")}>{open.subPackageName}</Row>
              </dl>
            ) : (
              <ClockFields packages={p.packages} subPackages={p.subPackages} choice={choice} onChange={(c) => setChoice(withOnlyChoices(p, c))} />
            )}
            <button
              type="button"
              disabled={!canClock}
              onClick={() => (capture ? void send(p, capture, false) : startScan(p))}
              className={cn("btn-big h-24 w-full text-3xl", open ? "bg-stop text-stop-foreground" : "bg-go text-go-foreground")}
            >
              {open ? <LogOut aria-hidden className="size-9!" /> : <LogIn aria-hidden className="size-9!" />} {t(open ? "Clock Out" : "Clock In")}
            </button>
          </>
        )}
        {back}
      </div>
    );
  }

  return (
    <>
      <header className="border-b bg-card">
        <div className="mx-auto w-full max-w-md px-5 py-3">
          <p className="truncate font-heading text-xl font-semibold">{name}</p>
          <p className="text-base text-muted-foreground">{packages.join(", ")}</p>
        </div>
      </header>
      <main className="mx-auto w-full max-w-md px-5 py-6">{content()}</main>
      <footer className="mt-auto flex flex-col items-center gap-2 border-t bg-card px-5 py-4">
        <div className="w-full max-w-md"><LanguagePicker footer /></div>
        {step.name === "ready" && (
          <button type="button" className="min-h-12 text-base underline underline-offset-4" onClick={() => setStep({ name: "leave" })}>{t("Sign out this kiosk")}</button>
        )}
        <Brand />
      </footer>
    </>
  );
}

const SHORTEST = 3;

/** Finds names while the worker types. */
function NameSearch({ onChoose, onSignedOut }: { onChoose: (workerId: string) => void; onSignedOut: () => void }) {
  const { t, say } = useTranslator();
  const [text, setText] = useState("");
  const [found, setFound] = useState<{ text: string; people: FoundName[]; more: boolean; error?: string } | null>(null);
  const query = text.trim();
  const leave = useEffectEvent(onSignedOut);
  useEffect(() => {
    if (query.length < SHORTEST) return;
    let stale = false;
    const timer = setTimeout(async () => {
      const answer = await findByText(query).catch(() => ({ state: "error" as const, error: NO_SIGNAL }));
      if (stale) return;
      if (answer.state === "signed-out") leave();
      else if (answer.state === "error") setFound({ text: query, people: [], more: false, error: answer.error });
      else setFound({ text: query, people: answer.people, more: answer.more });
    }, 300);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [query]);
  const shown = query.length >= SHORTEST && found?.text === query ? found : null;
  return (
    <div className="space-y-4">
      <label className="block">
        <span className="field-label">{t("Your name, Worker ID or last 4 of your FIN")}</span>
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
