"use client";

import { CalendarCheck, CalendarX, Check, ChevronDown, LoaderCircle, Phone, TriangleAlert } from "lucide-react";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/lib/action-result";
import { useTranslator } from "@/lib/i18n/client";
import { phoneIn, type RosterCard, type RosterCardPlace, type Words } from "@/lib/roster";

/** Where the worker goes, with the briefing. Without `onRead`, as on a phone without internet, it is only shown. */
export function RosterCards({ cards, onRead }: { cards: RosterCard[]; onRead?: (days: RosterCard["days"]) => Promise<ActionResult> }) {
  const { t } = useTranslator();
  if (cards.length === 0) return null;
  return (
    <section aria-label={t("Your roster")} className="space-y-3">
      {cards.map((c) => (c.isRead || !onRead ? <ReadCard key={c.days[0].day} card={c} open={!onRead} /> : <ToRead key={c.days[0].day + c.days[0].publishedAt} card={c} onRead={onRead} />))}
    </section>
  );
}

function useDays(card: RosterCard) {
  const { day } = useTranslator();
  const [first, last] = [card.days[0].day, card.days.at(-1)!.day];
  return first === last ? day(first) : `${day(first)} - ${day(last)}`;
}

/** Closed, since it was read before. */
function ReadCard({ card, open }: { card: RosterCard; open: boolean }) {
  const { t } = useTranslator();
  const days = useDays(card);
  if (card.places.length === 0) return null;
  return (
    <details open={open} className="group rounded-xl border bg-card">
      <summary className="flex min-h-16 cursor-pointer list-none items-center gap-3 px-5 py-3 [&::-webkit-details-marker]:hidden">
        <CalendarCheck aria-hidden className="size-6 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block text-lg font-semibold">{days}</span>
          <span className="block text-base">{card.places.map((p) => [t(p.shift), p.times, p.packageName, p.areaName].filter(Boolean).join(", ")).join("; ")}</span>
        </span>
        <ChevronDown aria-hidden className="size-6 shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      <div className="border-t px-5 py-4"><Places places={card.places} /></div>
    </details>
  );
}

function ToRead({ card, onRead }: { card: RosterCard; onRead: (days: RosterCard["days"]) => Promise<ActionResult> }) {
  const { t, say } = useTranslator();
  const days = useDays(card);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const read = () =>
    start(async () => {
      setError(null);
      try {
        const result = await onRead(card.days);
        if (!result.ok) setError(result.error);
      } catch {
        setError("No signal. Try again.");
      }
    });
  const off = card.places.length === 0;
  const Icon = off ? CalendarX : CalendarCheck;
  return (
    <article className="space-y-4 rounded-xl border-2 border-foreground bg-card p-5">
      <div className="flex items-start gap-3">
        <Icon aria-hidden className="mt-0.5 size-7 shrink-0" />
        <div>
          <p className="text-base">{t(card.isChange ? "Your roster has changed" : "Your roster")}</p>
          <h2 className="font-heading text-2xl font-semibold">{days}</h2>
        </div>
      </div>
      {off ? <p className="text-lg">{t("You are not on the roster any more. Ask your supervisor if you are not sure.")}</p> : <Places places={card.places} />}
      {error && <p role="alert" className="notice-bad">{say(error)}</p>}
      <button type="button" disabled={pending} onClick={read} className="btn-big w-full border-2 border-foreground bg-card">
        {pending ? <LoaderCircle aria-hidden className="animate-spin" /> : <Check aria-hidden />} {t("I have read this")}
      </button>
    </article>
  );
}

function Places({ places }: { places: RosterCardPlace[] }) {
  const { t } = useTranslator();
  return (
    <ul className="divide-y-2">
      {places.map((p, i) => (
        <li key={i} className="space-y-4 py-4 first:pt-0 last:pb-0">
          <dl className="space-y-2 text-lg">
            <Line label={t("Shift")}>{[t(p.shift), p.times].filter(Boolean).join(", ")}</Line>
            {p.site && <Line label={t("Site")}>{p.site}</Line>}
            <Line label={t("Package")}>{p.packageName}</Line>
            {p.areaName && <Line label={t("Area")}>{p.areaName}</Line>}
            {p.role && <Line label={t("Your work")}>{p.role}</Line>}
            {p.place && <Line label={t("Where to go")}>{p.place}</Line>}
            {p.contact && <Line label={t("Contact person")}><Contact text={p.contact} /></Line>}
          </dl>
          {p.precautions && (
            <div className="rounded-lg border-2 border-caution p-4">
              <h3 className="flex items-center gap-2 text-lg font-semibold"><TriangleAlert aria-hidden className="size-6 shrink-0" /> {t("Be careful")}</h3>
              <Own words={p.precautions} />
            </div>
          )}
          {p.dayNote && <div><h3 className="text-base text-muted-foreground">{t("Note for the day")}</h3><Own words={p.dayNote} /></div>}
          {p.note && <div><h3 className="text-base text-muted-foreground">{t("Note for you")}</h3><p className="text-lg font-semibold break-words whitespace-pre-line">{p.note}</p></div>}
        </li>
      ))}
    </ul>
  );
}

const Line = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div>
    <dt className="text-base text-muted-foreground">{label}</dt>
    <dd className="font-semibold break-words">{children}</dd>
  </div>
);
const Own = ({ words }: { words: Words }) => <p lang={words.language} className="mt-1 text-lg break-words whitespace-pre-line">{words.text}</p>;

function Contact({ text }: { text: string }) {
  const number = phoneIn(text);
  if (!number) return text;
  return <a href={`tel:${number}`} className="inline-flex min-h-12 items-center gap-2 underline underline-offset-4"><Phone aria-hidden className="size-5 shrink-0" /> {text}</a>;
}
