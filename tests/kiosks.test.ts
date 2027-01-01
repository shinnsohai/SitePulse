import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { clearMatch } from "@/lib/face-match";

const SUPER = "00000000-0000-4000-8000-000000000001";
/** Looks after one company only. */
const ANA = "00000000-0000-4000-8000-000000000002";
const PHONE = "00000000-0000-4000-8000-0000000000a1";
const TABLET = "00000000-0000-4000-8000-0000000000a2";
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
const rows = async <T>(sql: string) => (await db.query<T>(sql)).rows;
const face = (value: number) => `[${Array(128).fill(value)}]`;
const add = (code: string, packages = "array(select id from packages order by code limit 1)") =>
  as<{ id: string }>(SUPER, `select save_kiosk(null, '${code}', 'Gate ${code}', ${packages}, 'hash') as id`).then((r) => r[0].id);
const signIn = (kiosk: string, device = PHONE) => server<{ s: string }>(`select start_kiosk_session('${kiosk}', '${device}', 'Galaxy, Chrome') as s`).then((r) => r[0].s);
const phones = (kiosk: string) => rows(`select 1 from kiosk_phones where kiosk_id = '${kiosk}'`).then((r) => r.length);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(await read("supabase-stub.sql"));
  for (const file of (await readdir(path.join(import.meta.dirname, "../supabase/migrations"))).sort()) {
    await db.exec(await read(`../supabase/migrations/${file}`));
  }
  await db.exec(await read("../supabase/seed.sql"));
  await db.exec(`insert into auth.users (id) values ('${SUPER}'), ('${ANA}');
    insert into profiles (id, role, full_name) values ('${SUPER}', 'super_admin', 'Sue Super'), ('${ANA}', 'admin', 'Ana Alpha');
    update workers set full_name = 'Ravi Kumaresan', fin = 'G1234567X', face_descriptor = '${face(0.1)}' where worker_code = 'W001';
    update workers set full_name = 'Kumaresan Raj', fin = null, face_descriptor = '${face(0.15)}' where worker_code = 'W002';
    update workers set full_name = 'Chen Wei', face_descriptor = '${face(0.1)}', is_active = false where worker_code = 'W003'`);
}, 60_000);

describe("who manages kiosks", () => {
  it("lets admins of all companies add, change and delete one, and writes it down", async () => {
    const id = await add("GATE-1");
    await as(SUPER, `select save_kiosk('${id}', 'GATE-1', 'Main gate', array(select id from packages order by code limit 2))`);
    await as(SUPER, `select set_kiosk_active('${id}', false)`);
    await as(SUPER, `select set_kiosk_password('${id}', 'other')`);
    await as(SUPER, `select delete_kiosk('${id}')`);
    const logs = await as<{ action: string; items: { changes: { field: string }[] }[] }>(SUPER, "select action, items from admin_logs where action like 'kiosk.%' order by id");
    expect(logs.map((l) => l.action)).toEqual(["kiosk.added", "kiosk.edited", "kiosk.off", "kiosk.password_reset", "kiosk.deleted"]);
    expect(logs[1].items[0].changes.map((c) => c.field)).toEqual(["name", "packages"]);
    expect(JSON.stringify(logs)).not.toContain("hash");
  });
  it("hides them from the admin of one company, who cannot change them either", async () => {
    const id = await add("GATE-2");
    expect(await as(ANA, "select id from kiosks")).toEqual([]);
    await expect(as(ANA, `select set_kiosk_active('${id}', false)`)).rejects.toThrow(/all companies/);
    await expect(as(ANA, `select save_kiosk(null, 'MINE', 'Mine', array(select id from packages), 'x')`)).rejects.toThrow(/all companies/);
  });
  it("never shows a password or what keeps a phone signed in", async () => {
    await expect(as(SUPER, "select pass_hash from kiosks")).rejects.toThrow(/permission denied/);
    await expect(as(SUPER, "select session_id from kiosk_phones")).rejects.toThrow(/permission denied/);
    await expect(as(SUPER, "select * from find_kiosk_workers('ravi', 5)")).rejects.toThrow(/permission denied/);
  });
  it("needs a package", async () => {
    await expect(add("EMPTY", "'{}'")).rejects.toThrow(/at least one package/);
  });
});

