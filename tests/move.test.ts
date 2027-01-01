import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { buildDatabase, compareDatabases, copyDatabase, filesOf } from "../scripts/move/database.mjs";
import { compareFiles, copyFiles, planFiles } from "../scripts/move/files.mjs";
import { readSettings } from "../scripts/move/settings.mjs";

const ADMIN = "00000000-0000-4000-8000-000000000001";
const read = (file: string) => readFile(path.join(import.meta.dirname, file), "utf8");
let oldDb: PGlite;
let newDb: PGlite;

/** A project after all scripts. */
async function project() {
  const db = new PGlite();
  await db.exec(await read("supabase-stub.sql"));
  // What a real project has besides, and the copy touches.
  await db.exec(`alter table auth.users add encrypted_password text, add confirmed_at timestamptz generated always as (null) stored;
    create table auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users on delete cascade, identity_data jsonb);
    alter table storage.objects add metadata jsonb;
    create schema cron; create table cron.job (jobid bigint primary key, jobname text, active boolean default true);
    create function cron.alter_job(job_id bigint, active boolean) returns void language sql as 'update cron.job set active = $2 where jobid = $1';
    insert into cron.job values (1, 'site-pulse-reminders'), (2, 'site-pulse-job-history'), (3, 'other')`);
  const names = (await readdir(path.join(import.meta.dirname, "../supabase/migrations"))).sort();
  await buildDatabase(db, await Promise.all(names.map(async (name) => ({ name, sql: await read(`../supabase/migrations/${name}`) }))));
  return db;
}
const count = async (db: PGlite, table: string) => (await db.query<{ n: number }>(`select count(*)::int as n from ${table}`)).rows[0].n;
const clockIn = (db: PGlite) => db.exec(`insert into attendance_logs (worker_id, attendance_date, shift, package_id, sub_package_id, clock_in_at, status)
  select w.id, '2026-12-30', 'Day', s.package_id, s.id, '2026-12-30 08:00:00.123456+08', 'Clocked In' from workers w, sub_packages s
  where not exists (select 1 from attendance_logs l where l.worker_id = w.id) limit 1`);

beforeAll(async () => {
  [oldDb, newDb] = await Promise.all([project(), project()]);
  await newDb.exec("create function rls_auto_enable() returns event_trigger language plpgsql as 'begin end'");
  await oldDb.exec(await read("../supabase/seed.sql"));
  await oldDb.exec(`insert into auth.users (id, email, encrypted_password) values ('${ADMIN}', 'a@example.test', '$2a$10$made-up');
    insert into auth.identities (user_id, identity_data) values ('${ADMIN}', '{"sub": "x"}');
    insert into profiles (id, role, full_name) values ('${ADMIN}', 'super_admin', 'Sue "Quote" \\ বাংলা');
    insert into admin_logs (admin_id, admin_name, action) select '${ADMIN}', 'Sue', 'worker.added' from generate_series(1, 450)`);
  await clockIn(oldDb);
}, 90_000);

it("runs the scripts only on an empty project, all or nothing", async () => {
  await expect(buildDatabase(oldDb, [{ name: "x", sql: "drop table workers" }])).rejects.toThrow(/already has/);
  const empty = new PGlite();
  await expect(buildDatabase(empty, [{ name: "1.sql", sql: "create table a ()" }, { name: "2.sql", sql: "oops" }])).rejects.toThrow(/2.sql failed/);
  expect((await empty.query("select 1 from pg_class where relname = 'a'")).rows).toEqual([]);
});

