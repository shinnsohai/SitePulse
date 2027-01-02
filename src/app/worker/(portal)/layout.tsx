import { Banknote, IdCard, KeyRound, LogOut } from "lucide-react";
import Link from "next/link";
import { logoutWorker } from "@/app/worker/actions";
import { Brand } from "@/components/brand";
import { PrefetchLoadingLogo } from "@/components/page-loading";
import { LanguagePicker } from "@/components/worker/language";
import { WorkerNav } from "@/components/worker/nav";
import { getTranslator } from "@/lib/i18n/server";
import { loadWorkerNotices } from "@/lib/notices";
import { requireWorker } from "@/lib/worker-session";

export default async function WorkerLayout({ children }: { children: React.ReactNode }) {
  const worker = await requireWorker();
  const { t, language } = await getTranslator();
  const notices = await loadWorkerNotices(worker.id, language);
  return (
    <>
      <PrefetchLoadingLogo />
      <header className="border-b bg-card">
        <div className="mx-auto flex w-full max-w-md items-center justify-between gap-3 px-5 py-3">
          <div className="min-w-0">
            <p className="truncate font-heading text-xl font-semibold">{worker.full_name}</p>
            <p className="text-base text-muted-foreground">
              <span className="font-mono">{worker.worker_code}</span>
              {worker.trade && `, ${worker.trade}`}
            </p>
          </div>
          <form action={logoutWorker}>
            <button
              type="submit"
              className="flex h-14 items-center gap-2 rounded-full border border-input px-5 text-lg font-semibold"
            >
              <LogOut aria-hidden className="size-5" /> {t("Exit")}
            </button>
          </form>
        </div>
        <WorkerNav unread={notices.filter((n) => !n.read_at).length} />
      </header>
      <main className="mx-auto w-full max-w-md px-5 py-6">{children}</main>
      <footer className="mt-auto flex flex-col items-center gap-2 border-t bg-card px-5 py-4">
        <div className="w-full max-w-md"><LanguagePicker footer /></div>
        {!worker.pin_changed_at && <p className="text-center text-base">{t("Choose your own PIN, so nobody can clock in for you.")}</p>}
        <div className="flex flex-wrap justify-center gap-x-8">
          <Link href="/worker/details" className="flex min-h-12 items-center gap-2 text-lg font-semibold underline underline-offset-4">
            <IdCard aria-hidden className="size-5" /> {t("My details")}
          </Link>
          <Link href="/worker/payslips" className="flex min-h-12 items-center gap-2 text-lg font-semibold underline underline-offset-4">
            <Banknote aria-hidden className="size-5" /> {t("My payslips")}
          </Link>
          <Link href="/worker/pin" className="flex min-h-12 items-center gap-2 text-lg font-semibold underline underline-offset-4">
            <KeyRound aria-hidden className="size-5" /> {t("Change PIN")}
          </Link>
        </div>
        <Brand />
      </footer>
    </>
  );
}
