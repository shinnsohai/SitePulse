"use server";

import { randomUUID } from "node:crypto";
import { hash } from "bcryptjs";
import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { fail, id, invalid, UNKNOWN } from "@/lib/admin-action";
import { logEvent, logFailedSignIn } from "@/lib/admin-log";
import { getAdmin, requireAdmin } from "@/lib/admin-auth";
import { readPhotos, removePhoto, removePhotos, uploadPhotos } from "@/lib/attendance";
import { areNewFiles, type UploadLink, uploadLinks } from "@/lib/certificate-files";
import { isWorthKeeping } from "@/lib/certificates";
import { correctionTimes } from "@/lib/corrections";
import type { LeaveCheck } from "@/lib/leave-balance";
import { checkLeaveRequest } from "@/lib/leave-data";
import type { CertificateRow, LeavePhotoView, NoticeReader } from "@/lib/database.types";
import { sgDate } from "@/lib/dates";
import { fetchAll } from "@/lib/fetch-all";
import { MAX_NOTICE_PHOTOS, MAX_PHOTOS } from "@/lib/photo-limits";
import { signPhotos } from "@/lib/photos";
import { type ListTable, loadPackages, loadPpeTypes, REFERENCE } from "@/lib/reference-data";
import { CERTIFICATE_BUCKET, createServiceClient, FACE_BUCKET, NOTICE_BUCKET, PPE_BUCKET } from "@/lib/supabase/service";
import { createSessionClient } from "@/lib/supabase/server";
import {
  certificateExpirySchema,
  type CertificateInput,
  certificateSchema,
  type ImportRow,
  importRowSchema,
  listNameSchema,
  noticeSchema,
  packageSchema,
  packageTimesSchema,
  ppeIssueSchema, pinSchema, subPackageSchema, subPackageTimesSchema, workerSchema, type WorkerInput } from "@/lib/validation";
import { workerSites } from "@/lib/work-scope";
import { removeWorkerFiles } from "@/lib/worker-files";
import { EMPTY_WORKER } from "@/lib/worker-csv";

const NOT_LISTED = "Something chosen here is not in its list any more. Refresh the page.";
const FIN_TAKEN = "Another worker already has this FIN.";
const askSuper = (what: string) => `${what} is already used. Ask a Super Admin.`;
const ALREADY_DECIDED = { ok: false as const, error: "Someone has already decided this, or the worker took it back. Refresh the page." };

// ------------------------------------------------------------------ session

export async function loginAdmin(_: string | null, form: FormData): Promise<string | null> {
  const supabase = await createSessionClient();
  const email = String(form.get("email") ?? "");
  const { error } = await supabase.auth.signInWithPassword({ email, password: String(form.get("password") ?? "") });
  if (error) {
    if (error.code === "invalid_credentials") await logFailedSignIn(email);
    return error.code === "invalid_credentials"
      ? "Wrong email or password."
      : `Could not sign in: ${error.message}`;
  }
  const admin = await getAdmin();
  if (!admin) {
    await logFailedSignIn(email);
    await supabase.auth.signOut({ scope: "local" });
    return "This account does not have admin access.";
  }
  await logEvent(admin.id, "sign_in.done");
  redirect("/admin");
}

export async function logoutAdmin() {
  const supabase = await createSessionClient();
  await supabase.auth.signOut({ scope: "local" });
  redirect("/admin/login");
}

// ------------------------------------------------------------------ workers

type Admin = Awaited<ReturnType<typeof requireAdmin>>;
/** Why a FIN or Worker ID is refused. Someone the admin cannot see is never named or hinted at. */
async function takenMessage(admin: Admin, error: { message: string }, w: { worker_code?: string; fin?: string }) {
  const isFin = error.message.includes("workers_fin_key");
  const usual = isFin ? FIN_TAKEN : `Worker ID ${w.worker_code} already exists.`;
  if (admin.allCompanies) return usual;
  const { data } = await admin.supabase.from("workers").select("id").eq(isFin ? "fin" : "worker_code", (isFin ? w.fin : w.worker_code) ?? "").maybeSingle();
  return data ? usual : askSuper(isFin ? "This FIN" : `Worker ID ${w.worker_code}`);
}

export async function createWorker(input: WorkerInput): Promise<ActionResult> {
  const admin = await requireAdmin();
  const parsed = workerSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { pin, ...worker } = parsed.data;
  const { error } = await admin.supabase.from("workers").insert({ ...worker, pass_hash: await hash(pin, 10) });
  if (error) return fail(error, { ...(error.code === "23505" && { "23505": await takenMessage(admin, error, worker) }), "23503": NOT_LISTED });
  revalidatePath("/admin/workers");
  return { ok: true };
}

export async function updateWorker(
  workerId: string,
  input: WorkerInput,
): Promise<ActionResult> {
  const admin = await requireAdmin();
  if (!id.safeParse(workerId).success) return UNKNOWN;
  const parsed = workerSchema
    .extend({ pin: z.union([z.literal(""), pinSchema]) })
    .safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { pin, ...details } = parsed.data;
  const { data, error } = await admin.supabase
    .from("workers")
    .update({
      ...details,
      // A new PIN also clears a lock from too many wrong tries.
      ...(pin && { pass_hash: await hash(pin, 10), failed_attempts: 0, locked_until: null }),
    })
    .eq("id", workerId)
    .select("id");
  if (error) return fail(error, { ...(error.code === "23505" && { "23505": await takenMessage(admin, error, details) }), "23503": NOT_LISTED });
  if (data.length === 0) return UNKNOWN;
  revalidatePath("/admin/workers");
  return { ok: true };
}

