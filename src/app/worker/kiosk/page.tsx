import type { Metadata } from "next";
import { KioskPanel } from "@/components/worker/kiosk-panel";
import { requireKiosk } from "@/lib/kiosk-session";
import { loadPackages } from "@/lib/reference-data";
import { getWorker } from "@/lib/worker-session";

export const metadata: Metadata = { title: "Kiosk" };

export default async function KioskPage() {
  const kiosk = await requireKiosk();
  const [{ packages }, worker] = await Promise.all([loadPackages(), getWorker()]);
  return (
    <KioskPanel
      name={kiosk.name}
      packages={packages.filter((p) => p.is_active && kiosk.packageIds.includes(p.id)).map((p) => p.name)}
      workerSignedIn={worker !== null}
    />
  );
}
