import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AdminLoginForm } from "@/components/admin/login-form";
import { BrandIntro } from "@/components/brand";
import { getAdmin } from "@/lib/admin-auth";

export const metadata: Metadata = { title: "Admin sign in" };

export default async function AdminLoginPage() {
  if (await getAdmin()) redirect("/admin");
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-5 py-10">
      <BrandIntro />
      <h1 className="text-center font-heading text-3xl font-semibold">Admin sign in</h1>
      <AdminLoginForm />
    </main>
  );
}
