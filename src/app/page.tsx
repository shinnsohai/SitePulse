import { HardHat, LayoutDashboard } from "lucide-react";
import Link from "next/link";
import { BrandIntro } from "@/components/brand";
import { offeredLanguages } from "@/lib/i18n/server";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col bg-linear-to-b from-[#87a8c8] to-[#f5e9d8]">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-5 px-5 py-10">
        <BrandIntro />
        <h1 className="text-center mb-3 font-heading text-4xl font-semibold">Site attendance</h1>
        <Link href="/worker" className="btn-big h-24 w-full bg-go text-2xl text-go-foreground">
          <HardHat aria-hidden className="size-9!" />
          <span>
            I am a worker
            {offeredLanguages().length > 1 && (
              <span className="block text-base font-medium"><span lang="bn">কর্মী</span> · <span lang="ta">பணியாளர்</span> · <span lang="zh">工人</span></span>
            )}
          </span>
        </Link>
        <Link href="/admin" className="btn-big w-full border border-input bg-card">
          <LayoutDashboard aria-hidden /> Admin dashboard
        </Link>
      </div>
    </main>
  );
}