describe("copying the database", () => {
  it("makes both the same, and leaves the old one as it was", async () => {
    const counts = async () => [await count(oldDb, "admin_logs"), await count(oldDb, "workers")];
    const before = await counts();
    await copyDatabase(oldDb, newDb);
    expect(await compareDatabases(oldDb, newDb)).toMatchObject({ problems: [] });
    expect(await counts()).toEqual(before);
    expect(await count(newDb, "admin_logs")).toBe(before[0]);
    expect((await newDb.query("select encrypted_password from auth.users")).rows).toEqual([{ encrypted_password: "$2a$10$made-up" }]);
    expect((await newDb.query("select full_name from profiles")).rows).toEqual([{ full_name: 'Sue "Quote" \\ বাংলা' }]);
  });

  it("can run again, and goes on counting where the old one stopped", async () => {
    await copyDatabase(oldDb, newDb);
    const next = (db: PGlite) => db.query("select nextval(pg_get_serial_sequence('public.admin_logs', 'id'))::text as n").then((r) => r.rows);
    expect(await next(newDb)).toEqual(await next(oldDb));
  });

  it("keeps the rules working afterwards", async () => {
    await expect(newDb.exec("insert into ppe_issues (worker_id, ppe_item_id) values (gen_random_uuid(), gen_random_uuid())")).rejects.toThrow(/foreign key/);
    await expect(newDb.exec(`delete from profiles where id = '${ADMIN}'`)).rejects.toThrow(/Super Admin/i);
  });

  it("finds a changed value, a missing row and a changed rule", async () => {
    await newDb.exec("update workers set full_name = 'Someone Else' where worker_code = 'W001'; delete from attendance_logs; drop policy \"admins read\" on public.package_times");
    const { problems } = await compareDatabases(oldDb, newDb);
    expect(problems).toContain("public.workers: the same number of rows, but not the same contents");
    expect(problems).toContain("public.attendance_logs: 1 rows in the old project, 0 in the new");
    expect(problems).toContain("Only in the old project: policy public.package_times.admins read");
    expect(problems.join()).not.toContain("Someone Else");
    await expect(copyDatabase(oldDb, newDb)).rejects.toThrow(/not built the same/);
    await newDb.exec("create policy \"admins read\" on public.package_times for select to authenticated using ((select public.is_admin()))");
    await copyDatabase(oldDb, newDb);
    expect((await compareDatabases(oldDb, newDb)).problems).toEqual([]);
  });

  it("never deletes clock-ins that only the new project has, unless told they are tests", async () => {
    await clockIn(newDb);
    await expect(copyDatabase(oldDb, newDb)).rejects.toThrow(/1 attendance records/);
    expect(await count(newDb, "attendance_logs")).toBe(2);
    await copyDatabase(oldDb, newDb, { replaceNewer: true });
    expect(await count(newDb, "attendance_logs")).toBe(1);
  });
});

it("closes the old project for every change, can still be copied, and opens again", async () => {
  const jobs = async () => (await oldDb.query<{ active: boolean }>("select active from cron.job order by jobid")).rows.map((j) => j.active);
  await oldDb.exec(await read("../supabase/move/close-old.sql"));
  await oldDb.exec(await read("../supabase/move/close-old.sql"));
  expect(await jobs()).toEqual([false, false, true]);
  await expect(oldDb.exec("set role service_role; update workers set full_name = 'x'")).rejects.toThrow(/is moving/);
  await oldDb.exec("reset role");
  await expect(clockIn(oldDb)).rejects.toThrow(/is moving/);
  await copyDatabase(oldDb, newDb);
  expect((await compareDatabases(oldDb, newDb)).problems).toEqual([]);
  await clockIn(newDb);

  await oldDb.exec(await read("../supabase/move/reopen-old.sql"));
  expect(await jobs()).toEqual([true, true, true]);
  await clockIn(oldDb);
  expect(await count(oldDb, "attendance_logs")).toBe(2);
});

