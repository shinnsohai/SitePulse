import { KeyRound, LogOut } from "lucide-react";
import Link from "next/link";
import { logoutWorker } from "@/app/worker/actions";
import { Brand } from "@/components/brand";
import { PrefetchLoadingLogo } from "@/components/page-loading";
import { WorkerNav } from "@/components/worker/nav";
import { requireWorker } from "@/lib/worker-session";

export default async function WorkerLayout({ children }: { children: React.ReactNode }) {
  const worker = await requireWorker();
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
              <LogOut aria-hidden className="size-5" /> Exit
            </button>
          </form>
        </div>
        <WorkerNav />
      </header>
      <main className="mx-auto w-full max-w-md px-5 py-6">{children}</main>
      <footer className="mt-auto flex flex-col items-center gap-2 border-t bg-card px-5 py-4">
        {!worker.pin_changed_at && <p className="text-center text-base">Choose your own PIN, so nobody can clock in for you.</p>}
        <Link href="/worker/pin" className="flex min-h-12 items-center gap-2 text-lg font-semibold underline underline-offset-4">
          <KeyRound aria-hidden className="size-5" /> Change PIN
        </Link>
        <Brand />
      </footer>
    </>
  );
}
