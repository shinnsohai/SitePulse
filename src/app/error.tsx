"use client";

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto w-full max-w-md space-y-5 px-5 py-16 text-center">
      <h1 className="font-heading text-3xl font-semibold">This page could not load</h1>
      <p className="text-lg">Check your connection, then try again.</p>
      <button type="button" className="btn-big w-full bg-primary text-primary-foreground" onClick={() => retry()}>
        Try again
      </button>
    </main>
  );
}
