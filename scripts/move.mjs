// Moves Site Pulse to a new Supabase project.
//   npm run move -- build    runs every migration on the empty new project
//   npm run move -- copy     fills the new project with everything from the old one, then compares
//   npm run move -- check    compares both projects, and changes nothing
// Keys come from move/settings.env and the certificate from move/*.crt, which Git ignores.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { parseEnv } from "node:util";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";
import { buildDatabase, compareDatabases, copyDatabase, filesOf } from "./move/database.mjs";
import { compareFiles, copyFiles, planFiles } from "./move/files.mjs";
import { readSettings } from "./move/settings.mjs";

const folder = path.join(import.meta.dirname, "../move");

async function connect({ database }, ca, readOnly) {
  const db = new pg.Client({
    ...database, ssl: { ca, servername: database.host }, connectionTimeoutMillis: 20_000, keepAlive: true,
    application_name: "site-pulse-move",
  });
  // A lost connection also rejects the query that was running.
  db.on("error", () => {});
  await db.connect();
  if (readOnly) await db.query("set default_transaction_read_only = on");
  return db;
}

async function main() {
  const [action, ...options] = process.argv.slice(2);
  const unknown = options.filter((o) => o !== "--replace-tests");
  if (!["build", "copy", "check"].includes(action) || unknown.length > 0) throw new Error("Use: npm run move -- build, copy or check");

  const file = path.join(folder, "settings.env");
  if (!existsSync(file)) throw new Error("move/settings.env is missing. Copy scripts/move/settings.example to it and fill it in.");
  const settings = readSettings(parseEnv(readFileSync(file, "utf8")));
  const certificate = readdirSync(folder).find((f) => f.endsWith(".crt"));
  if (!certificate) throw new Error("The certificate is missing. In Supabase open Database > Settings > SSL Configuration, download it, and put it in the move folder.");
  const ca = readFileSync(path.join(folder, certificate), "utf8");

  const started = Date.now();
  const storage = (project) => createClient(project.url, project.key, { auth: { persistSession: false, autoRefreshToken: false } }).storage;
  const open = [];
  try {
    const oldDb = await connect(settings.old, ca, true);
    open.push(oldDb);
    const newDb = await connect(settings.new, ca, action === "check");
    open.push(newDb);

    if (action === "build") {
      const migrations = path.join(import.meta.dirname, "../supabase/migrations");
      const names = readdirSync(migrations).filter((f) => f.endsWith(".sql")).sort();
      await buildDatabase(newDb, names.map((name) => ({ name, sql: readFileSync(path.join(migrations, name), "utf8") })), { say: console.log });
      console.log("The new project is ready for the copy.");
    } else if (action === "copy") {
      console.log("Everything in the NEW project (Singapore) is deleted and filled again. The old project (Ireland) is only read.");
      const ask = createInterface({ input: process.stdin, output: process.stdout });
      const answer = await ask.question("Type COPY to go on: ");
      ask.close();
      if (answer.trim() !== "COPY") throw new Error("Stopped. Nothing was changed.");

      const tables = await copyDatabase(oldDb, newDb, { replaceNewer: options.includes("--replace-tests"), say: console.log });
      console.log(`Database copied and equal: ${Object.values(tables).reduce((sum, t) => sum + t.rows, 0)} rows.`);

      const files = await filesOf(oldDb);
      const plan = planFiles(files, await filesOf(newDb));
      console.log(`Files: ${plan.copy.length} to copy, ${files.size - plan.copy.length} already there.`);
      const failed = await copyFiles(storage(settings.old), storage(settings.new), plan, { say: console.log });
      if (failed > 0) throw new Error(`${failed} files could not be copied. Run the copy again: it only takes the files that are missing.`);
      // Against the same list as the copy, so clock-ins since then do not count as mistakes.
      const wrong = compareFiles(files, await filesOf(newDb));
      if (wrong.length > 0) throw new Error(`The files do not match:\n${wrong.join("\n")}`);
      console.log(`Files copied and equal: ${files.size}.`);
    } else {
      const { problems, tables } = await compareDatabases(oldDb, newDb);
      const files = await filesOf(oldDb);
      problems.push(...compareFiles(files, await filesOf(newDb)));
      for (const [table, { rows }] of Object.entries(tables)) console.log(`${table}: ${rows} rows`);
      console.log(`Files: ${files.size}`);
      if (problems.length > 0) {
        throw new Error(`NOT the same. Do not switch yet:\n${problems.join("\n")}\nWhile the old app is open, new clock-ins are a normal reason, and so is app_settings: it keeps when the reminders last ran.`);
      }
      console.log("Everything is the same in both projects.");
    }
    console.log(`Took ${Math.round((Date.now() - started) / 1000)} seconds.`);
  } finally {
    await Promise.allSettled(open.map((db) => db.end()));
  }
}

main().catch((error) => {
  // Only the message: the whole error of the database can hold a row.
  console.error(error.message);
  process.exitCode = 1;
});
