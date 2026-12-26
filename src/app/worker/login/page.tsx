import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BrandIntro } from "@/components/brand";
import { LanguagePicker } from "@/components/worker/language";
import { WorkerLoginForm } from "@/components/worker/login-form";
import { getTranslator, offeredLanguages } from "@/lib/i18n/server";
import { getWorker } from "@/lib/worker-session";

export const metadata: Metadata = { title: "Worker sign in" };

export default async function WorkerLoginPage() {
  if (await getWorker()) redirect("/worker");
  const { t } = await getTranslator();
  return (
    <main className="mx-auto w-full max-w-md space-y-5 px-5 py-4">
      <LanguagePicker offered={offeredLanguages()} />
      <BrandIntro />
      <h1 className="text-center font-heading text-4xl font-semibold">{t("Sign in to clock in")}</h1>
      <WorkerLoginForm />
    </main>
  );
}
