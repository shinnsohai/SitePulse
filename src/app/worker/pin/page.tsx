import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { logoutWorker } from "@/app/worker/actions";
import { BrandIntro } from "@/components/brand";
import { LanguagePicker } from "@/components/worker/language";
import { PinForm } from "@/components/worker/pin-form";
import { getTranslator, offeredLanguages } from "@/lib/i18n/server";
import { getWorker } from "@/lib/worker-session";

export const metadata: Metadata = { title: "Choose your PIN" };

/** Outside the portal, because the portal sends workers here until they have their own PIN. */
export default async function PinPage() {
  const worker = await getWorker();
  if (!worker) redirect("/worker/login");
  const { t } = await getTranslator();
  return (
    <main className="mx-auto w-full max-w-md space-y-5 px-5 py-4">
      <LanguagePicker offered={offeredLanguages()} />
      <BrandIntro />
      <PinForm />
      {worker.must_change_pin ? (
        <form action={logoutWorker}>
          <button type="submit" className="btn-big w-full border border-input bg-card">{t("Exit")}</button>
        </form>
      ) : (
        <Link href="/worker" className="btn-big w-full border border-input bg-card">{t("Back")}</Link>
      )}
    </main>
  );
}