/** Only the PIN, so a detail that is missing from the worker form cannot stop it. Also unlocks the worker. */
export async function resetPin(workerId: string, pin: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(workerId).success) return UNKNOWN;
  const parsed = pinSchema.safeParse(pin);
  if (!parsed.success) return invalid(parsed.error);
  const { data, error } = await supabase
    .from("workers")
    .update({ pass_hash: await hash(parsed.data, 10), failed_attempts: 0, locked_until: null })
    .eq("id", workerId)
    .select("id");
  if (error) return fail(error);
  if (data.length === 0) return UNKNOWN;
  revalidatePath("/admin/workers");
  return { ok: true };
}

export type WorkerRecords = { attendance: number; ppe: number; leave: number; certificates: number; approvedMonths: number };
/** What would be deleted along with a worker. */
export async function getWorkerRecords(workerId: string): Promise<WorkerRecords> {
  const { supabase } = await requireAdmin();
  const worker = id.parse(workerId);
  const count = (table: "attendance_logs" | "ppe_issues" | "leave_requests" | "certificates") =>
    supabase.from(table).select("id", { count: "exact", head: true }).eq("worker_id", worker);
  const found = await Promise.all([
    count("attendance_logs"),
    count("ppe_issues"),
    count("leave_requests"),
    count("certificates"),
    supabase.from("timecard_approvals").select("id", { count: "exact", head: true }).eq("worker_id", worker).is("reopened_at", null),
  ]);
  const numbers = found.map(({ count: n, error }) => {
    if (error || n === null) throw new Error(`Could not count the records: ${error?.message}`);
    return n;
  });
  return { attendance: numbers[0], ppe: numbers[1], leave: numbers[2], certificates: numbers[3], approvedMonths: numbers[4] };
}

/** Deletes a worker with all their records, photos and files. `code` is the Worker ID that the admin typed to confirm. */
export async function deleteWorker(workerId: string, code: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(workerId).success) return UNKNOWN;
  const { error } = await supabase.rpc("delete_worker", { p_worker: workerId, p_code: code.slice(0, 80) });
  if (error) return fail(error);
  await removeWorkerFiles(workerId);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

export async function setWorkerActive(workerId: string, isActive: boolean): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(workerId).success) return { ok: false, error: "Unknown worker." };
  const { error } = await supabase.from("workers").update({ is_active: isActive }).eq("id", workerId);
  if (error) return fail(error);
  revalidatePath("/admin/workers");
  return { ok: true };
}

/** Deletes a face photo that is no longer used. One that a record was checked against is evidence, so it stays. */
async function removeOldFace(photo: string) {
  const { supabase } = await requireAdmin();
  const used = await supabase
    .from("attendance_logs")
    .select("id", { count: "exact", head: true })
    .or(`clock_in_reference_url.eq.${photo},clock_out_reference_url.eq.${photo}`);
  if (!used.error && used.count === 0) await removePhoto(photo);
}

/** Accepts or rejects a new face that a worker sent. Accepting it replaces the old one. */
export async function decideFaceChange(changeId: string, accept: boolean, note = ""): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(changeId).success) return UNKNOWN;
  const reason = note.trim().slice(0, 300);
  if (!accept && !reason) return { ok: false, error: "Write why, so that the worker knows what to do." };
  const { data, error } = await supabase
    .from("face_changes")
    .update({ status: accept ? "Accepted" : "Rejected", decision_note: reason || null })
    .eq("id", changeId)
    .eq("status", "Waiting")
    .select("photo, old_photo");
  if (error) return fail(error);
  if (data.length === 0) return ALREADY_DECIDED;
  const { photo, old_photo } = data[0];
  if (!accept) await removePhoto(photo);
  else if (old_photo) await removeOldFace(old_photo);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

export async function resetFace(workerId: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(workerId).success) return { ok: false, error: "Unknown worker." };
  const { data: worker } = await supabase
    .from("workers")
    .select("face_reference_url")
    .eq("id", workerId)
    .maybeSingle();
  const { error } = await supabase
    .from("workers")
    .update({ face_descriptor: null, face_reference_url: null, enrolled_at: null })
    .eq("id", workerId);
  if (error) return fail(error);
  if (worker?.face_reference_url) await removeOldFace(worker.face_reference_url);
  revalidatePath("/admin/workers");
  return { ok: true };
}

/**
 * Adds the workers whose ID is new, and changes only the given details of the
 * others. PPE is added where the worker does not already hold it, never removed.
 * Takes up to 50 rows at a time; the browser sends larger files in batches, with
 * one `importId` that makes them one entry in the logs.
 */
