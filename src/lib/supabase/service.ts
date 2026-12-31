import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { supabaseServiceKey, supabaseUrl } from "@/lib/env";
import { patientFetch } from "@/lib/supabase/patient-fetch";

/** Bypasses row level security. Call only after checking who the caller is. */
export function createServiceClient() {
  return createClient<Database>(supabaseUrl(), supabaseServiceKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: patientFetch },
  });
}

export const FACE_BUCKET = "face-captures";
export const PPE_BUCKET = "ppe-photos";
export const CERTIFICATE_BUCKET = "certificates";
export const NOTICE_BUCKET = "notice-photos";
export const LOGO_BUCKET = "company-logos";
/** Drawn e-signs. Like medical certificates, no one can read this bucket directly. */
export const SIGNATURE_BUCKET = "signatures";
/** Medical certificates. No one can read this bucket directly, not even an admin: see leave-photos.ts. */
export const LEAVE_BUCKET = "leave-photos";
