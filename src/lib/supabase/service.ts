import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { supabaseServiceKey, supabaseUrl } from "@/lib/env";

/** Bypasses row level security. Call only after checking who the caller is. */
export function createServiceClient() {
  return createClient<Database>(supabaseUrl(), supabaseServiceKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export const FACE_BUCKET = "face-captures";
export const PPE_BUCKET = "ppe-photos";
