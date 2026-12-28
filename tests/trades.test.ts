import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { actionWords, logLine, logSubject } from "@/lib/admin-logs";
import type { AdminLogItem } from "@/lib/database.types";
import { countTrades, NO_TRADE_ID } from "@/lib/trades";

const SUPER = "00000000-0000-4000-8000-000000000001";
const ADMIN = "00000000-0000-4000-8000-000000000002";
let db: PGlite;
const read = (file: string) => readFile(path.join(import.meta.dirname, file), "utf8");
const as = <T,>(uid: string | null, sql: string) =>
  db.transaction(async (tx) => {
    await tx.exec(uid ? `set local role authenticated; set local request.jwt.claim.sub = '${uid}'` : "set local role anon");
    return (await tx.query<T>(sql)).rows;
  });
const trade = (name: string) => `(select id from trades where name = '${name}')`;
const logs = () => as<{ action: string; items: AdminLogItem[]; people: string }>(SUPER, "select action, items, people from admin_logs order by id");
const tradesOf = async (table: string) => (await db.query<{ trade: string }>(`select trade from ${table} order by trade`)).rows.map((r) => r.trade);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(await read("supabase-stub.sql"));
  for (const file of (await readdir(path.join(import.meta.dirname, "../supabase/migrations"))).sort()) await db.exec(await read(`../supabase/migrations/${file}`));
  await db.exec(await read("../supabase/seed.sql"));
  await db.exec(`insert into auth.users (id, email) values ('${SUPER}', 'ana@example.com'), ('${ADMIN}', 'ben@example.com');
    insert into profiles (all_companies, id, role, full_name) values (true, '${SUPER}', 'super_admin', 'Ana Admin'), (true, '${ADMIN}', 'admin', 'Ben Admin')`);
}, 60_000);
beforeEach(async () => {
  await db.exec(`delete from attendance_logs; delete from workers where worker_code > 'W003'; update workers set trade = null; delete from trades;
    insert into trades (name) values ('Pipe Fitter'), ('Pipefitter'), ('Rigger'), ('Unused');
    update workers set trade = 'Pipefitter' where worker_code in ('W001', 'W002'); update workers set trade = 'Rigger' where worker_code = 'W003';
    insert into attendance_logs (worker_id, trade, attendance_date, shift, package_id, sub_package_id, clock_in_at, clock_in_lat, clock_in_lng, clock_in_distance_m, clock_in_within_fence, status)
    select w.id, 'Pipefitter', ('2026-12-0' || right(w.worker_code, 1))::date, 'Day', s.package_id, s.id, now(), 1.3, 103.8, 5, true, 'Clocked In'
    from workers w, (select * from sub_packages order by id limit 1) s where w.worker_code in ('W001', 'W002');
    truncate admin_logs`);
});

describe("moving workers", () => {
  it("changes the workers, leaves their past records, and is one entry", async () => {
    const [{ move_workers }] = await as<{ move_workers: number }>(ADMIN, `select move_workers((select array_agg(id) from workers), ${trade("Rigger")})`);
    expect(move_workers).toBe(2);
    expect(await tradesOf("workers")).toEqual(["Rigger", "Rigger", "Rigger"]);
    expect(await tradesOf("attendance_logs")).toEqual(["Pipefitter", "Pipefitter"]);
    const [entry, ...more] = await logs();
    expect(more).toEqual([]);
    expect(entry.action).toBe("worker.edited");
    expect(entry.items.map((i) => i.code)).toEqual(["W001", "W002"]);
  });
  it("refuses a trade that is switched off, and anyone who is not an admin", async () => {
    await db.exec("update trades set is_active = false where name = 'Rigger'");
    await expect(as(ADMIN, `select move_workers((select array_agg(id) from workers), ${trade("Rigger")})`)).rejects.toThrow(/switched off/);
    await expect(as(null, "select move_workers('{}', null)")).rejects.toThrow(/permission denied/);
  });
});

