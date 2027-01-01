import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, sgDate } from "@/lib/dates";

const SUPER = "00000000-0000-4000-8000-000000000001";
/** Looks after Alpha only. */
const ANA = "00000000-0000-4000-8000-000000000002";
const TODAY = sgDate(new Date());
const TOMORROW = addDays(TODAY, 1);
let db: PGlite;
const ids: Record<string, string> = {};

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
const rows = async <T>(sql: string) => (await db.query<T>(sql)).rows;
const read = (file: string) => readFile(path.join(import.meta.dirname, file), "utf8");
const list = (...codes: string[]) => `array[${codes.map((c) => `'${ids[c]}'`).join(",")}]::uuid[]`;
const assign = (day: string, codes: string[], pkg = "LIFT", more = "", admin = SUPER) =>
  as(admin, `select assign_roster(p_day => '${day}', p_workers => ${list(...codes)}, p_shift => 'Day', p_package => '${ids[pkg]}'${more})`);
type Sent = { worker_id: string; is_change: boolean };
const publish = (days = [TOMORROW], admin = SUPER) =>
  as<Sent>(admin, `select worker_id, is_change from publish_roster(array[${days.map((d) => `'${d}'`)}]::date[])`).then((r) =>
    r.map((s) => `${Object.keys(ids).find((k) => ids[k] === s.worker_id)}${s.is_change ? " changed" : ""}`).sort());
const board = (day = TOMORROW, admin = SUPER) =>
  as<{ worker_code: string; state: string }>(admin, `select worker_code, state from roster_board('${day}') order by 1`).then((r) => r.map((b) => `${b.worker_code} ${b.state}`));

beforeAll(async () => {
  db = new PGlite();
  await db.exec(await read("supabase-stub.sql"));
  for (const file of (await readdir(path.join(import.meta.dirname, "../supabase/migrations"))).sort()) await db.exec(await read(`../supabase/migrations/${file}`));
  await db.exec(await read("../supabase/seed.sql"));
  await db.exec(`insert into auth.users (id) values ('${SUPER}'), ('${ANA}');
    insert into profiles (id, role, full_name, all_companies) values ('${SUPER}', 'super_admin', 'Sue Super', true), ('${ANA}', 'admin', 'Ana Alpha', false);
    insert into companies (name) values ('Alpha'), ('Beta');
    insert into admin_companies select '${ANA}', id from companies where name = 'Alpha';
    update workers set named_employer = 'Alpha', payout_company = 'Alpha' where worker_code = 'W001';
    update workers set named_employer = 'Beta', payout_company = 'Beta' where worker_code <> 'W001';`);
  for (const { k, id } of await rows<{ k: string; id: string }>(
    "select worker_code k, id from workers union all select code, id from packages union all select name, id from trades union all select 'AREA', (select s.id from sub_packages s join packages p on p.id = s.package_id where p.code = 'LIFT' order by s.code limit 1)",
  )) ids[k] = id;
}, 60_000);
beforeEach(() => db.exec("delete from roster; delete from roster_days; delete from roster_notes; delete from package_briefings; delete from leave_requests; delete from admin_logs"));

