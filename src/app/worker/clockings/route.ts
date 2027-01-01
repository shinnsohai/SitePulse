import type { NextRequest } from "next/server";
import { offlineCopy, receiveLate } from "@/lib/late-clocking-server";

const NO_STORE = { "cache-control": "no-store" };

/** What this phone keeps for when it has no internet. With ?ping only the time, to see whether the internet is back. */
export async function GET(request: NextRequest) {
  if (request.nextUrl.searchParams.has("ping")) return Response.json({ now: Date.now() }, { headers: NO_STORE });
  return Response.json(await offlineCopy(), { headers: NO_STORE });
}

/** One clocking that the phone kept. Any answer but 200 means: try again later. Sent by public/sw.js. */
export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== request.headers.get("host")) return new Response(null, { status: 403 });
  try {
    return Response.json(await receiveLate(await request.formData()), { headers: NO_STORE });
  } catch (e) {
    console.error("A late clocking could not be taken in", e);
    return new Response(null, { status: 503, headers: NO_STORE });
  }
}