describe("signing in", () => {
  it("locks after five tries, and a right password clears them", async () => {
    const id = await add("LOCK");
    const claim = () => server<{ is_locked: boolean }>("select is_locked from claim_kiosk_login('LOCK')").then((r) => r[0].is_locked);
    for (let i = 0; i < 5; i++) expect(await claim()).toBe(false);
    expect(await claim()).toBe(true);
    await signIn(id);
    expect(await claim()).toBe(false);
  });
  it("runs on several phones, until the password changes or it is switched off", async () => {
    const id = await add("MANY");
    await signIn(id, PHONE);
    await signIn(id, TABLET);
    expect(await phones(id)).toBe(2);
    await as(SUPER, `select sign_out_kiosk_phone('${TABLET}')`);
    expect(await phones(id)).toBe(1);
    await as(SUPER, `select set_kiosk_password('${id}', 'new')`);
    expect(await phones(id)).toBe(0);
    await signIn(id);
    await as(SUPER, `select set_kiosk_active('${id}', false)`);
    expect(await phones(id)).toBe(0);
    expect(await server("select * from claim_kiosk_login('MANY')")).toEqual([]);
  });
  it("gives a phone that signs in again a new session", async () => {
    const id = await add("AGAIN");
    expect(await signIn(id)).not.toBe(await signIn(id));
    expect(await phones(id)).toBe(1);
  });
});

describe("finding a worker", () => {
  const find = async (q: string) => (await server<{ worker_code: string }>(`select * from find_kiosk_workers('${q}', 5)`)).map((r) => r.worker_code);
  it("searches names, Worker IDs and the last 4 of the FIN, from 3 characters", async () => {
    expect(await find("kumares")).toEqual(["W002", "W001"]);
    expect(await find(" RAVI  kum")).toEqual(["W001"]);
    expect(await find("w001")).toEqual(["W001"]);
    expect(await find("567x")).toEqual(["W001"]);
    expect(await find("67x")).toEqual([]);
    expect(await find("G1234567X")).toEqual([]);
    expect(await find("ku")).toEqual([]);
    expect(await find("%%%")).toEqual([]);
  });
  it("leaves out workers who are switched off", async () => {
    expect(await find("chen")).toEqual([]);
  });
  it("finds the nearest faces of active workers", async () => {
    const found = await server<{ worker_id: string; distance: number }>(`select * from nearest_faces('${face(0.11)}')`);
    const [ravi] = await rows<{ id: string }>("select id from workers where worker_code = 'W001'");
    expect(found[0].worker_id).toBe(ravi.id);
    // The root of 128 times 0.01 squared, and of 128 times 0.04 squared.
    expect(found.map((f) => Math.round(f.distance * 1000) / 1000)).toEqual([0.113, 0.453]);
  });
  it("names someone only when the face is close and nobody else is", () => {
    const near = (...distances: number[]) => clearMatch(distances.map((distance, i) => ({ worker_id: `w${i}`, distance })));
    expect(near(0.35, 0.6)).toBe("w0");
    expect(near(0.35)).toBe("w0");
    expect(near(0.45, 0.9)).toBeNull();
    expect(near(0.36, 0.38)).toBeNull();
    expect(near()).toBeNull();
  });
});

describe("records made on a kiosk", () => {
  it("name the kiosk in the report, and are never a new or shared phone", async () => {
    const id = await add("REPORT");
    await signIn(id, TABLET);
    await db.exec(`insert into attendance_logs (worker_id, attendance_date, shift, package_id, sub_package_id, clock_in_at, status)
      select w.id, '2027-01-04', 'Day', s.package_id, s.id, '2027-01-04 08:00+08', 'Clocked In'
      from workers w cross join (select id, package_id from sub_packages order by id limit 1) s where w.worker_code in ('W001', 'W002');
      insert into clock_devices (log_id, side, device_id, device_type, browser) select l.id, 'in', '${PHONE}', 'Galaxy', 'Chrome'
        from attendance_logs l join workers w on w.id = l.worker_id where w.worker_code = 'W001' and l.attendance_date = '2027-01-04';
      insert into clock_devices (log_id, side, device_id, device_type, browser, kiosk) select l.id, 'out', '${TABLET}', 'Tab', 'Chrome', 'Main gate'
        from attendance_logs l join workers w on w.id = l.worker_id where w.worker_code = 'W001' and l.attendance_date = '2027-01-04'`);
    const [row] = await as<{ clock_out_device: { kiosk: string; is_new: boolean }; clock_in_device: { kiosk: null } }>(
      SUPER, "select clock_in_device, clock_out_device from attendance_report where worker_code = 'W001' and attendance_date = '2027-01-04'");
    expect(row.clock_out_device).toMatchObject({ kiosk: "Main gate", is_new: false });
    expect(row.clock_in_device.kiosk).toBeNull();

    for (const code of ["W001", "W002"]) await server(`select record_device((select id from workers where worker_code = '${code}'), '${TABLET}', 'Tab')`);
    expect(await rows(`select 1 from device_alerts where device_id = '${TABLET}'`)).toEqual([]);
    for (const code of ["W001", "W002"]) await server(`select record_device((select id from workers where worker_code = '${code}'), '${PHONE.replace("a1", "a9")}', 'Own')`);
    expect(await rows("select 1 from device_alerts where kind = 'shared'")).toHaveLength(1);
  });
});
