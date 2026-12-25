import { LogOut } from "lucide-react";
import { logoutWorker } from "@/app/worker/actions";
import { Brand } from "@/components/brand";
import { WorkerNav } from "@/components/worker/nav";
import { requireWorker } from "@/lib/worker-session";

export default async function WorkerLayout({ children }: { children: React.ReactNode }) {
  const worker = await requireWorker();
  return (
    <>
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
      <footer className="mt-auto flex justify-center border-t bg-card px-5 py-4">
        <Brand />
      </footer>
    </>
  );
}
