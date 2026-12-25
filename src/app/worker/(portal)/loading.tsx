import { LoaderCircle } from "lucide-react";

/** Shown at once while the page's data is on its way. */
export default function Loading() {
  return (
    <div role="status" className="flex flex-col items-center gap-4 py-20">
      <LoaderCircle aria-hidden className="size-14 animate-spin" />
      <p className="text-xl font-semibold">Loading…</p>
    </div>
  );
}
