import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

const SUPER = "00000000-0000-4000-8000-000000000001";
const ADMIN = "00000000-0000-4000-8000-000000000002";
const OUTSIDER = "00000000-0000-4000-8000-000000000003";
let db: PGlite;

async function as<T>(uid: string, sql: string): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role authenticated; set local request.jwt.claim.sub = '${uid}'`);
    return (await tx.query<T>(sql)).rows;
  });
}
async function server<T>(sql: string): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.exec("set local role service_role");
    return (await tx.query<T>(sql)).rows;
  });
}
const read = (file: string) => readFile(path.join(import.meta.dirname, file), "utf8");
const employers = async () =>
  (
    await as<{ line: string }>(
      ADMIN,
      "select concat_ws(' | ', worker_code, coalesce(named_employer, '-'), coalesce(payout_company, '-')) as line from workers order by worker_code limit 4",
    )
  ).map((r) => r.line);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(await read("supabase-stub.sql"));
  const files = (await readdir(path.join(import.meta.dirname, "../supabase/migrations"))).sort();
  for (const file of files.filter((f) => f < "015")) await db.exec(await read(`../supabase/migrations/${file}`));
  await db.exec(await read("../supabase/seed.sql"));
  await db.exec(`insert into auth.users (id) values ('${SUPER}'), ('${ADMIN}'), ('${OUTSIDER}');
    insert into profiles (id, role, full_name, created_at) values
      ('${ADMIN}', 'admin', 'Ben Admin', '2026-02-01'), ('${SUPER}', 'admin', 'Ana Admin', '2026-01-01');
    update workers set named_employer = ' example pte ltd ' where worker_code = 'W001';
    update workers set named_employer = 'Example Pte Ltd' where worker_code = 'W002';
    update workers set named_employer = '  ' where worker_code = 'W003';
    update workers set named_employer = 'Other Co' where worker_code = 'W004'`);
  for (const file of files.filter((f) => f >= "015")) await db.exec(await read(`../supabase/migrations/${file}`));
}, 30_000);

describe("companies", () => {
  it("starts from the employers typed so far, and pays out from the same one", async () => {
    expect(await employers()).toEqual([
      "W001 | Example Pte Ltd | Example Pte Ltd",
      "W002 | Example Pte Ltd | Example Pte Ltd",
      "W003 | - | -",
      "W004 | Other Co | Other Co",
    ]);
    expect(await as(ADMIN, "select name from companies order by name")).toEqual([{ name: "Example Pte Ltd" }, { name: "Other Co" }]);
  });
  it("lets an admin choose companies for workers, but only a Super Admin manage them", async () => {
    await as(ADMIN, "update workers set payout_company = 'Other Co' where worker_code = 'W001'");
    await expect(as(ADMIN, "update workers set payout_company = 'Nobody' where worker_code = 'W001'")).rejects.toThrow(/foreign key/);
    await expect(as(ADMIN, "insert into companies (name) values ('New Co')")).rejects.toThrow(/row-level security/);
    expect(await as(ADMIN, "update companies set name = 'Mine' returning id")).toEqual([]);
    expect(await as(ADMIN, "delete from companies returning id")).toEqual([]);
    expect(await as(OUTSIDER, "select * from companies")).toEqual([]);
    await as(SUPER, "insert into companies (name) values ('New Co')");
    await expect(as(SUPER, "insert into companies (name) values ('NEW CO')")).rejects.toThrow(/unique/);
    await as(SUPER, "delete from companies where name = 'New Co'");
  });
  it("passes a new name on to workers, and keeps a company that is in use", async () => {
    await as(SUPER, "update companies set name = 'Other Company' where name = 'Other Co'");
    expect(await employers()).toContain("W001 | Example Pte Ltd | Other Company");
    await expect(as(SUPER, "delete from companies where name = 'Other Company'")).rejects.toThrow(/foreign key|violates/);
  });
  it("gives a new worker the Work Permit company as payout company unless another is chosen", async () => {
    await as(ADMIN, `insert into workers (worker_code, full_name, pass_hash, named_employer, payout_company) values
      ('A1', 'A', 'x', 'Example Pte Ltd', null), ('A2', 'B', 'x', 'Example Pte Ltd', 'Other Company')`);
    expect(await db.query("select payout_company from workers where worker_code in ('A1', 'A2') order by worker_code").then((r) => r.rows)).toEqual([
      { payout_company: "Example Pte Ltd" }, { payout_company: "Other Company" },
    ]);
  });
});

describe("admins", () => {
  it("makes the first admin the Super Admin, and lets nobody promote themselves", async () => {
    expect(await server("select full_name, role from profiles order by created_at")).toEqual([
      { full_name: "Ana Admin", role: "super_admin" }, { full_name: "Ben Admin", role: "admin" },
    ]);
    await expect(as(ADMIN, `update profiles set role = 'super_admin' where id = '${ADMIN}'`)).rejects.toThrow(/permission denied/);
    expect(await as(SUPER, "select worker_code from workers limit 1")).toHaveLength(1);
  });
  it("gives nothing to an admin who has not chosen their own password", async () => {
    await server(`update profiles set must_change_password = true where id = '${ADMIN}'`);
    expect(await as(ADMIN, "select worker_code from workers")).toEqual([]);
    await server(`update profiles set must_change_password = false where id = '${ADMIN}'`);
    expect(await as(ADMIN, "select worker_code from workers limit 1")).toHaveLength(1);
  });
  it("always keeps one Super Admin", async () => {
    await expect(server(`update profiles set role = 'admin' where id = '${SUPER}'`)).rejects.toThrow(/at least one Super Admin/);
    await expect(db.exec(`delete from auth.users where id = '${SUPER}'`)).rejects.toThrow(/at least one Super Admin/);
    await server(`update profiles set role = 'super_admin' where id = '${ADMIN}'`);
    await server(`update profiles set role = 'admin' where id = '${ADMIN}'`);
  });
});

describe("e-signs", () => {
  const W1 = "(select id from workers where worker_code = 'W001')";
  it("belongs to one person and cannot be altered", async () => {
    await server(`insert into signatures (worker_id, file) values (${W1}, 'w/1.png')`);
    await server(`insert into signatures (admin_id, file) values ('${ADMIN}', 'a/1.png')`);
    expect(await server("select owner_name from signatures order by file")).toEqual([{ owner_name: "Ben Admin" }, { owner_name: "Tan Wei Ming" }]);
    await expect(server("insert into signatures (file) values ('x.png')")).rejects.toThrow(/one worker or one admin/);
    await expect(server(`insert into signatures (worker_id, admin_id, file) values (${W1}, '${ADMIN}', 'x.png')`)).rejects.toThrow(/one worker or one admin/);
    await expect(server("update signatures set file = 'other.png'")).rejects.toThrow(/cannot be changed/);
  });
  it("shows admins only that a worker has one, never the drawing", async () => {
    expect(await as(ADMIN, "select worker_id from signatures")).toHaveLength(1);
    await expect(as(ADMIN, "select file from signatures")).rejects.toThrow(/permission denied/);
    await expect(as(ADMIN, `insert into signatures (admin_id, file) values ('${SUPER}', 'fake.png')`)).rejects.toThrow(/permission denied/);
    expect(await as(OUTSIDER, "select id from signatures")).toEqual([]);
  });
  it("stays with its name when the admin is removed", async () => {
    await db.exec(`delete from auth.users where id = '${ADMIN}'`);
    expect(await server("select admin_id, owner_name from signatures where file = 'a/1.png'")).toEqual([{ admin_id: null, owner_name: "Ben Admin" }]);
  });
});