export async function importWorkers(
  rows: ImportRow[],
  importId: string,
): Promise<ActionResult<{ added: number; updated: number; problems: string[] }>> {
  const admin = await requireAdmin();
  const parsed = z.array(importRowSchema).min(1).max(50).safeParse(rows);
  if (!parsed.success) return invalid(parsed.error);
  if (!id.safeParse(importId).success) return UNKNOWN;
  const supabase = await createSessionClient(`import:${importId}`);

  const [types, found] = await Promise.all([
    loadPpeTypes(),
    supabase.from("workers").select("id, worker_code, permits, permit_expiry").in("worker_code", parsed.data.map((r) => r.worker_code)),
  ]);
  if (found.error) return fail(found.error);
  const ids = new Map(found.data.map((w) => [w.worker_code, w.id]));
  const problems: string[] = [];

  // Rows about people this admin cannot see are left out, so that they do not stop the others.
  const refused = new Set<string>();
  if (!admin.allCompanies) {
    const db = createServiceClient();
    const fins = parsed.data.flatMap((r) => r.fin ?? []);
    const newCodes = parsed.data.map((r) => r.worker_code).filter((code) => !ids.has(code));
    const [byCode, byFin, visible] = await Promise.all([
      db.from("workers").select("worker_code").in("worker_code", newCodes),
      db.from("workers").select("fin").in("fin", fins),
      supabase.from("workers").select("fin").in("fin", fins),
    ]);
    const error = byCode.error ?? byFin.error ?? visible.error;
    if (error || !byCode.data || !byFin.data) return fail(error ?? { message: "No answer" });
    const usedCodes = new Set(byCode.data.map((w) => w.worker_code));
    const usedFins = new Set(byFin.data.map((w) => w.fin).filter((fin) => !visible.data?.some((w) => w.fin === fin)));
    for (const { worker_code, fin } of parsed.data) {
      const what = usedCodes.has(worker_code) ? "This Worker ID" : fin && usedFins.has(fin) ? "The FIN" : null;
      if (!what) continue;
      refused.add(worker_code);
      problems.push(`${worker_code}: ${askSuper(what)}`);
    }
  }

  // Everything is checked before anything is saved.
  const held: { code: string; ppe_item_id: string; ppe_sub_item_id: string | null; issued_on: string | null }[] = [];
  for (const row of parsed.data.filter((r) => !refused.has(r.worker_code))) {
    for (const { item, sub } of row.ppe ?? []) {
      const type = types.items.find((i) => i.name === item);
      const subItem = types.subItems.find((s) => s.ppe_item_id === type?.id && s.name === sub);
      if (!type || (sub !== null && !subItem)) return { ok: false, error: NOT_LISTED };
      held.push({
        code: row.worker_code,
        ppe_item_id: type.id,
        ppe_sub_item_id: subItem?.id ?? null,
        issued_on: row.ppe_issued_on ?? null,
      });
    }
  }
  const complete = z
    .array(workerSchema)
    .safeParse(rows.filter((_, i) => !ids.has(parsed.data[i].worker_code) && !refused.has(parsed.data[i].worker_code)).map((row) => ({ ...EMPTY_WORKER, ...row })));
  if (!complete.success) return invalid(complete.error);

  if (complete.data.length > 0) {
    const records = await Promise.all(
      complete.data.map(async ({ pin, ...worker }) => ({ ...worker, pass_hash: await hash(pin, 10) })),
    );
    const { data, error } = await supabase.from("workers").insert(records).select("id, worker_code");
    if (error) {
      return fail(error, {
        "23505": "A FIN or Worker ID in the file already belongs to another worker.",
        "23503": NOT_LISTED,
      });
    }
    for (const w of data) ids.set(w.worker_code, w.id);
  }

  const existing = parsed.data.filter((row) => !refused.has(row.worker_code) && found.data.some((w) => w.worker_code === row.worker_code));
  let updated = 0;
  for (let i = 0; i < existing.length; i += 10) {
    await Promise.all(
      existing.slice(i, i + 10).map(async (row) => {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars -- PPE goes into its own table below
        const { worker_code, pin, ppe, ppe_issued_on, ...details } = row;
        const now = found.data.find((w) => w.worker_code === worker_code);
        const values = {
          ...details,
          // Only the filled dates change, and a date also gives the worker that certificate.
          ...(details.permit_expiry && {
            permits: [...new Set([...(details.permits ?? now?.permits ?? []), ...Object.keys(details.permit_expiry)])],
            permit_expiry: { ...now?.permit_expiry, ...details.permit_expiry },
          }),
          ...(pin && { pass_hash: await hash(pin, 10), failed_attempts: 0, locked_until: null }),
        };
        if (Object.keys(values).length > 0) {
          const { error } = await supabase.from("workers").update(values).eq("worker_code", worker_code);
          if (error) {
            const reason = fail(error, { "23505": FIN_TAKEN, "23503": NOT_LISTED }).error;
            return void problems.push(`${worker_code}: ${reason}`);
          }
        }
        updated += 1;
      }),
    );
  }

  if (held.length > 0) {
    const workerIds = [...new Set(held.map((h) => ids.get(h.code) ?? ""))].filter(Boolean);
    const current = await supabase
      .from("ppe_issues")
      .select("worker_id, ppe_item_id, ppe_sub_item_id")
      .in("worker_id", workerIds)
      .is("returned_at", null);
    const key = (p: { ppe_item_id: string; ppe_sub_item_id: string | null }, worker = "") =>
      `${worker} ${p.ppe_item_id} ${p.ppe_sub_item_id}`;
    const has = new Set(current.data?.map((p) => key(p, p.worker_id)));
    const issues = held
      .map(({ code, ...item }) => ({ ...item, worker_id: ids.get(code) ?? "" }))
      .filter((item) => !has.has(key(item, item.worker_id)));
    const saved = current.error ?? (issues.length > 0 ? (await supabase.from("ppe_issues").insert(issues)).error : null);
    if (saved) {
      console.error("Import could not save PPE", saved);
      problems.push("The PPE of these workers was not saved. Import the file again to add it.");
    }
  }
  revalidatePath("/admin", "layout");
  return { ok: true, data: { added: complete.data.length, updated, problems } };
}

