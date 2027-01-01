import { HardHat } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import photo from "@/assets/site-structure.jpg";
import { AdminLoginForm } from "@/components/admin/login-form";
import { SignInLayout } from "@/components/sign-in-layout";
import { getAdmin } from "@/lib/admin-auth";

export const metadata: Metadata = { title: "Admin sign in" };

export default async function AdminLoginPage() {
  if (await getAdmin()) redirect("/admin");
  return (
    <SignInLayout photo={photo} photoPosition="object-[25%_75%]">
      <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-5 py-10">
        <div>
          <h1 className="font-heading text-3xl font-semibold">Admin sign in</h1>
          <p className="mt-1 text-muted-foreground">Attendance, timecards and workers</p>
        </div>
        <AdminLoginForm />
        <Link href="/worker/login" className="flex min-h-11 items-center justify-center gap-2 rounded-full border border-input px-4 text-sm font-medium">
          <HardHat aria-hidden className="size-4 shrink-0" /> Worker sign in
        </Link>
      </main>
    </SignInLayout>
  );
}
