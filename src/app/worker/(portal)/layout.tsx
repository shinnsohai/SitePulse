import { LogOut } from "lucide-react";
import { logoutWorker } from "@/app/worker/actions";
import { requireWorker } from "@/lib/worker-session";

export default async function WorkerLayout({ children }: { children: React.ReactNode }) {
  const worker = await requireWorker();
  return (
    <>
      <header className="bg-primary text-primary-foreground">
        <div className="mx-auto flex w-full max-w-md items-center justify-between gap-3 px-5 py-3">
          <div className="min-w-0">
            <p className="truncate font-heading text-xl font-semibold">{worker.full_name}</p>
            <p className="text-base opacity-85">
              {worker.worker_code}
              {worker.trade && `, ${worker.trade}`}
            </p>
          </div>
          <form action={logoutWorker}>
            <button
              type="submit"
              className="flex h-14 items-center gap-2 rounded-xl border-2 border-current px-4 text-lg font-semibold"
            >
              <LogOut aria-hidden className="size-5" /> Exit
            </button>
          </form>
        </div>
      </header>
      <main className="mx-auto w-full max-w-md px-5 py-6">{children}</main>
    </>
  );
}
