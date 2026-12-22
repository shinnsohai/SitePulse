import { HardHat, LayoutDashboard } from "lucide-react";
import Link from "next/link";
import { Brand } from "@/components/brand";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-5 px-5 py-10">
      <Brand />
      <h1 className="mb-3 font-heading text-4xl font-bold">Site attendance</h1>
      <Link href="/worker" className="btn-big h-28 w-full bg-primary text-2xl text-primary-foreground">
        <HardHat aria-hidden className="size-9!" /> I am a worker
      </Link>
      <Link href="/admin" className="btn-big w-full border-2 border-foreground/70 bg-card">
        <LayoutDashboard aria-hidden /> Admin dashboard
      </Link>
    </main>
  );
}
