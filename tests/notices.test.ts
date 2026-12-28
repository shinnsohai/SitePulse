import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { expiryStep } from "@/lib/expiry";

const ADMIN = "00000000-0000-4000-8000-000000000001";
const OUTSIDER = "00000000-0000-4000-8000-000000000002";
let db: PGlite;

async function as<T>(uid: string, sql: string): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role authenticated; set local request.jwt.claim.sub = '${uid}'`);
    return (await tx.query<T>(sql)).rows;
  });
}
const rows = async <T>(sql: string) => (await db.query<T>(sql)).rows;

beforeAll(async () => {
  const read = (file: string) => readFile(path.join(import.meta.dirname, file), "utf8");
  db = new PGlite();
  await db.exec(await read("supabase-stub.sql"));
  for (const file of (await readdir(path.join(import.meta.dirname, "../supabase/migrations"))).sort()) {
    await db.exec(await read(`../supabase/migrations/${file}`));
  }
  await db.exec(await read("../supabase/seed.sql"));
  await db.exec(`insert into auth.users (id) values ('${ADMIN}'), ('${OUTSIDER}');
    insert into profiles (all_companies, id, role, full_name) values (true, '${ADMIN}', 'site_admin', 'Ana Admin');
    insert into sites (name) values ('East Yard'), ('West Yard') on conflict do nothing;
    insert into permits (name) values ('Test Hot Work'), ('Test Height');
    update packages set site = null;
    update packages set site = 'East Yard' where code = 'CSA';
    update packages set site = 'West Yard' where code = 'LIFT';
    update workers set packages = '{}', sites = '{}', permits = '{}';
    update workers set packages = '{CSA}', sites = '{West Yard}' where worker_code = 'W001';
    update workers set packages = '{LIFT}' where worker_code = 'W002';
    update workers set sites = '{East Yard}' where worker_code = 'W003'`);
}, 30_000);

describe("expiry dates", () => {
  it("warns at 60, 30 and 7 days, and counts the last valid day as valid", () => {
    const step = (date: string) => expiryStep(date, "2026-12-26");
    expect(step("2027-02-25")).toBeNull(); // 61 days
    expect(step("2027-02-24")).toBe(60);
    expect(step("2027-01-25")).toBe(30);
    expect(step("2027-01-02")).toBe(7);
    expect(step("2026-12-26")).toBe(7);
    expect(step("2026-12-25")).toBe("expired");
  });

  it("keeps a permit's date through a rename, and drops it with the permit", async () => {
    const dates = async () =>
      (await rows<{ permit_expiry: object }>("select permit_expiry from workers where worker_code = 'W001'"))[0].permit_expiry;
    await as(ADMIN, `update workers set permits = '{Test Hot Work,Test Height}',
      permit_expiry = '{"Test Hot Work": "2027-01-31", "Test Height": "2027-06-30", "Not theirs": "2027-01-01"}' where worker_code = 'W001'`);
    expect(await dates()).toEqual({ "Test Hot Work": "2027-01-31", "Test Height": "2027-06-30" });
    await as(ADMIN, "update permits set name = 'Hot Work B' where name = 'Test Hot Work'");
    expect(await dates()).toEqual({ "Hot Work B": "2027-01-31", "Test Height": "2027-06-30" });
    // An earlier version of the app saves the permits alone.
    await as(ADMIN, "update workers set permits = '{Hot Work B}' where worker_code = 'W001'");
    expect(await dates()).toEqual({ "Hot Work B": "2027-01-31" });
    await expect(as(ADMIN, `update workers set permit_expiry = '{"Hot Work B": "soon"}' where worker_code = 'W001'`)).rejects.toThrow();
  });

  it("lists the dates of active workers, to admins only", async () => {
    await db.exec("update workers set wp_expires_on = '2027-02-01' where worker_code in ('W001', 'W002'); update workers set is_active = false where worker_code = 'W002'");
    const sql = "select worker_code, permit, expires_on::text from document_expiry order by expires_on";
    expect(await as(ADMIN, sql)).toEqual([
      { worker_code: "W001", permit: "Hot Work B", expires_on: "2027-01-31" },
      { worker_code: "W001", permit: null, expires_on: "2027-02-01" },
    ]);
    expect(await as(OUTSIDER, sql)).toEqual([]);
    await db.exec("update workers set is_active = true");
  });
});

describe("notices", () => {
  beforeEach(() => db.exec("delete from notices; delete from attendance_logs"));
  const post = async (columns = "", values = "") =>
    (await as<{ id: string }>(ADMIN, `insert into notices (body${columns}) values ('Gate 2 is closed'${values}) returning id`))[0].id;
  const audience = async (id: string) =>
    (await rows<{ worker_code: string }>(`select worker_code from notice_audience where notice_id = '${id}' order by worker_code`)).map((r) => r.worker_code);

  it("reaches one package, one site, or everyone who is active", async () => {
    expect(await audience(await post(", package_id", ", (select id from packages where code = 'LIFT')"))).toEqual(["W002"]);
    // W001 has a West Yard label, but their package is at East Yard. W003 has only the label.
    expect(await audience(await post(", site", ", 'East Yard'"))).toEqual(["W001", "W003"]);
    await db.exec("update workers set is_active = false where worker_code = 'W005'");
    expect(await audience(await post())).toEqual(["W001", "W002", "W003", "W004"]);
    await db.exec("update workers set is_active = true");
  });

  it("also reaches someone clocked in on that package now", async () => {
    const id = await post(", package_id", ", (select id from packages where code = 'LIFT')");
    await db.exec(`insert into attendance_logs (worker_id, attendance_date, shift, package_id, sub_package_id, clock_in_at, status)
      select w.id, current_date, 'Day', p.id, s.id, now(), 'Clocked In'
      from workers w, packages p join sub_packages s on s.package_id = p.id where w.worker_code = 'W004' and p.code = 'LIFT' limit 1`);
    expect(await audience(id)).toEqual(["W002", "W004"]);
  });

  it("counts readers, and keeps them after they leave the package", async () => {
    const id = await post(", package_id", ", (select id from packages where code = 'CSA')");
    await db.exec(`insert into notice_reads (notice_id, worker_id) select '${id}', id from workers where worker_code = 'W001';
      update workers set packages = '{LIFT}' where worker_code = 'W001'`);
    const [report] = await as<object>(ADMIN, "select audience_count, read_count, is_shown, created_by_name from notices_report");
    expect(report).toEqual({ audience_count: 1, read_count: 1, is_shown: true, created_by_name: "Ana Admin" });
    await db.exec("update workers set packages = '{CSA}' where worker_code = 'W001'");
  });

  it("stops after its last day, or when an admin takes it down", async () => {
    const shown = async () => (await rows<{ is_shown: boolean }>("select is_shown from notices_report"))[0].is_shown;
    const today = "(now() at time zone 'Asia/Singapore')::date";
    await post(", ends_on", `, ${today}`);
    expect(await shown()).toBe(true);
    await db.exec(`update notices set ends_on = ${today} - 1`);
    expect(await shown()).toBe(false);
    await db.exec("update notices set ends_on = null");
    await as(ADMIN, "update notices set ended_at = now()");
    expect(await shown()).toBe(false);
  });

  it("becomes unread when its words or photos change, but not when its last day does", async () => {
    const id = await post();
    const read = () => db.exec(`insert into notice_reads (notice_id, worker_id) select '${id}', id from workers where worker_code = 'W001'`);
    const report = async () => (await as<object>(ADMIN, "select read_count, edited_at is not null as edited, edited_by_name from notices_report"))[0];
    await read();
    await as(ADMIN, "update notices set ends_on = '2099-01-01', site = 'East Yard'");
    expect(await report()).toEqual({ read_count: 1, edited: false, edited_by_name: null });
    await as(ADMIN, "update notices set body = 'Gate 3 is closed'");
    expect(await report()).toEqual({ read_count: 0, edited: true, edited_by_name: "Ana Admin" });
    await read();
    await as(ADMIN, "update notices set photos = '{a.jpg}'");
    expect(await report()).toMatchObject({ read_count: 0 });
    await expect(as(ADMIN, "update notices set photos = '{a,b,c,d,e,f}'")).rejects.toThrow(/check constraint/);
  });

  it("is for admins, who can delete one but cannot fake a reader or its author", async () => {
    const id = await post();
    await expect(as(OUTSIDER, "insert into notices (body) values ('x')")).rejects.toThrow(/row-level security/);
    expect(await as(OUTSIDER, "select * from notices_report")).toEqual([]);
    await as(OUTSIDER, "update notices set body = 'Changed'");
    await as(OUTSIDER, "delete from notices");
    expect(await rows("select body from notices")).toEqual([{ body: "Gate 2 is closed" }]);
    for (const column of ["created_by_name", "edited_by_name"]) {
      await expect(as(ADMIN, `update notices set ${column} = 'Someone else'`)).rejects.toThrow(/permission denied/);
    }
    await expect(as(ADMIN, `insert into notice_reads (notice_id, worker_id) select '${id}', id from workers`)).rejects.toThrow(/permission denied/);
    await expect(post(", site, package_id", ", 'East Yard', (select id from packages where code = 'CSA')")).rejects.toThrow(/check constraint/);
    await db.exec(`insert into notice_reads (notice_id, worker_id) select '${id}', id from workers`);
    await as(ADMIN, "delete from notices");
    expect(await rows("select * from notice_reads")).toEqual([]);
  });
});

it("takes one open report of wrong details from a worker, which one admin closes", async () => {
  const report = () => rows<{ id: string }>("insert into detail_reports (worker_id, note) select id, 'My trade is wrong' from workers where worker_code = 'W001' returning id");
  const [{ id }] = await report();
  await expect(report()).rejects.toThrow(/one_open/);
  await expect(as(OUTSIDER, `select resolve_detail_report('${id}')`)).rejects.toThrow(/Only an admin/);
  await as(ADMIN, `select resolve_detail_report('${id}', ' Changed to Rigger ')`);
  await expect(as(ADMIN, `select resolve_detail_report('${id}')`)).rejects.toThrow(/already closed/);
  expect(await as(ADMIN, "select worker_code, reply, resolved_by_name from detail_reports_report")).toEqual([
    { worker_code: "W001", reply: "Changed to Rigger", resolved_by_name: "Ana Admin" },
  ]);
  await report();
});