/** Everything the side panel shows about one worker. */
export async function getWorkerProfile(workerId: string) {
  const { supabase } = await requireAdmin();
  const worker_id = id.parse(workerId);
  const [worker, ppe, records, { packages, subPackages }, certificates, signature] = await Promise.all([
    supabase
      .from("workers")
      .select(
        "worker_code, full_name, trade, is_active, enrolled_at, face_reference_url, fin, permits, permit_expiry, named_employer, payout_company, wp_no, wp_expires_on, nationality, sites, date_of_birth, passport_no, packages, sub_packages",
      )
      .eq("id", worker_id)
      .maybeSingle(),
    supabase
      .from("ppe_report")
      .select("id, item_name, sub_item_name, issued_on, status, photos")
      .eq("worker_id", worker_id)
      .is("returned_at", null)
      .order("item_name"),
    supabase
      .from("attendance_report")
      .select("id, attendance_date, shift, package_name, clock_in_at, clock_out_at, status")
      .eq("worker_id", worker_id)
      .order("clock_in_at", { ascending: false })
      .limit(5),
    loadPackages(),
    supabase
      .from("certificates_report")
      .select("*")
      .eq("worker_id", worker_id)
      .is("ended_at", null)
      .neq("status", "Rejected")
      .order("certificate"),
    supabase.from("signatures").select("created_at").eq("worker_id", worker_id).order("created_at", { ascending: false }).limit(1),
  ]);
  const error = worker.error ?? ppe.error ?? records.error ?? certificates.error ?? signature.error;
  if (error || !worker.data) {
    if (error) console.error("getWorkerProfile failed", error);
    return null;
  }
  const { face_reference_url, ...details } = worker.data;
  const [faces, photos, files] = await Promise.all([
    signPhotos(supabase, FACE_BUCKET, [face_reference_url]),
    signPhotos(supabase, PPE_BUCKET, (ppe.data ?? []).map((p) => p.photos[0])),
    signPhotos(supabase, CERTIFICATE_BUCKET, (certificates.data ?? []).flatMap((c) => c.files)),
  ]);
  return {
    ...details,
    sites: workerSites(details, packages),
    /** Each package with its site and the worker's sub-packages inside it. */
    packages: details.packages.map((code) => {
      const p = packages.find((found) => found.code === code);
      const subs = subPackages.filter((s) => s.package_id === p?.id && details.sub_packages.includes(s.id));
      return [p?.site, p?.name ?? code, subs.map((s) => s.name).join(", ")].filter(Boolean).join(" > ");
    }),
    face: faces[face_reference_url ?? ""] ?? null,
    ppe: (ppe.data ?? []).map(({ photos: paths, ...p }) => ({ ...p, photo: photos[paths[0]] ?? null })),
    certificates: (certificates.data ?? []).map((c) => ({ ...c, links: files })),
    records: records.data ?? [],
    /** When they drew their e-sign. The drawing itself is not shown to admins here. */
    signed_up_at: signature.data?.[0]?.created_at ?? null,
  };
}
export type WorkerProfile = NonNullable<Awaited<ReturnType<typeof getWorkerProfile>>>;

// ------------------------------------------------------------- certificates

/** Links to send new files to, before saving the certificate. */
export async function startCertificateUpload(workerId: string, kinds: ("jpg" | "pdf")[]): Promise<ActionResult<UploadLink[]>> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(workerId).success) return UNKNOWN;
  // The links skip the rules of the database, so this is where someone else's worker is refused.
  const { data } = await supabase.from("workers").select("id").eq("id", workerId).maybeSingle();
  if (!data) return UNKNOWN;
  return uploadLinks(workerId, kinds);
}

const FILES_GONE = { ok: false as const, error: "A file did not arrive. Choose it again." };

/** Adds a certificate, which replaces the worker's current copy and keeps that as history. */
export async function addCertificate(workerId: string, input: CertificateInput): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(workerId).success) return UNKNOWN;
  const parsed = certificateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  if (!(await areNewFiles(workerId, parsed.data.files))) return FILES_GONE;
  const { error } = await supabase.from("certificates").insert({ worker_id: workerId, ...parsed.data });
  if (error) {
    await removePhotos(parsed.data.files, CERTIFICATE_BUCKET);
    return fail(error, { "23503": NOT_LISTED });
  }
  revalidatePath("/admin", "layout");
  return { ok: true };
}

/** Corrects the copy itself: its date and its files. */
export async function editCertificate(certificateId: string, input: CertificateInput): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(certificateId).success) return UNKNOWN;
  const parsed = certificateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { data: before } = await supabase.from("certificates").select("worker_id, files").eq("id", certificateId).maybeSingle();
  if (!before) return UNKNOWN;
  const { files, expires_on, no_expiry } = parsed.data;
  const added = files.filter((f) => !before.files.includes(f));
  if (!(await areNewFiles(before.worker_id, added))) return FILES_GONE;
  const { data, error } = await supabase.from("certificates").update({ files, expires_on, no_expiry }).eq("id", certificateId).select("id");
  if (error || data.length === 0) {
    await removePhotos(added, CERTIFICATE_BUCKET);
    return error ? fail(error) : UNKNOWN;
  }
  await removePhotos(before.files.filter((f) => !files.includes(f)), CERTIFICATE_BUCKET);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

