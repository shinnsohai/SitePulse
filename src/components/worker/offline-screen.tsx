"use client";

import { useEffect, useState } from "react";
import { Brand } from "@/components/brand";
import { PageLoading } from "@/components/page-loading";
import { ClockPanel } from "@/components/worker/clock-panel";
import { KioskPanel } from "@/components/worker/kiosk-panel";
import { RosterCards } from "@/components/worker/roster-cards";
import { NoInternet } from "@/components/worker/waiting";
import { sgDate } from "@/lib/dates";
import { fetchFaceFilesEarly } from "@/lib/face-client";
import { useTranslator } from "@/lib/i18n/client";
import { phoneNow, readCopy, useBackOnline, useWaiting } from "@/lib/offline-client";
import type { KioskCopy, WorkerCopy } from "@/lib/offline-types";
import { cardsToShow, type RosterCard, withRoster } from "@/lib/roster";

/** What the phone knows now. It changes when a clocking was sent. */
async function look(): Promise<Exclude<Found, null>> {
  const [worker, kiosk] = await Promise.all([readCopy("worker"), readCopy("kiosk")]);
  if (kiosk && (new URLSearchParams(location.search).has("kiosk") || !worker)) return { kiosk };
  if (!worker) return "nobody";
  const at = new Date(phoneNow());
  const roster = worker.roster ?? { cards: [], days: [] };
  return { worker, cards: cardsToShow(roster.cards.map((c) => ({ ...c, isRead: true })), sgDate(at)), scope: withRoster(worker, roster, at) };
}

type Found = { kiosk: KioskCopy } | { worker: WorkerCopy; cards: RosterCard[]; scope: ReturnType<typeof withRoster> } | "nobody" | null;

export function OfflineScreen() {
  const { t } = useTranslator();
  const [found, setFound] = useState<Found>(null);
  useEffect(() => {
    const query = new URLSearchParams(location.search);
    if (query.has("keep")) {
      // Hidden, only to keep the page and its files. See offline-keeper.tsx.
      void fetchFaceFilesEarly().then((all) => window.parent.postMessage(all ? "kept" : "failed", location.origin));
      return;
    }
    void look().then(setFound);
  }, []);
  useWaiting(() => void look().then(setFound));

  const nothing = found === "nobody" || (found !== null && "worker" in found && !found.worker.hasFace);
  useBackOnline(nothing, () => location.replace("/worker"));
  // The symbol too, so that the phone keeps it.
  if (found === null) return <><PageLoading /><div className="text-center"><Brand /></div></>;
  if (nothing) {
    return (
      <main className="mx-auto w-full max-w-md space-y-5 px-5 py-16 text-center">
        <h1 className="font-heading text-3xl font-semibold">{t("No internet")}</h1>
        <p className="text-lg">{t("Sign in once with internet. After that, you can clock in and out without it.")}</p>
        <button type="button" className="btn-big w-full bg-primary text-primary-foreground" onClick={() => location.replace("/worker")}>{t("Try again")}</button>
      </main>
    );
  }
  if (typeof found === "object" && "kiosk" in found) {
    return <KioskPanel name={found.kiosk.name} packages={found.kiosk.packages.map((p) => p.name)} workerSignedIn={false} offline={found.kiosk} />;
  }
  if (typeof found !== "object") return null;
  const { worker, cards, scope } = found;
  return (
    <>
      <NoInternet />
      <header className="border-b bg-card">
        <div className="mx-auto w-full max-w-md px-5 py-3">
          <p className="truncate font-heading text-xl font-semibold">{worker.name}</p>
          <p className="font-mono text-base text-muted-foreground">{worker.code}</p>
        </div>
      </header>
      <main className="mx-auto w-full max-w-md px-5 py-6">
        <ClockPanel worker={worker} {...scope} openRecord={worker.openRecord} alerts={[]} offline>
          <RosterCards cards={cards} />
        </ClockPanel>
      </main>
    </>
  );
}