describe("planning", () => {
  it("gives everyone their own trade as the role, moves them, or adds a second place", async () => {
    await assign(TOMORROW, ["W001", "W002"]);
    const roles = () => rows<{ c: string; r: string; p: string }>("select w.worker_code c, t.name r, p.code p from roster r join workers w on w.id = r.worker_id join trades t on t.id = r.role_id join packages p on p.id = r.package_id order by r.created_at");
    expect(await roles()).toEqual([{ c: "W001", r: "Scaffolder", p: "LIFT" }, { c: "W002", r: "Rigger", p: "LIFT" }]);
    await assign(TOMORROW, ["W001"], "CSA", `, p_role => '${ids.Signalman}'`);
    await assign(TOMORROW, ["W002"], "CSA", ", p_replace => false");
    expect(await roles()).toEqual([{ c: "W002", r: "Rigger", p: "LIFT" }, { c: "W001", r: "Signalman", p: "CSA" }, { c: "W002", r: "Rigger", p: "CSA" }]);
  });
  it("leaves a day that is over as it was, and refuses what is switched off", async () => {
    await expect(assign(addDays(TODAY, -1), ["W001"])).rejects.toThrow(/day is over/);
    await expect(assign(TOMORROW, ["W001"], "LIFT", `, p_sub_package => '${ids.W001}'`)).rejects.toThrow(/not in the list any more/);
    await db.exec("update workers set is_active = false where worker_code = 'W003'");
    await expect(assign(TOMORROW, ["W003"])).rejects.toThrow(/switched off/);
    await db.exec("update workers set is_active = true where worker_code = 'W003'");
  });
  it("copies a day, but not notes, people on leave, or people who already have a place", async () => {
    await assign(TODAY, ["W001", "W002", "W003"], "LIFT", ", p_contact => 'Mr Lim', p_note => 'Bring the keys'");
    await db.exec(`insert into leave_requests (worker_id, kind, from_date, to_date, status) values ('${ids.W002}', 'MC', '${TOMORROW}', '${TOMORROW}', 'Pending'); update leave_requests set status = 'Approved'`);
    await assign(TOMORROW, ["W003"], "CSA");
    expect(await as(SUPER, `select * from copy_roster('${TODAY}', '${TOMORROW}')`)).toEqual([{ copied: 1, on_leave: 1, kept: 1, left_out: 0 }]);
    expect(await rows(`select contact, note from roster where day = '${TOMORROW}' and worker_id = '${ids.W001}'`)).toEqual([{ contact: "Mr Lim", note: null }]);
    expect(await board()).toEqual(["W001 new", "W003 new"]);
  });
});

describe("publishing", () => {
  it("tells only the workers whose day is new or changed, and asks them to read it again", async () => {
    await assign(TOMORROW, ["W001", "W002"]);
    expect(await publish()).toEqual(["W001", "W002"]);
    expect(await publish()).toEqual([]);
    const [{ at }] = await rows<{ at: string }>(`select published_at::text at from roster_days where worker_id = '${ids.W001}'`);
    expect(await server(`select read_roster('${ids.W001}', '${TOMORROW}', '${at}', 'Main gate') as ok`)).toEqual([{ ok: true }]);
    await assign(TOMORROW, ["W001"], "CSA");
    expect(await board()).toEqual(["W001 changed", "W002 sent"]);
    expect(await publish()).toEqual(["W001 changed"]);
    expect(await rows(`select read_at, read_on from roster_days where worker_id = '${ids.W001}'`)).toEqual([{ read_at: null, read_on: null }]);
    // The version they had open is not the one they must read.
    expect(await server(`select read_roster('${ids.W001}', '${TOMORROW}', '${at}') as ok`)).toEqual([{ ok: false }]);
  });
  it("tells someone who was taken off, but nobody who was never told", async () => {
    await assign(TOMORROW, ["W001", "W002"]);
    await as(SUPER, `select remove_roster(array(select id from roster where worker_id = '${ids.W002}'))`);
    expect(await publish()).toEqual(["W001"]);
    await as(SUPER, "select remove_roster(array(select id from roster))");
    expect(await board()).toEqual(["W001 removed"]);
    expect(await publish()).toEqual(["W001 changed"]);
    expect(await board()).toEqual(["W001 gone"]);
  });
  it("counts a new briefing or note as a change for that package only, and a new name for nobody", async () => {
    await assign(TOMORROW, ["W001"]);
    await assign(TOMORROW, ["W002"], "CSA");
    await publish();
    await as(SUPER, `select save_package_briefing('${ids.LIFT}', 'Gate 3', 'Mr Lim 91234567', 'Wear a harness', null, null, null)`);
    expect(await publish()).toEqual(["W001 changed"]);
    await as(SUPER, `select save_roster_note('${TOMORROW}', '${ids.CSA}', 'Crane test at 10', null, null, null)`);
    expect(await publish()).toEqual(["W002 changed"]);
    await db.exec("update packages set name = 'Lifting works' where code = 'LIFT'; update trades set name = 'Rigger A' where name = 'Rigger'");
    expect(await publish()).toEqual([]);
    await db.exec("update trades set name = 'Rigger' where name = 'Rigger A'");
    // Emptied again: nothing is left behind that would look like a change.
    await as(SUPER, `select save_package_briefing('${ids.SCAFF}', 'x', null, null, null, null, null)`);
    await as(SUPER, `select save_package_briefing('${ids.SCAFF}', ' ', null, null, null, null, null)`);
    expect(await rows(`select 1 from package_briefings where package_id = '${ids.SCAFF}'`)).toEqual([]);
  });
  it("writes one entry in the logs, and shows each day of the week", async () => {
    await assign(TOMORROW, ["W001", "W002"]);
    await publish([TODAY, TOMORROW]);
    expect(await rows("select action, jsonb_array_length(items) n from admin_logs")).toEqual([{ action: "roster.published", n: 2 }]);
    await assign(TODAY, ["W001"]);
    const week = await as(SUPER, `select workers, to_publish, unread from roster_week('${TODAY}') limit 2`);
    expect(week).toEqual([{ workers: 1, to_publish: 1, unread: 0 }, { workers: 2, to_publish: 0, unread: 2 }]);
  });
});