/** Accepts one that a worker sent, with the date an admin has checked, or rejects it with a reason. */
export async function decideCertificate(
  certificateId: string,
  decision: { accept: true; expiry: CertificateInput["expiry"]; expires_on?: string } | { accept: false; note: string },
): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(certificateId).success) return UNKNOWN;
  let change;
  if (decision.accept) {
    const parsed = certificateExpirySchema.safeParse(decision);
    if (!parsed.success) return invalid(parsed.error);
    change = { status: "Accepted" as const, expires_on: parsed.data.expires_on, no_expiry: parsed.data.no_expiry };
  } else {
    const note = decision.note.trim().slice(0, 300);
    if (!note) return { ok: false, error: "Write why, so that the worker knows what to do." };
    change = { status: "Rejected" as const, decision_note: note };
  }
  const { data, error } = await supabase.from("certificates").update(change).eq("id", certificateId).eq("status", "Waiting").select("id");
  if (error) return fail(error);
  if (data.length === 0) return ALREADY_DECIDED;
  revalidatePath("/admin", "layout");
  return { ok: true };
}

/** The worker no longer holds it. It stays as history. */
export async function endCertificate(certificateId: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(certificateId).success) return UNKNOWN;
  const { data, error } = await supabase
    .from("certificates")
    .update({ ended_at: new Date().toISOString() })
    .eq("id", certificateId)
    .eq("status", "Accepted")
    .is("ended_at", null)
    .select("id");
  if (error) return fail(error);
  if (data.length === 0) return UNKNOWN;
  revalidatePath("/admin", "layout");
  return { ok: true };
}

/** Deletes one that is history, with its files. */
export async function deleteCertificate(certificateId: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(certificateId).success) return UNKNOWN;
  const { data, error } = await supabase.from("certificates").delete().eq("id", certificateId).not("ended_at", "is", null).select("files");
  if (error) return fail(error);
  if (data.length === 0) return UNKNOWN;
  await removePhotos(data[0].files, CERTIFICATE_BUCKET);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

/** One certificate with links to its files, and the older copies that it replaced, newest first. */
export async function getCertificate(certificateId: string) {
  const { supabase } = await requireAdmin();
  const { data: current } = await supabase.from("certificates_report").select("*").eq("id", id.parse(certificateId)).maybeSingle();
  if (!current) return null;
  const { data: older, error } = await supabase
    .from("certificates_report")
    .select("*")
    .eq("worker_id", current.worker_id)
    .eq("permit_id", current.permit_id)
    .not("ended_at", "is", null)
    .order("ended_at", { ascending: false });
  if (error) console.error("Could not load older certificates", error);
  const history = (older ?? []).filter((c) => c.id !== current.id && isWorthKeeping(c));
  const links = await signPhotos(supabase, CERTIFICATE_BUCKET, [current, ...history].flatMap((c) => c.files));
  return { current, history, links } satisfies { current: CertificateRow; history: CertificateRow[]; links: Record<string, string> };
}
export type CertificateWithHistory = NonNullable<Awaited<ReturnType<typeof getCertificate>>>;

// ----------------------------------------------------------------- packages

export async function savePackage(
  packageId: string | null,
  input: z.input<typeof packageSchema>,
  /** Only when they were changed. */
  times: z.input<typeof packageTimesSchema> | null,
): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (packageId !== null && !id.safeParse(packageId).success) return UNKNOWN;
  const parsed = packageSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const hours = packageTimesSchema.nullable().safeParse(times);
  if (!hours.success) return invalid(hours.error);
  const { data, error } = packageId
    ? await supabase.from("packages").update(parsed.data).eq("id", packageId).select("id")
    : await supabase.from("packages").insert(parsed.data).select("id");
  if (error) {
    return fail(error, { "23505": `Package code ${parsed.data.code} already exists.`, "23503": NOT_LISTED });
  }
  if (data.length === 0) return UNKNOWN;
  if (hours.data) {
    const { from, day_start, day_end, night_start, night_end } = hours.data;
    const set = await supabase.rpc("set_package_times", {
      p_package: data[0].id, p_from: from, p_day_start: day_start, p_day_end: day_end, p_night_start: night_start, p_night_end: night_end,
    });
    if (set.error) return fail(set.error);
  }
  updateTag(REFERENCE);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

export async function saveSubPackage(
  subPackageId: string | null,
  packageId: string,
  input: z.input<typeof subPackageSchema>,
  /** Only when they were changed. */
  times: z.input<typeof subPackageTimesSchema> | null,
): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (![packageId, subPackageId ?? packageId].every((v) => id.safeParse(v).success)) return UNKNOWN;
  const parsed = subPackageSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const hours = subPackageTimesSchema.nullable().safeParse(times);
  if (!hours.success) return invalid(hours.error);
  const { data, error } = subPackageId
    ? await supabase.from("sub_packages").update(parsed.data).eq("id", subPackageId).select("id")
    : await supabase.from("sub_packages").insert({ ...parsed.data, package_id: packageId }).select("id");
  if (error) return fail(error, { "23505": `Code ${parsed.data.code} already exists in this package.` });
  if (data.length === 0) return UNKNOWN;
  if (hours.data) {
    const { from, hours: own } = hours.data;
    const set = await supabase.rpc("set_sub_package_times", {
      p_sub_package: data[0].id, p_from: from,
      ...(own && { p_day_start: own.day_start, p_day_end: own.day_end, p_night_start: own.night_start, p_night_end: own.night_end }),
    });
    if (set.error) return fail(set.error);
  }
  updateTag(REFERENCE);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

// ------------------------------------------------- trades, sites and PPE lists

const listTable = z.enum(["trades", "sites", "permits", "ppe_items"]);

