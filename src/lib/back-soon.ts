import { NextResponse, type NextRequest } from "next/server";
import { PHRASES, type Phrase } from "@/lib/i18n/phrases";
import { LANGUAGE_CODES } from "@/lib/i18n/translator";

const PASS = "sitepulse_open";
const TEXTS = ["We will be back soon", "You cannot clock in or out here now. Write the time on paper and give it to your supervisor."] as const satisfies Phrase[];

/** Needs no database and no other file, and opens again by itself once the app is back. */
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="60"><meta name="robots" content="noindex"><title>Site Pulse by Clarity E&amp;C</title>
<style>body{margin:0;font:18px/1.5 system-ui,sans-serif;color:#0a0a0a;background:#fff}main{max-width:28rem;margin:auto;padding:3rem 1.25rem}
p{margin:0}section{padding:1.25rem 0;border-top:1px solid #e5e5e5}h1,h2{font-size:1.375rem;line-height:1.3;margin:0 0 .25rem}.name{font-weight:600;padding-bottom:1.25rem}</style></head>
<body><main><p class="name">Site Pulse by Clarity E&amp;C</p>${LANGUAGE_CODES.map((language, i) => {
  const [title, text] = TEXTS.map((phrase) => (language === "en" ? phrase : PHRASES[phrase][language]));
  const heading = i === 0 ? "h1" : "h2";
  return `<section lang="${language}"><${heading}>${title}</${heading}><p>${text}</p></section>`;
}).join("")}</main></body></html>`;

/**
 * The answer to every request while BACK_SOON is set, or null when this one may go on.
 * With a word of 8 letters or more in BACK_SOON, opening /admin?open=WORD lets that browser in, to test before everyone else.
 */
export function closedResponse(request: NextRequest): NextResponse | null {
  const word = process.env.BACK_SOON?.trim();
  if (!word) return null;
  // The timed job must not send reminders meanwhile, whoever asks.
  if (!request.nextUrl.pathname.startsWith("/api") && word.length >= 8) {
    if (request.nextUrl.searchParams.get("open") === word) {
      const url = new URL(request.url);
      url.searchParams.delete("open");
      const response = NextResponse.redirect(url);
      response.cookies.set(PASS, word, { httpOnly: true, sameSite: "lax", secure: url.protocol === "https:", path: "/" });
      return response;
    }
    if (request.cookies.get(PASS)?.value === word) return null;
  }
  return new NextResponse(page, {
    status: 503,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "retry-after": "600" },
  });
}
