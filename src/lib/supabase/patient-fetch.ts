import "server-only";

/** Longer than the 8 seconds after which Supabase stops a query by itself. */
export const waitMs = () => Number(process.env.DATABASE_WAIT_MS) || 10_000;

// Database functions that may be given up on: they only read, or losing their answer does no harm.
const MAY_GIVE_UP = new Set(["claim_login_attempt", "record_device", "timecards", "timecard_review_counts", "timecards_of_day", "my_companies", "roster_board", "roster_week", "roster_grid"]);

/**
 * Stops waiting for a database that does not answer, so that people see a message instead of
 * endless loading. Saving is never cut off: it may still go through, and "Could not save" would
 * then be untrue. Files are not limited either, since a large one takes long on its own.
 */
export const patientFetch: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const [, called] = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/) ?? [];
  const mayGiveUp = url.pathname.startsWith("/rest/v1/") && (method === "GET" || method === "HEAD" || MAY_GIVE_UP.has(called));
  if (!mayGiveUp) return fetch(input, init);

  const limit = AbortSignal.timeout(waitMs());
  try {
    return await fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, limit]) : limit });
  } catch (e) {
    if (!limit.aborted) throw e;
    // An answer, not an error: Supabase would ask three more times after an error, and an overloaded
    // database needs fewer questions.
    return Response.json({ message: `The database did not answer within ${waitMs() / 1000} seconds.`, code: "SLOW" }, { status: 504 });
  }
};
