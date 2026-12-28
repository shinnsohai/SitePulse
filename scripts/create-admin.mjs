// Creates (or promotes) an admin. The password is typed at the prompt so it
// never lands in shell history:
//   npm run create-admin -- you@company.com "Your Name" [admin|super_admin]
import { createClient } from "@supabase/supabase-js";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

const [email, fullName = null, role = "admin"] = process.argv.slice(2);
const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
if (!url || !key) throw new Error("Fill in .env.local first.");
if (!email || !["admin", "super_admin"].includes(role)) {
  console.error('Usage: npm run create-admin -- you@company.com "Your Name" [admin|super_admin]');
  process.exit(1);
}

process.stdout.write("Password (at least 8 characters, hidden; leave empty if the account already exists): ");
const hidden = new Writable({ write: (_chunk, _encoding, done) => done() });
const prompt = createInterface({ input: process.stdin, output: hidden, terminal: process.stdin.isTTY });
const password = await prompt.question("");
prompt.close();
console.log();

const supabase = createClient(url, key, { auth: { persistSession: false } });

async function findUser() {
  for (let page = 1; ; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const user = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (user || data.users.length < 1000) return user;
  }
}

let user = await findUser();
const isNew = !user;
if (isNew) {
  if (password.length < 8) throw new Error("The password needs at least 8 characters.");
  const { data, error } = await supabase.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  user = data.user;
}
// An account that exists keeps the companies that were chosen for it.
const { error } = await supabase.from("profiles").upsert({ id: user.id, full_name: fullName, role, ...(isNew && { all_companies: true }) });
if (error) throw error;
console.log(`${email} can now sign in at /admin as ${role}.`);