export async function saveListItem(table: ListTable, itemId: string | null, name: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (itemId !== null && !id.safeParse(itemId).success) return UNKNOWN;
  const parsed = listNameSchema.safeParse(name);
  if (!parsed.success) return invalid(parsed.error);
  const list = supabase.from(listTable.parse(table));
  const { error } = itemId
    ? await list.update({ name: parsed.data }).eq("id", itemId)
    : await list.insert({ name: parsed.data });
  if (error) return fail(error, { "23505": `${parsed.data} is already in the list.` });
  updateTag(REFERENCE);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

const tradeError = (error: { code?: string; message: string }) => (error.code === "P0001" ? { ok: false as const, error: error.message } : fail(error));

/** Gives workers another trade. Their past records keep the one they had. */
export async function moveWorkers(workerIds: string[], tradeId: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!z.array(id).min(1).max(20_000).safeParse(workerIds).success || !id.safeParse(tradeId).success) return UNKNOWN;
  const { error } = await supabase.rpc("move_workers", { p_workers: workerIds, p_trade: tradeId });
  if (error) return tradeError(error);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

/** Gives workers and past records the trade that stays, and deletes the other one. */
export async function mergeTrades(fromId: string, intoId: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (![fromId, intoId].every((v) => id.safeParse(v).success)) return UNKNOWN;
  const { error } = await supabase.rpc("merge_trades", { p_from: fromId, p_into: intoId });
  if (error) return tradeError(error);
  updateTag(REFERENCE);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

// ------------------------------------------- packages, sub-packages and lists

const itemTable = z.enum(["packages", "sub_packages", "ppe_sub_items", ...listTable.options]);

export async function setItemActive(
  table: z.infer<typeof itemTable>,
  rowId: string,
  isActive: boolean,
): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(rowId).success) return UNKNOWN;
  const { error } = await supabase
    .from(itemTable.parse(table))
    .update({ is_active: isActive })
    .eq("id", rowId);
  if (error) return fail(error);
  updateTag(REFERENCE);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

export async function deleteItem(
  table: z.infer<typeof itemTable>,
  rowId: string,
): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(rowId).success) return UNKNOWN;
  const { error } = await supabase.from(itemTable.parse(table)).delete().eq("id", rowId);
  const inUse = "This is in use, so it cannot be deleted. Switch it off instead.";
  if (error) return fail(error, { "23503": inUse, "23001": inUse });
  updateTag(REFERENCE);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

// ---------------------------------------------------------------------- PPE

export async function savePpeSubItem(subItemId: string | null, itemId: string, name: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (![itemId, subItemId ?? itemId].every((v) => id.safeParse(v).success)) return UNKNOWN;
  const parsed = listNameSchema.safeParse(name);
  if (!parsed.success) return invalid(parsed.error);
  const { error } = subItemId
    ? await supabase.from("ppe_sub_items").update({ name: parsed.data }).eq("id", subItemId)
    : await supabase.from("ppe_sub_items").insert({ name: parsed.data, ppe_item_id: itemId });
  if (error) return fail(error, { "23505": `${parsed.data} is already a sub-category here.` });
  updateTag(REFERENCE);
  revalidatePath("/admin/ppe");
  return { ok: true };
}

/** Issues PPE, or corrects a record. `replacesId` is the item handed back in exchange. */
export async function savePpeIssue(
  issueId: string | null,
  form: FormData,
  replacesId: string | null = null,
): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (![issueId, replacesId].every((v) => v === null || id.safeParse(v).success)) return UNKNOWN;
  const parsed = ppeIssueSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return invalid(parsed.error);
  const { worker_code, ...issue } = parsed.data;
  const worker = await supabase.from("workers").select("id").eq("worker_code", worker_code).maybeSingle();
  if (worker.error) return fail(worker.error);
  if (!worker.data) return { ok: false, error: `There is no worker with the ID ${worker_code}.` };
  const record = { ...issue, worker_id: worker.data.id };

  const old = issueId
    ? await supabase.from("ppe_issues").select("photos").eq("id", issueId).maybeSingle()
    : null;
  if (old && (old.error || !old.data)) return UNKNOWN;
  const before = old?.data?.photos ?? [];
  const kept = before.filter((path) => form.getAll("keep").includes(path));

  const added = await readPhotos(form);
  if (!added) return { ok: false, error: "A photo could not be read. Choose another one." };
  if (kept.length + added.length > MAX_PHOTOS) return { ok: false, error: `Add at most ${MAX_PHOTOS} photos.` };
  let uploaded: string[];
  try {
    uploaded = await uploadPhotos(added, () => `${record.worker_id}/${randomUUID()}.jpg`, PPE_BUCKET);
  } catch (e) {
    console.error("savePpeIssue upload failed", e);
    return { ok: false, error: "The photos could not be saved. Try again." };
  }
  const values = { ...record, photos: [...kept, ...uploaded] };
  const { error } = issueId
    ? await supabase.from("ppe_issues").update(values).eq("id", issueId)
    : await supabase.from("ppe_issues").insert(values);
  if (error) {
    await removePhotos(uploaded, PPE_BUCKET);
    return fail(error, { "23503": "This PPE type is not in the list any more. Refresh the page." });
  }
  await removePhotos(before.filter((path) => !kept.includes(path)), PPE_BUCKET);
  revalidatePath("/admin", "layout");
  if (replacesId) {
    const returned = await setPpeStatus(replacesId, "Returned");
    if (!returned.ok) return { ok: false, error: "The new item was issued, but the old one is still open. Mark it returned." };
  }
  return { ok: true };
}

