import { UserRound } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import photo from "@/assets/site-team.jpg";
import { SignInLayout } from "@/components/sign-in-layout";
import { KioskLoginForm } from "@/components/worker/kiosk-login-form";
import { LanguagePicker } from "@/components/worker/language";
import { getTranslator } from "@/lib/i18n/server";
import { getKiosk } from "@/lib/kiosk-session";

export const metadata: Metadata = { title: "Kiosk sign in" };

export default async function KioskLoginPage() {
  if (await getKiosk()) redirect("/worker/kiosk");
  const { t } = await getTranslator();
  return (
    <SignInLayout photo={photo} photoPosition="object-[85%_70%]" t={t}>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center space-y-5 px-5 py-5">
        <LanguagePicker />
        <h1 className="text-center font-heading text-4xl font-semibold">{t("Kiosk sign in")}</h1>
        <p className="text-center text-lg">{t("This phone becomes a shared phone, where every worker can clock in and out.")}</p>
        <KioskLoginForm />
        <Link href="/worker/login" className="flex min-h-14 items-center justify-center gap-2 rounded-full border border-input px-5 text-lg font-semibold">
          <UserRound aria-hidden className="size-5 shrink-0" /> {t("Worker sign in")}
        </Link>
      </main>
    </SignInLayout>
  );
}
