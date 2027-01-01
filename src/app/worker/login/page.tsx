import { LayoutDashboard, MonitorSmartphone } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import photo from "@/assets/site-team.jpg";
import { SignInLayout } from "@/components/sign-in-layout";
import { LanguagePicker } from "@/components/worker/language";
import { WorkerLoginForm } from "@/components/worker/login-form";
import { getTranslator } from "@/lib/i18n/server";
import { getWorker } from "@/lib/worker-session";

export const metadata: Metadata = { title: "Worker sign in" };

export default async function WorkerLoginPage() {
  if (await getWorker()) redirect("/worker");
  const { t } = await getTranslator();
  return (
    <SignInLayout photo={photo} photoPosition="object-[85%_70%]" t={t}>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center space-y-5 px-5 py-5">
        <LanguagePicker />
        <h1 className="text-center font-heading text-4xl font-semibold">{t("Sign in to clock in")}</h1>
        <WorkerLoginForm />
        <Link href="/admin/login" className="flex min-h-14 items-center justify-center gap-2 rounded-full border border-input px-5 text-lg font-semibold">
          <LayoutDashboard aria-hidden className="size-5 shrink-0" /> {t("Admin sign in")}
        </Link>
        <Link href="/worker/kiosk/login" className="flex min-h-12 items-center justify-center gap-2 text-base font-semibold underline underline-offset-4">
          <MonitorSmartphone aria-hidden className="size-5 shrink-0" /> {t("Kiosk sign in")}
        </Link>
      </main>
    </SignInLayout>
  );
}
