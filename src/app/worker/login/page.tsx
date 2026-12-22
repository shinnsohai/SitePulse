import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Brand } from "@/components/brand";
import { WorkerLoginForm } from "@/components/worker/login-form";
import { getWorker } from "@/lib/worker-session";

export const metadata: Metadata = { title: "Worker sign in" };

export default async function WorkerLoginPage() {
  if (await getWorker()) redirect("/worker");
  return (
    <main className="mx-auto w-full max-w-md space-y-8 px-5 py-8">
      <Brand />
      <h1 className="font-heading text-4xl font-semibold">Sign in to clock in</h1>
      <WorkerLoginForm />
    </main>
  );
}
