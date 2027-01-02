"use server";

import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { revalidatePath, updateTag } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { fail, id, invalid, UNKNOWN } from "@/lib/admin-action";
import { logEvent } from "@/lib/admin-log";
import { requireAdmin, requireSuperAdmin } from "@/lib/admin-auth";
import { removePhotos } from "@/lib/attendance";
import { supabaseAnonKey, supabaseUrl } from "@/lib/env";
import { readPng, uploadPng } from "@/lib/png";
import { REFERENCE } from "@/lib/reference-data";
import { removeUnused, saveSignature } from "@/lib/signatures";
import { createServiceClient, LOGO_BUCKET } from "@/lib/supabase/service";
import { adminNameSchema, adminPasswordSchema, adminSchema, companyNameSchema } from "@/lib/validation";

// -------------------------------------------------------------- my account

export async function saveMyName(name: string): Promise<ActionResult> {
  const admin = await requireAdmin();
  const parsed = adminNameSchema.safeParse(name);
  if (!parsed.success) return invalid(parsed.error);
  const { error } = await createServiceClient().from("profiles").update({ full_name: parsed.data }).eq("id", admin.id);
  if (error) return fail(error);
  if (parsed.data !== admin.name) await logEvent(admin.id, "account.name", undefined, [{ field: "full_name", from: admin.name, to: parsed.data }]);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

export async function saveMySignature(form: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  try {
    if (!(await saveSignature({ admin_id: admin.id }, form.get("signature")))) return { ok: false, error: "The e-sign could not be read. Draw it again." };
  } catch (e) {
    console.error("saveMySignature failed", e);
    return { ok: false, error: "Could not save. Try again." };
  }
  await logEvent(admin.id, "account.signature");
  revalidatePath("/admin/account");
  return { ok: true };
}

export async function changeMyPassword(form: FormData): Promise<ActionResult> {
  const admin = await requireAdmin({ evenWithGivenPassword: true });
  const current = String(form.get("current") ?? "");
  const parsed = adminPasswordSchema.safeParse(form.get("password"));
  if (!parsed.success) return invalid(parsed.error);
  if (parsed.data !== form.get("again")) return { ok: false, error: "The two new passwords are not the same." };
  if (parsed.data === current) return { ok: false, error: "Choose a password that is different from the one you use now." };
  // Asked again, so that a computer left signed in is not enough. Supabase limits the tries.
  const check = await createClient(supabaseUrl(), supabaseAnonKey(), { auth: { persistSession: false, autoRefreshToken: false } })
    .auth.signInWithPassword({ email: admin.email, password: current });
  if (check.error) {
    return { ok: false, error: check.error.code === "invalid_credentials" ? "The password you use now is wrong." : "Could not check your password. Try again in a few minutes." };
  }
  // With their own session, which stays open. Supabase signs them out on every other device.
  const changed = await admin.supabase.auth.updateUser({ password: parsed.data });
  if (changed.error) return passwordError(changed.error);
  await logEvent(admin.id, "account.password");
  const { error } = await createServiceClient().from("profiles").update({ must_change_password: false }).eq("id", admin.id);
  return error ? fail(error) : { ok: true };
}

const passwordError = (error: { code?: string; message: string }) =>
  fail(error, { weak_password: "This password is too easy to guess. Choose another.", same_password: "Choose a password that is different from the one used now.", reauthentication_needed: "Sign out, sign in again, and then change your password." });

// ------------------------------------------------------------ other admins

const NOT_YOURSELF = { ok: false as const, error: "You cannot do this to your own account. Ask another Super Admin." };
const ROLE_NAMES: Record<string, string> = { admin: "Admin", site_admin: "Admin", super_admin: "Super Admin" };
const LAST_SUPER = "There must be at least one Super Admin.";

/** What the logs say about whose workers an admin sees. */
async function companiesOf(db: ReturnType<typeof createServiceClient>, role: string, companies: "all" | string[]) {
  if (role === "super_admin" || companies === "all") return "All companies";
  const { data } = await db.from("companies").select("name").in("id", companies).order("name");
  return data?.map((c) => c.name).join(", ") ?? "";
}
const setCompanies = (db: ReturnType<typeof createServiceClient>, adminId: string, role: string, companies: "all" | string[]) => {
  const all = role === "super_admin" || companies === "all";
  return db.rpc("set_admin_companies", { p_admin: adminId, p_all: all, p_companies: all ? [] : (companies as string[]) });
};
const COMPANY_GONE = { "23503": "A company chosen here was deleted. Refresh the page." };

type AdminInput = { full_name: string; role: string; companies: "all" | string[]; payroll: boolean };

/** Creates an account. The new admin chooses their own password at the first sign-in. */
export async function addAdmin(input: AdminInput & { email: string; password: string }): Promise<ActionResult> {
  const me = await requireSuperAdmin();
  const parsed = adminSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { full_name, email, role, companies, payroll, password } = parsed.data;
  const db = createServiceClient();
  const made = await db.auth.admin.createUser({ email, password, email_confirm: true });
  if (made.error) {
    if (made.error.code === "email_exists") return { ok: false, error: "This email already has an account." };
    return passwordError(made.error);
  }
  const saved = await db.from("profiles").insert({ id: made.data.user.id, full_name, role, payroll, must_change_password: true });
  const error = saved.error ?? (await setCompanies(db, made.data.user.id, role, companies)).error;
  if (error) {
    await db.auth.admin.deleteUser(made.data.user.id);
    return fail(error, COMPANY_GONE);
  }
  await logEvent(me.id, "admin.added", full_name, [
    { field: "role", from: null, to: ROLE_NAMES[role] },
    { field: "companies", from: null, to: await companiesOf(db, role, companies) },
    { field: "payroll", from: null, to: role === "super_admin" || payroll },
  ]);
  revalidatePath("/admin/admins");
  return { ok: true };
}

export async function updateAdmin(adminId: string, input: AdminInput): Promise<ActionResult> {
  const me = await requireSuperAdmin();
  if (!id.safeParse(adminId).success) return UNKNOWN;
  if (adminId === me.id) return NOT_YOURSELF;
  const parsed = adminSchema.pick({ full_name: true, role: true, companies: true, payroll: true }).safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const db = createServiceClient();
  const { full_name, role, companies, payroll } = parsed.data;
  const [{ data: before }, held] = await Promise.all([
    db.from("profiles").select("full_name, role, all_companies, payroll").eq("id", adminId).maybeSingle(),
    db.from("admin_companies").select("company_id").eq("admin_id", adminId),
  ]);
  if (!before || held.error) return held.error ? fail(held.error) : UNKNOWN;
  const from = await companiesOf(db, before.role, before.all_companies ? "all" : held.data.map((c) => c.company_id));
  // First, so that someone who stops being a Super Admin never sees more than was chosen.
  const access = await setCompanies(db, adminId, role, companies);
  if (access.error) return fail(access.error, COMPANY_GONE);
  const { data, error } = await db.from("profiles").update({ full_name, role, payroll }).eq("id", adminId).select("id");
  if (error) return fail(error, { P0001: LAST_SUPER });
  const changes = [
    { field: "full_name", from: before.full_name, to: full_name },
    { field: "role", from: ROLE_NAMES[before.role], to: ROLE_NAMES[role] },
    { field: "companies", from, to: await companiesOf(db, role, companies) },
    { field: "payroll", from: before.role === "super_admin" || before.payroll, to: role === "super_admin" || payroll },
  ].filter((c) => c.from !== c.to);
  if (data.length > 0 && changes.length > 0) await logEvent(me.id, "admin.edited", full_name, changes);
  revalidatePath("/admin/admins");
  return data.length > 0 ? { ok: true } : UNKNOWN;
}

/** For an admin who forgot theirs. Signs them out everywhere. They choose their own at the next sign-in. */
export async function resetAdminPassword(adminId: string, password: string): Promise<ActionResult> {
  const me = await requireSuperAdmin();
  if (!id.safeParse(adminId).success) return UNKNOWN;
  if (adminId === me.id) return NOT_YOURSELF;
  const parsed = adminPasswordSchema.safeParse(password);
  if (!parsed.success) return invalid(parsed.error);
  const db = createServiceClient();
  // First, so that the given password never opens more than the page for choosing a new one.
  const { data, error } = await db.from("profiles").update({ must_change_password: true }).eq("id", adminId).select("full_name");
  if (error) return fail(error);
  if (data.length === 0) return UNKNOWN;
  const changed = await db.auth.admin.updateUserById(adminId, { password: parsed.data });
  if (changed.error) return passwordError(changed.error);
  await logEvent(me.id, "admin.password_reset", data[0].full_name ?? "Admin");
  revalidatePath("/admin/admins");
  return { ok: true };
}

/** Deletes the account at once. Everything they decided or signed keeps their name. */
export async function removeAdmin(adminId: string): Promise<ActionResult> {
  const me = await requireSuperAdmin();
  if (!id.safeParse(adminId).success) return UNKNOWN;
  if (adminId === me.id) return NOT_YOURSELF;
  const db = createServiceClient();
  const [profile, drawings, supers] = await Promise.all([
    db.from("profiles").select("full_name, role").eq("id", adminId).maybeSingle(),
    db.from("signatures").select("id, file").eq("admin_id", adminId),
    db.from("profiles").select("id").eq("role", "super_admin"),
  ]);
  const problem = profile.error ?? drawings.error ?? supers.error;
  if (problem) return fail(problem);
  // Checked, since the service client can delete any account, also one that is not an admin's.
  if (!profile.data) return UNKNOWN;
  if (profile.data.role === "super_admin" && supers.data?.length === 1) return { ok: false, error: LAST_SUPER };
  const { error } = await db.auth.admin.deleteUser(adminId);
  if (error) return fail(error);
  await logEvent(me.id, "admin.removed", profile.data.full_name ?? "Admin");
  await removeUnused(drawings.data ?? []);
  revalidatePath("/admin/admins");
  return { ok: true };
}

// --------------------------------------------------------------- companies

function companiesChanged(): ActionResult {
  updateTag(REFERENCE);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

/** `form` holds "name", and "logo" with a new picture or "remove". */
export async function saveCompany(companyId: string | null, form: FormData): Promise<ActionResult> {
  const { supabase } = await requireSuperAdmin();
  if (companyId !== null && !id.safeParse(companyId).success) return UNKNOWN;
  const parsed = companyNameSchema.safeParse(form.get("name"));
  if (!parsed.success) return invalid(parsed.error);
  const legal = z.string().trim().max(200, "The name for payslips is too long.").safeParse(form.get("legal_name") ?? "");
  if (!legal.success) return invalid(legal.error);
  const picture = form.get("logo");
  let logo: string | null | undefined; // left out while it stays the same
  if (picture === "remove") logo = null;
  else if (picture) {
    const bytes = await readPng(picture, { maxBytes: 1024 * 1024, maxSide: 1000 });
    if (!bytes) return { ok: false, error: "The logo could not be read. Choose another picture." };
    logo = `${randomUUID()}.png`;
    try {
      await uploadPng(logo, bytes, LOGO_BUCKET);
    } catch (e) {
      return fail(e as Error);
    }
  }
  const before = companyId ? (await supabase.from("companies").select("logo").eq("id", companyId).maybeSingle()).data : null;
  const values = { name: parsed.data, ...(logo !== undefined && { logo }) };
  const { data, error } = companyId
    ? await supabase.from("companies").update(values).eq("id", companyId).select("id")
    : await supabase.from("companies").insert(values).select("id");
  if (error || data.length === 0) {
    if (logo) await removePhotos([logo], LOGO_BUCKET);
    return error ? fail(error, { "23505": `${parsed.data} is already in the list.` }) : UNKNOWN;
  }
  if (logo !== undefined && before?.logo) await removePhotos([before.logo], LOGO_BUCKET);
  const named = await supabase.rpc("set_legal_name", { p_company: data[0].id, p_name: legal.data || null });
  const done = companiesChanged();
  return named.error ? fail(named.error) : done;
}

export async function setCompanyActive(companyId: string, isActive: boolean): Promise<ActionResult> {
  const { supabase } = await requireSuperAdmin();
  if (!id.safeParse(companyId).success) return UNKNOWN;
  const { error } = await supabase.from("companies").update({ is_active: isActive }).eq("id", companyId);
  return error ? fail(error) : companiesChanged();
}

export async function deleteCompany(companyId: string): Promise<ActionResult> {
  const { supabase } = await requireSuperAdmin();
  if (!id.safeParse(companyId).success) return UNKNOWN;
  const { data, error } = await supabase.from("companies").delete().eq("id", companyId).select("logo");
  const inUse = "Workers still have this company, or it has prices as a subcontractor, so it cannot be deleted. Switch it off instead.";
  if (error) return fail(error, { "23503": inUse, "23001": inUse });
  if (data[0]?.logo) await removePhotos([data[0].logo], LOGO_BUCKET);
  return companiesChanged();
}
