/** The page's outline, shown at once while its data is on its way. */
export default function Loading() {
  return (
    <div role="status" className="space-y-5 motion-safe:animate-pulse">
      <span className="sr-only">Loading…</span>
      <div className="h-9 w-56 rounded-lg bg-muted" />
      <div className="h-20 rounded-xl bg-muted" />
      <div className="h-96 rounded-xl bg-muted" />
    </div>
  );
}
