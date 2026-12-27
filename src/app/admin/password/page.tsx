import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { FirstPassword } from "@/components/admin/first-password";
import { BrandIntro } from "@/components/brand";
import { requireAdmin } from "@/lib/admin-auth";

export const metadata: Metadata = { title: "Choose your password" };

export default async function FirstPasswordPage() {
  const admin = await requireAdmin({ evenWithGivenPassword: true });
  if (!admin.mustChangePassword) redirect("/admin/account");
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-5 py-10">
      <BrandIntro />
      <h1 className="text-center font-heading text-3xl font-semibold">Choose your password</h1>
      <p className="text-center text-muted-foreground">A Super Admin set the one you use now. Choose one that only you know.</p>
      <FirstPassword />
    </main>
  );
}
