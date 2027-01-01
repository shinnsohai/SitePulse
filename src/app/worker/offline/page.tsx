import type { Metadata } from "next";
import { OfflineScreen } from "@/components/worker/offline-screen";

export const metadata: Metadata = { title: "No internet" };

/** Kept on the phone and opened when it has no internet, so it has nothing about anyone in it. */
export default function OfflinePage() {
  return <OfflineScreen />;
}
