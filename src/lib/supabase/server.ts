import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import type { Database } from "@/lib/database.types";
import { supabaseAnonKey, supabaseUrl } from "@/lib/env";
import { patientFetch } from "@/lib/supabase/patient-fetch";

/**
 * Acts as the signed-in admin, with row level security in force. Requests with the same
 * `logGroup` become one entry in the logs: see migration 021.
 */
export async function createSessionClient(logGroup?: string) {
  const store = await cookies();
  return createServerClient<Database>(supabaseUrl(), supabaseAnonKey(), {
    global: { fetch: patientFetch, ...(logGroup && { headers: { "x-log-group": logGroup } }) },
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) store.set(name, value, options);
        } catch {
          // Server Components cannot write cookies; src/proxy.ts refreshes them.
        }
      },
    },
  });
}
