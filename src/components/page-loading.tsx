import Image from "next/image";
import lenix from "@/assets/lenix.webp";

/** Shown at once while a page's data is on its way. The logo has a white background. */
export function PageLoading({ label = "Loading…" }: { label?: string }) {
  return (
    <div role="status" className="flex min-h-[60vh] flex-col items-center justify-center gap-4">
      <Image src={lenix} alt="" unoptimized loading="eager" className="logo-fade h-auto w-56 sm:w-72" />
      <p className="text-lg font-semibold">{label}</p>
    </div>
  );
}

/** Fetches the logo while the browser is idle, so it is ready before the first slow page. */
export function PrefetchLoadingLogo() {
  return <link rel="prefetch" as="image" href={lenix.src} />;
}