describe("merging", () => {
  it("moves workers and past records, deletes the duplicate, and is one entry", async () => {
    await as(ADMIN, `select merge_trades(${trade("Pipefitter")}, ${trade("Pipe Fitter")})`);
    expect(await tradesOf("workers")).toEqual(["Pipe Fitter", "Pipe Fitter", "Rigger"]);
    expect(await tradesOf("attendance_logs")).toEqual(["Pipe Fitter", "Pipe Fitter"]);
    expect((await db.query("select 1 from trades where name = 'Pipefitter'")).rows).toEqual([]);
    const [entry, ...more] = await logs();
    expect(more).toEqual([]);
    expect(actionWords(entry.action)).toBe("Merged a trade");
    expect(logSubject(entry.items)).toBe("Pipefitter, 2 workers");
    expect(logLine(entry.action, entry.items[0])).toMatchObject({ who: "Pipefitter", href: "/admin/trades", facts: ["Merged into: Pipe Fitter", "Attendance records changed: 2"] });
    expect(logLine(entry.action, entry.items[1]).facts).toEqual(["Trade: Pipefitter → Pipe Fitter"]);
    expect(entry.people).toContain("W002");
  });
  it("still logs an ordinary change after a merge", async () => {
    await as(ADMIN, `select merge_trades(${trade("Pipefitter")}, ${trade("Pipe Fitter")})`);
    await as(ADMIN, "delete from trades where name = 'Unused'");
    expect((await logs()).map((l) => l.action)).toEqual(["trade.merged", "trade.deleted"]);
  });
  it("refuses itself, a switched-off trade, a missing one, and anyone who is not an admin", async () => {
    const merge = (from: string, into: string, who: string | null = ADMIN) => as(who, `select merge_trades(${from}, ${into})`);
    await db.exec("update trades set is_active = false where name = 'Rigger'");
    await expect(merge(trade("Pipefitter"), trade("Pipefitter"))).rejects.toThrow(/another trade/);
    await expect(merge(trade("Pipefitter"), trade("Rigger"))).rejects.toThrow(/switched off/);
    await expect(merge("gen_random_uuid()", trade("Pipe Fitter"))).rejects.toThrow(/any more/);
    await expect(merge("null", "null", "00000000-0000-4000-8000-0000000000ff")).rejects.toThrow(/Only admins/);
    await expect(merge("null", "null", null)).rejects.toThrow(/permission denied/);
    expect(await tradesOf("workers")).toEqual(["Pipefitter", "Pipefitter", "Rigger"]);
  });
  it("does not delete a trade in use, not even by past records only", async () => {
    await as(ADMIN, `select move_workers((select array_agg(id) from workers), ${trade("Rigger")})`);
    await expect(as(ADMIN, "delete from trades where name = 'Pipefitter'")).rejects.toThrow(/violates/);
  });
});

it("counts the records of each trade, for admins only", async () => {
  expect(await as(ADMIN, "select trade, records, first_day::text, last_day::text from trade_records")).toEqual([
    { trade: "Pipefitter", records: 2, first_day: "2026-12-01", last_day: "2026-12-02" },
  ]);
  expect(await as("00000000-0000-4000-8000-0000000000ff", "select * from trade_records")).toEqual([]);
});

it("adds up workers, who is on site and certificate dates, with workers without a trade last", () => {
  const worker = (id: string, trade: string | null, is_active = true, permit_expiry: Record<string, string> = {}) =>
    ({ id, worker_code: id, full_name: id, trade, is_active, permit_expiry });
  const rows = countTrades({
    trades: [{ id: "t1", name: "Rigger", is_active: true, created_at: "" }, { id: "t2", name: "Welder", is_active: false, created_at: "" }],
    workers: [
      worker("W1", "Rigger", true, { A: "2026-12-27", B: "2027-01-15", C: "none", D: "2028-01-01" }),
      worker("W2", "Rigger", false, { A: "2020-01-01" }),
      worker("W3", null),
    ],
    records: [{ trade: "Rigger", records: 7, first_day: "2026-12-01", last_day: "2026-12-20" }],
    onSite: new Set(["W1"]),
    today: "2026-12-28",
  });
  expect(rows).toMatchObject([
    { id: "t1", active: 1, inactive: 1, onSite: 1, expired: 1, expiring: 1, records: 7, firstDay: "2026-12-01" },
    { id: "t2", active: 0, inactive: 0, onSite: 0, expired: 0, expiring: 0, records: 0, firstDay: null },
    { id: NO_TRADE_ID, name: "No trade", active: 1 },
  ]);
});
