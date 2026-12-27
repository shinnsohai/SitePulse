import { formatTime, sgDate } from "@/lib/dates";
import type { Phrase } from "@/lib/i18n/phrases";

/** Each language by its own name, so that a worker can find theirs. */
export const LANGUAGES = { en: "English", bn: "বাংলা", ta: "தமிழ்", zh: "中文" } as const;
export type Language = keyof typeof LANGUAGES;
/** Take a language out once someone who speaks it has checked every phrase. */
export const ON_TRIAL: readonly Language[] = ["bn", "ta", "zh"];
export const LANGUAGE_CODES = Object.keys(LANGUAGES) as Language[];
type Values = Record<string, string | number>;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;

/**
 * `phrases` holds one language, by the English words; English itself needs none.
 * Dates are built from phrases, not by the browser, because phones and the server
 * can spell the same month differently.
 */
export function createTranslator(language: Language, phrases: Record<string, string>) {
  /** For a message that arrives as text, such as an error from the server. One without a translation stays in English. */
  const say = (message: string) => phrases[message] ?? message;
  const t = (phrase: Phrase, values: Values = {}) =>
    say(phrase).replace(/\{(\w+)\}/g, (all, name: string) => String(values[name] ?? all));
  const parts = (date: string) => {
    const at = new Date(`${date}T00:00:00Z`);
    return { weekday: t(WEEKDAYS[at.getUTCDay()]), day: at.getUTCDate(), month: at.getUTCMonth(), year: at.getUTCFullYear() };
  };
  const short = (date: string) => {
    const p = parts(date);
    return { ...p, month: t(SHORT[p.month]) };
  };
  /** "5 Mar 2026" */
  const date = (d: string) => t("{day} {month} {year}", short(d));
  return {
    language,
    t,
    say,
    /** "Thu 5 Mar" */
    day: (d: string) => t("{weekday} {day} {month}", short(d)),
    date,
    /** "March 2026", for any day in it. */
    month: (d: string) => t("{month} {year}", { ...parts(d), month: t(LONG[parts(d).month]) }),
    dateTime: (iso: string) => `${date(sgDate(new Date(iso)))}, ${formatTime(iso)}`,
  };
}
export type Translator = ReturnType<typeof createTranslator>;