/** "In use" closes a damage report without replacing the item. */
export async function setPpeStatus(issueId: string, status: "In use" | "Returned"): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(issueId).success) return UNKNOWN;
  const { error } = await supabase
    .from("ppe_issues")
    .update({
      status: z.enum(["In use", "Returned"]).parse(status),
      returned_at: status === "Returned" ? new Date().toISOString() : null,
    })
    .eq("id", issueId);
  if (error) return fail(error);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

/** For a record made by mistake. An item that was handed back is marked returned instead. */
export async function deletePpeIssue(issueId: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(issueId).success) return UNKNOWN;
  const { data } = await supabase.from("ppe_issues").select("photos, damage_photos").eq("id", issueId).maybeSingle();
  const { error } = await supabase.from("ppe_issues").delete().eq("id", issueId);
  if (error) return fail(error);
  if (data) await removePhotos([...data.photos, ...data.damage_photos], PPE_BUCKET);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

/** Links by path, made only when an admin opens the record. */
export async function getPpePhotos(issueId: string): Promise<Record<string, string>> {
  const { supabase } = await requireAdmin();
  const { data } = await supabase.from("ppe_issues").select("photos, damage_photos").eq("id", id.parse(issueId)).maybeSingle();
  return data ? signPhotos(supabase, PPE_BUCKET, [...data.photos, ...data.damage_photos]) : {};
}

// ------------------------------------------------------------------ location alerts

/** One alert, or every alert up to the newest one the admin was shown. */
export async function markLocationSeen(which: { logId: string; side: "in" | "out" } | { upTo: string }): Promise<ActionResult> {
  await requireAdmin();
  const supabase = await createSessionClient(randomUUID());
  const seen = new Date().toISOString();
  const logs = () => supabase.from("attendance_logs");
  const markIn = () =>
    logs().update({ clock_in_location_seen_at: seen }).eq("clock_in_within_fence", false).is("clock_in_location_seen_at", null);
  const markOut = () =>
    logs().update({ clock_out_location_seen_at: seen }).eq("clock_out_within_fence", false).is("clock_out_location_seen_at", null);

  let results;
  if ("upTo" in which) {
    if (typeof which.upTo !== "string" || Number.isNaN(Date.parse(which.upTo))) return UNKNOWN;
    results = await Promise.all([markIn().lte("clock_in_at", which.upTo), markOut().lte("clock_out_at", which.upTo)]);
  } else {
    if (!id.safeParse(which.logId).success) return UNKNOWN;
    results = [await (which.side === "out" ? markOut() : markIn()).eq("id", which.logId)];
  }
  const error = results.find((r) => r.error)?.error;
  if (error) return fail(error);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

// --------------------------------------------------------------------- phone alerts

/** One phone alert, or every one up to the newest that the admin was shown. */
export async function markDeviceSeen(which: { alertId: string } | { upTo: string }): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const update = supabase.from("device_alerts").update({ seen_at: new Date().toISOString() }).or("seen_at.is.null,other_seen_at.is.null");
  if ("upTo" in which ? typeof which.upTo !== "string" || Number.isNaN(Date.parse(which.upTo)) : !id.safeParse(which.alertId).success) {
    return UNKNOWN;
  }
  const { error } = await ("upTo" in which ? update.lte("at", which.upTo) : update.eq("id", which.alertId));
  if (error) return fail(error);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

// ----------------------------------------------------------------- wrong details

export async function resolveDetailReport(reportId: string, reply: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const answer = z.string().trim().max(300, "The answer is too long.").safeParse(reply);
  if (!id.safeParse(reportId).success) return UNKNOWN;
  if (!answer.success) return invalid(answer.error);
  const { error } = await supabase.rpc("resolve_detail_report", { p_id: reportId, p_reply: answer.data });
  if (error?.code === "P0001") return { ok: false, error: error.message };
  if (error) return fail(error);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

/** A clocking made without internet that did not fit the worker's records. */
export async function closeHeldClocking(heldId: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(heldId).success) return UNKNOWN;
  const { error } = await supabase.rpc("close_held_clocking", { p_id: heldId });
  if (error?.code === "P0001") return { ok: false, error: error.message };
  if (error) return fail(error);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

// --------------------------------------------------------------------- notices

/**
 * Posts a notice, or changes one. `copyOf` is the past notice that a new one repeats,
 * so that its photos can be kept.
 */
export async function saveNotice(noticeId: string | null, form: FormData, copyOf: string | null = null): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (![noticeId, copyOf].every((v) => v === null || id.safeParse(v).success)) return UNKNOWN;
  const parsed = noticeSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return invalid(parsed.error);

  const from = noticeId ?? copyOf;
  const old = from ? await supabase.from("notices").select("photos, ends_on").eq("id", from).maybeSingle() : null;
  if (old && (old.error || !old.data)) return UNKNOWN;
  const sameLastDay = noticeId !== null && old?.data?.ends_on === parsed.data.ends_on;
  if (parsed.data.ends_on && parsed.data.ends_on < sgDate(new Date()) && !sameLastDay) return { ok: false, error: "The last day has passed." };

  const before = old?.data?.photos ?? [];
  const kept = before.filter((path) => form.getAll("keep").includes(path));
  const added = await readPhotos(form);
  if (!added) return { ok: false, error: "A photo could not be read. Choose another one." };
  if (kept.length + added.length > MAX_NOTICE_PHOTOS) return { ok: false, error: `Add at most ${MAX_NOTICE_PHOTOS} photos.` };
  let uploaded: string[];
  try {
    uploaded = await uploadPhotos(added, () => `${randomUUID()}.jpg`, NOTICE_BUCKET);
  } catch (e) {
    console.error("saveNotice upload failed", e);
    return { ok: false, error: "The photos could not be saved. Try again." };
  }
  const values = { ...parsed.data, photos: [...kept, ...uploaded] };
  const { data, error } = noticeId
    ? await supabase.from("notices").update(values).eq("id", noticeId).select("id")
    : await supabase.from("notices").insert(values).select("id");
  if (error || data.length === 0) {
    await removePhotos(uploaded, NOTICE_BUCKET);
    return error ? fail(error, { "23503": NOT_LISTED }) : UNKNOWN;
  }
  if (noticeId) await removeNoticePhotos(before.filter((path) => !kept.includes(path)));
  revalidatePath("/admin/notices");
  return { ok: true };
}

/** A notice that was posted again shares its photos with the first one, so only unused ones go. */
async function removeNoticePhotos(paths: string[]) {
  if (paths.length === 0) return;
  // Also in notices of other companies, which this admin does not see.
  const { data, error } = await createServiceClient().from("notices").select("photos").overlaps("photos", paths);
  if (error) return console.error("Could not check which notice photos are in use", error);
  const used = new Set(data.flatMap((n) => n.photos));
  await removePhotos(paths.filter((path) => !used.has(path)), NOTICE_BUCKET);
}

export async function deleteNotice(noticeId: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(noticeId).success) return UNKNOWN;
  const { data, error } = await supabase.from("notices").delete().eq("id", noticeId).select("photos");
  if (error) return fail(error);
  await removeNoticePhotos(data.flatMap((n) => n.photos));
  revalidatePath("/admin/notices");
  return { ok: true };
}

