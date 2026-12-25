// NEXT_PUBLIC_ values must be referenced literally so Next can inline them.
function required(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`Missing ${name}. See "Deploy to Vercel" or "Add your keys" in README.md.`);
  }
  return value;
}

export const supabaseUrl = () =>
  required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL);
export const supabaseAnonKey = () =>
  required("NEXT_PUBLIC_SUPABASE_ANON_KEY", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
export const supabaseServiceKey = () =>
  required("SUPABASE_SERVICE_ROLE_KEY", process.env.SUPABASE_SERVICE_ROLE_KEY);

/** What is wrong with the settings, for whoever deploys the app, or null. Never includes a value. */
export function settingsProblem(settings = {
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
}): string | null {
  const missing = Object.entries(settings).filter(([, value]) => !value?.trim()).map(([name]) => name);
  if (missing.length > 0) return `Missing: ${missing.join(", ")}.`;
  if (!/^https?:\/\/[^\s/]+\/?$/.test(settings.NEXT_PUBLIC_SUPABASE_URL!.trim())) {
    return "NEXT_PUBLIC_SUPABASE_URL is not valid. It should look like https://your-project-ref.supabase.co";
  }
  return null;
}