describe("who may do it", () => {
  it("keeps an admin to the workers of their companies", async () => {
    await assign(TOMORROW, ["W001", "W002"]);
    expect(await board(TOMORROW, ANA)).toEqual(["W001 new"]);
    await expect(assign(TOMORROW, ["W002"], "CSA", "", ANA)).rejects.toThrow(/not in your list/);
    await expect(as(ANA, `select remove_roster(array['${(await rows<{ id: string }>(`select id from roster where worker_id = '${ids.W002}'`))[0].id}']::uuid[])`)).rejects.toThrow(/not in your list/);
    await expect(as(ANA, `select save_package_briefing('${ids.LIFT}', 'x', null, null, null, null, null)`)).rejects.toThrow(/all companies/);
    expect(await publish([TOMORROW], ANA)).toEqual(["W001"]);
    expect(await board()).toEqual(["W001 sent", "W002 new"]);
  });
  it("takes no change that goes around the rules", async () => {
    await expect(as(SUPER, "delete from roster")).rejects.toThrow(/permission denied/);
    await expect(as(SUPER, `select read_roster('${ids.W001}', '${TOMORROW}', now())`)).rejects.toThrow(/permission denied/);
    await expect(as("00000000-0000-4000-8000-00000000dead", `select * from publish_roster(array['${TOMORROW}']::date[])`)).rejects.toThrow(/Only admins/);
  });
});

describe("working somewhere else", () => {
  const log = async () => (await rows<{ id: string }>(`insert into attendance_logs (worker_id, attendance_date, shift, package_id, sub_package_id, clock_in_at, status, rostered)
    values ('${ids.W002}', '2026-12-15', 'Day', '${ids.LIFT}', '${ids.AREA}', '2026-12-15T00:00:00Z', 'Flagged', '[{"shift": "Day", "package_id": "${ids.CSA}", "role_id": "${ids.Rigger}"}]') returning id`))[0].id;
  it("waits for an admin of the worker's company to confirm the role, once", async () => {
    const id = await log();
    expect(await as(ANA, "select id from roles_to_confirm")).toEqual([]);
    await expect(as(ANA, `select confirm_role('${id}', '${ids.Welder}')`)).rejects.toThrow(/another company/);
    await as(SUPER, `select confirm_role('${id}', '${ids.Welder}')`);
    expect(await rows("select role, role_confirmed_by_name from attendance_logs")).toEqual([{ role: "Welder", role_confirmed_by_name: "Sue Super" }]);
    expect(await as(SUPER, "select role from attendance_report")).toEqual([{ role: "Welder" }]);
    await expect(as(SUPER, `select confirm_role('${id}', '${ids.Welder}')`)).rejects.toThrow(/already confirmed/);
  });
  it("follows a trade that is merged into another", async () => {
    await assign(TOMORROW, ["W003"]);
    await publish();
    await as(SUPER, `select merge_trades('${ids.Welder}', '${ids.Rigger}')`);
    expect(await rows("select role from attendance_logs")).toEqual([{ role: "Rigger" }]);
    expect(await publish()).toEqual([]);
    expect(await board()).toEqual(["W003 sent"]);
  });
  it("lets a worker be deleted with their roster", async () => {
    await assign(TOMORROW, ["W004"]);
    await publish();
    await as(SUPER, `select delete_worker('${ids.W004}', 'W004')`);
    expect(await rows("select 1 from roster_days")).toEqual([]);
  });
});