export async function endNotice(noticeId: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(noticeId).success) return UNKNOWN;
  const { error } = await supabase.from("notices").update({ ended_at: new Date().toISOString() }).eq("id", noticeId).is("ended_at", null);
  if (error) return fail(error);
  revalidatePath("/admin/notices");
  return { ok: true };
}

/** Everyone the notice is for, with when they read it. */
export async function getNoticeReaders(noticeId: string): Promise<NoticeReader[]> {
  const { supabase } = await requireAdmin();
  const notice_id = id.parse(noticeId);
  return fetchAll(async (after, limit) => {
    const query = supabase.from("notice_audience").select("*").eq("notice_id", notice_id);
    const { data, error } = await (after ? query.gt("worker_id", after) : query).order("worker_id").limit(limit);
    return { data: data?.map((r) => ({ ...r, id: r.worker_id })) ?? null, error };
  });
}

// ----------------------------------------------------------------------- leave

/** Decides a request, or cancels leave that was approved (approve: false). */
export async function decideLeave(input: { id: string; approve: boolean; note: string; unpaid?: number }): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = z.object({ id, approve: z.boolean(), note: z.string().trim().max(300, "The note is too long."), unpaid: z.number("Write how many days are unpaid.").int("Write whole days.").min(0).default(0) }).safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { error } = await supabase.rpc("decide_leave", { p_id: parsed.data.id, p_approve: parsed.data.approve, p_note: parsed.data.note, p_unpaid_days: parsed.data.unpaid });
  if (error?.code === "P0001") return { ok: false, error: error.message };
  if (error) return fail(error);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

/** What approving a request would do to the worker's balance. Null while nobody entered when they started work. */
export async function getLeaveCheck(leaveId: string): Promise<LeaveCheck | null> {
  const { supabase } = await requireAdmin();
  return checkLeaveRequest(supabase, id.parse(leaveId));
}

/** Everyone who opened the photo, latest first. */
export async function getLeavePhotoViews(leaveId: string): Promise<LeavePhotoView[]> {
  const { supabase } = await requireAdmin();
  const { data, error } = await supabase
    .from("leave_photo_views")
    .select("*")
    .eq("leave_id", id.parse(leaveId))
    .order("viewed_at", { ascending: false })
    .limit(100);
  if (error) throw new Error(`Could not load who opened the photo: ${error.message}`);
  return data;
}

// --------------------------------------------------------------------- corrections

/** Approves the given times, which may differ from what the worker asked for, or rejects with a note. */
export async function decideCorrection(input: {
  id: string;
  approve: boolean;
  from: string;
  to: string;
  note: string;
}): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = z
    .object({ id, approve: z.boolean(), from: z.string(), to: z.string(), note: z.string().trim().max(300, "The note is too long.") })
    .safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { data: request, error: loadError } = await supabase
    .from("attendance_corrections")
    .select("attendance_date, shift, asked_in_at, asked_out_at")
    .eq("id", parsed.data.id)
    .maybeSingle();
  if (loadError) return fail(loadError);
  if (!request) return { ok: false, error: "The worker cancelled this request. Refresh the page." };

  const { approve, from, to, note } = parsed.data;
  const times = correctionTimes({
    date: request.attendance_date, shift: request.shift, from, to,
    originalIn: request.asked_in_at, originalOut: request.asked_out_at,
  });
  if (approve && !times) return { ok: false, error: "Enter the start and the finish." };
  const { error } = await supabase.rpc("decide_correction", {
    p_id: parsed.data.id,
    p_approve: approve,
    p_note: note,
    ...(approve && times && { p_in: times.inAt, p_out: times.outAt }),
  });
  // The database words these for people.
  if (error?.code === "P0001") return { ok: false, error: error.message };
  if (error) return fail(error);
  revalidatePath("/admin", "layout");
  return { ok: true };
}
