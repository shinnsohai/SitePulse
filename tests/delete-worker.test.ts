import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { finLooksWrong } from "@/lib/fin";
import { ownPinSchema, pinSchema, plainDigits, typedPin } from "@/lib/validation";

const SUPER = "00000000-0000-4000-8000-000000000001";
/** Looks after Alpha. */
const ANA = "00000000-0000-4000-8000-000000000002";
const OUTSIDER = "00000000-0000-4000-8000-000000000003";
let db: PGlite;

async function as<T>(uid: string, sql: string): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role authenticated; set local request.jwt.claim.sub = '${uid}'`);
    return (await tx.query<T>(sql)).rows;
  });
}
const read = (file: string) => readFile(path.join(import.meta.dirname, file), "utf8");
const rows = async <T>(sql: string) => (await db.query<T>(sql)).rows;
const idOf = async (code: string) => (await rows<{ id: string }>(`select id from workers where worker_code = '${code}'`))[0].id;
const remove = async (uid: string, code: string, typed = code) => as(uid, `select delete_worker('${await idOf(code)}', '${typed}')`);
/** Every table with a row for this worker. */
async function tablesWith(worker: string) {
  const tables = await rows<{ t: string; c: string }>(`
    select k.conrelid::regclass::text as t, a.attname as c from pg_constraint k
    join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
    where k.contype = 'f' and k.confrelid = 'workers'::regclass`);
  const found = await Promise.all(tables.map(async ({ t, c }) => ((await rows(`select 1 from ${t} where ${c} = '${worker}'`)).length ? [t] : [])));
  return [...new Set(found.flat())].sort();
}

// W001 and W003 are Alpha's, W002 is Beta's. W001 has something in every table.
beforeAll(async () => {
  db = new PGlite();
  await db.exec(await read("supabase-stub.sql"));
  for (const file of (await readdir(path.join(import.meta.dirname, "../supabase/migrations"))).sort()) await db.exec(await read(`../supabase/migrations/${file}`));
  await db.exec(await read("../supabase/seed.sql"));
  await db.exec(`insert into auth.users (id) values ('${SUPER}'), ('${ANA}'), ('${OUTSIDER}');
    insert into profiles (id, role, full_name, all_companies) values ('${SUPER}', 'super_admin', 'Sue Super', true), ('${ANA}', 'admin', 'Ana Alpha', false);
    insert into companies (name) values ('Alpha'), ('Beta');
    update workers set named_employer = case when worker_code = 'W002' then 'Beta' else 'Alpha' end, payout_company = case when worker_code = 'W002' then 'Beta' else 'Alpha' end;
    insert into admin_companies select '${ANA}', id from companies where name = 'Alpha';
    insert into attendance_logs (worker_id, attendance_date, shift, package_id, sub_package_id, clock_in_at, clock_out_at, status)
      select w.id, '2026-12-07', 'Day', s.package_id, s.id, '2026-12-07 08:20+08', '2026-12-07 17:00+08', 'Completed'
      from workers w cross join (select id, package_id from sub_packages order by id limit 1) s where w.worker_code in ('W001', 'W002');
    insert into signatures (worker_id, file) select id, 'a.png' from workers where worker_code = 'W001';
    insert into timecard_signs (worker_id, day, nt, ot, bonus, other, packages, content, signature_id)
      select w.id, '2026-12-07', 7, 0, 0, 0, '', 'x', s.id from workers w join signatures s on s.worker_id = w.id;
    insert into late_decisions (log_id, clock_in_at, accepted) select l.id, l.clock_in_at, false from attendance_logs l join workers w on w.id = l.worker_id where w.worker_code = 'W001';
    insert into leave_requests (worker_id, kind, from_date, to_date) select id, 'MC', '2026-12-08', '2026-12-08' from workers where worker_code = 'W001';
    insert into ppe_issues (worker_id, ppe_item_id, issued_on) select w.id, i.id, '2026-12-01' from workers w cross join (select id from ppe_items order by name limit 1) i where w.worker_code = 'W001';
    insert into certificates (worker_id, permit_id, no_expiry) select w.id, p.id, true from workers w cross join (select id from permits order by name limit 1) p where w.worker_code = 'W001'
      and not exists (select 1 from certificates c where c.worker_id = w.id and c.permit_id = p.id)`);
}, 60_000);

describe("deleting a worker", () => {
  it("needs the right Worker ID, an admin, and one of their companies", async () => {
    await expect(remove(ANA, "W001", "W002")).rejects.toThrow(/not the ID of this worker/);
    await expect(remove(OUTSIDER, "W001")).rejects.toThrow(/Only admins/);
    await expect(remove(ANA, "W002")).rejects.toThrow(/not in the list/);
    expect((await rows("select 1 from workers where worker_code in ('W001', 'W002')")).length).toBe(2);
  });
  it("is the only way: the table itself refuses", async () => {
    await expect(as(SUPER, "delete from workers where worker_code = 'W001'")).rejects.toThrow(/permission denied/);
  });
  it("refuses while a timecard is approved", async () => {
    const w = await idOf("W001");
    await db.exec(`insert into signatures (admin_id, file) values ('${SUPER}', 'b.png');
      insert into timecard_approvals (worker_id, month, card, admin_id, admin_name, signature_id)
      select '${w}', '2026-12-01', '{}', '${SUPER}', 'Sue Super', id from signatures where admin_id = '${SUPER}'`);
    await expect(remove(SUPER, "W001")).rejects.toThrow(/approved timecard/);
    await db.exec(`update timecard_approvals set reopened_at = now(), reopened_by_name = 'Sue Super', reopen_reason = 'x' where worker_id = '${w}'`);
  });
  it("lets a company admin delete with everything that belongs to the worker, as one entry in the logs", async () => {
    const w = await idOf("W001");
    expect(await tablesWith(w)).toEqual(expect.arrayContaining(["attendance_logs", "certificates", "leave_requests", "ppe_issues", "signatures", "timecard_approvals", "timecard_signs"]));
    const last = (await rows<{ id: number }>("select coalesce(max(id), 0)::int as id from admin_logs"))[0].id;
    await remove(ANA, "W001", " w001 ");
    expect(await rows(`select 1 from workers where id = '${w}'`)).toEqual([]);
    expect(await tablesWith(w)).toEqual([]);
    const entries = await rows<{ action: string; admin_name: string; items: { code: string; changes: unknown }[] }>(`select action, admin_name, items from admin_logs where id > ${last}`);
    expect(entries.map((e) => [e.action, e.admin_name, e.items[0].code, e.items[0].changes])).toEqual([
      ["worker.deleted", "Ana Alpha", "W001", [{ field: "records_deleted", to: 1 }]],
    ]);
    // Nobody else lost anything.
    expect((await rows("select 1 from attendance_logs")).length).toBe(1);
  });
  it("still keeps a company admin away from the records of others", async () => {
    await db.exec(`insert into ppe_issues (worker_id, ppe_item_id, issued_on) select w.id, i.id, '2026-12-01' from workers w cross join (select id from ppe_items order by name limit 1) i where w.worker_code = 'W002'`);
    expect(await as(ANA, "delete from ppe_issues returning id")).toEqual([]);
    expect((await rows("select 1 from ppe_issues")).length).toBeGreaterThan(0);
  });
});

describe("a worker who cannot sign in", () => {
  it("lets an admin see the wrong tries, but never the PIN", async () => {
    await as(ANA, "select failed_attempts, locked_until, must_change_pin from workers");
    await expect(as(ANA, "select pass_hash from workers")).rejects.toThrow(/permission denied/);
  });
  it("lets an admin correct the Worker ID, and logs it", async () => {
    await as(ANA, "update workers set worker_code = 'W333' where worker_code = 'W003'");
    const [log] = await rows<{ action: string; items: { changes: unknown }[] }>("select action, items from admin_logs order by id desc limit 1");
    expect([log.action, log.items[0].changes]).toEqual(["worker.edited", [{ field: "worker_code", from: "W003", to: "W333" }]]);
  });
});

describe("what a phone types", () => {
  it("reads digits of other scripts, and leaves out spaces", () => {
    expect(typedPin("২৫৮০")).toBe("2580");
    expect(typedPin(" ௨௫ ௮௦ ".replace("௦", "0"))).toBe("2580");
    expect(typedPin("２５８０")).toBe("2580");
    expect(plainDigits("G১234567X")).toBe("G1234567X");
    expect(pinSchema.parse("২৫৮০")).toBe("2580");
    expect(ownPinSchema.safeParse("১২৩৪").success).toBe(false);
    expect(pinSchema.safeParse("25a0").success).toBe(false);
  });
  it("notices a FIN whose last letter does not fit", () => {
    for (const fin of ["S1234567D", "T1234567J", "F1234567N", "G1234567X", "M1234567K", "g1234567x", "", null, "G12"]) expect(finLooksWrong(fin), String(fin)).toBe(false);
    for (const fin of ["S1234567A", "G1234576X", "M1234567L"]) expect(finLooksWrong(fin), fin).toBe(true);
  });
});
