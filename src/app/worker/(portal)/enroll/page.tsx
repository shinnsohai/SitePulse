import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { EnrollFace } from "@/components/worker/enroll-face";
import { requireWorker } from "@/lib/worker-session";

export const metadata: Metadata = { title: "Scan your face" };

export default async function EnrollPage() {
  const worker = await requireWorker();
  if (worker.face_descriptor) redirect("/worker");
  return (
    <>
      <h1 className="font-heading text-3xl font-semibold">Scan your face</h1>
      <p className="mt-2 mb-5 text-lg">
        You do this once. Take off your helmet, mask and dark glasses. Your photo is kept only to check your attendance.
      </p>
      <EnrollFace />
    </>
  );
}