describe("files", () => {
  const file = (path: string, size: number, sum = "a") => ({ store: "faces", path, size: String(size), type: "image/jpeg", sum, cache: "max-age=3600" });
  const listed = (...files: ReturnType<typeof file>[]) => new Map(files.map((f) => [`${f.store}/${f.path}`, f]));

  it("are listed with their size and checksum", async () => {
    await oldDb.exec(`insert into storage.objects (bucket_id, name, metadata) values ('face-captures', 'a/b.jpg', '{"size": 12, "mimetype": "image/jpeg", "eTag": "\\"x\\""}')`);
    expect((await filesOf(oldDb)).get("face-captures/a/b.jpg")).toMatchObject({ size: "12", type: "image/jpeg", sum: '"x"' });
  });

  it("copies only what is missing or different, and removes leftovers of a test", async () => {
    const plan = planFiles(listed(file("same", 1), file("changed", 2), file("missing", 3)), listed(file("same", 1), file("changed", 2, "b"), file("test", 9)));
    expect(plan.copy.map((f) => f.path)).toEqual(["changed", "missing"]);
    expect(plan.remove.map((f) => f.path)).toEqual(["test"]);
    expect(compareFiles(listed(file("a", 1)), listed(file("a", 2)))).toEqual(["1 files are not the same in the new project"]);
    expect(compareFiles(listed(file("a", 1)), listed(file("a", 1)))).toEqual([]);
  });

  it("tries again when a file fails, and counts one that never arrives whole", async () => {
    const saved: string[] = [];
    let slips = 1;
    const from = { from: () => ({ download: async (path: string) => (path === "b" && slips-- > 0 ? { error: new Error("busy") } : { data: new Blob([new Uint8Array(3)]), error: null }) }) };
    const to = { from: () => ({ upload: async (path: string) => (saved.push(path), { error: null }) }) };
    const failed = await copyFiles(from, to, { copy: [file("a", 3), file("b", 3), file("short", 4)], remove: [] }, { wait: async () => {} });
    expect(failed).toBe(1);
    expect(saved.sort()).toEqual(["a", "b"]);
  });
});

describe("settings", () => {
  const A = "a".repeat(20);
  const B = "b".repeat(20);
  const env = (oldRegion = "eu-west-1", newRegion = "ap-southeast-1", newRef = B) => ({
    OLD_SUPABASE_URL: `https://${A}.supabase.co/rest/v1/`, OLD_SERVICE_ROLE_KEY: "sb_secret_old", OLD_DATABASE_PASSWORD: "p@ss#1/",
    OLD_DATABASE_URL: `postgresql://postgres.${A}:[YOUR-PASSWORD]@aws-0-${oldRegion}.pooler.supabase.com:5432/postgres`,
    NEW_SUPABASE_URL: `https://${B}.supabase.co`, NEW_SERVICE_ROLE_KEY: "sb_secret_new", NEW_DATABASE_PASSWORD: "p@ss#2/",
    NEW_DATABASE_URL: `postgresql://postgres.${newRef}:[YOUR-PASSWORD]@aws-1-${newRegion}.pooler.supabase.com:5432/postgres`,
  });

  it("takes the password as typed", () => {
    expect(readSettings(env()).new.database).toMatchObject({ user: `postgres.${B}`, host: "aws-1-ap-southeast-1.pooler.supabase.com", password: "p@ss#2/" });
  });
  it("refuses swapped projects, mixed projects and missing values, without showing one", () => {
    expect(() => readSettings(env("ap-southeast-1", "eu-west-1"))).toThrow(/old project must be in eu-west-1/);
    expect(() => readSettings(env(undefined, undefined, A))).toThrow(/different projects/);
    expect(readSettings(env()).old.url).toBe(`https://${A}.supabase.co`);
    expect(() => readSettings({ ...env(), OLD_SERVICE_ROLE_KEY: "sb_publishable_x" })).toThrow(/OLD_SERVICE_ROLE_KEY is not the secret key/);
    expect(() => readSettings({ ...env(), NEW_SERVICE_ROLE_KEY: "" })).toThrow("NEW_SERVICE_ROLE_KEY is missing.");
    expect(() => readSettings({ ...env(), NEW_SERVICE_ROLE_KEY: "sb_secret_old" })).toThrow("OLD_SERVICE_ROLE_KEY and NEW_SERVICE_ROLE_KEY are the same.");
  });
});
