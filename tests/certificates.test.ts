import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

const ADMIN = "00000000-0000-4000-8000-000000000001";
const OUTSIDER = "00000000-0000-4000-8000-000000000002";
const FACE = `(select jsonb_agg(0.1) from generate_series(1, 128))`;
const OTHER_FACE = `(select jsonb_agg(0.2) from generate_series(1, 128))`;
let db: PGlite;

async function as<T>(uid: string, sql: string): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role authenticated; set local request.jwt.claim.sub = '${uid}'`);
    return (await tx.query<T>(sql)).rows;
  });
}
/** The app's server, which acts for workers. */
async function server<T>(sql: string): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.exec("set local role service_role");
    return (await tx.query<T>(sql)).rows;
  });
}
const read = (file: string) => readFile(path.join(import.meta.dirname, file), "utf8");
const W1 = "(select id from workers where worker_code = 'W001')";
const permit = (name: string) => `(select id from permits where name = '${name}')`;
const held = async () =>
  (await db.query<{ permits: string[]; permit_expiry: object }>("select permits, permit_expiry from workers where worker_code = 'W001'")).rows[0];
const certificates = async () =>
  (
    await as<{ line: string }>(
      ADMIN,
      `select concat_ws(' ', certificate, status, coalesce(expires_on::text, case when no_expiry then 'none' else 'unknown' end), case when ended_at is null then 'now' else 'ended' end) as line
       from certificates_report where worker_code = 'W001' order by certificate, created_at, ended_at nulls last`,
    )
  ).map((r) => r.line);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(await read("supabase-stub.sql"));
  const files = (await readdir(path.join(import.meta.dirname, "../supabase/migrations"))).sort();
  for (const file of files.filter((f) => f < "014")) await db.exec(await read(`../supabase/migrations/${file}`));
  await db.exec(await read("../supabase/seed.sql"));
  await db.exec(`insert into auth.users (id) values ('${ADMIN}'), ('${OUTSIDER}');
    insert into profiles (id, role, full_name) values ('${ADMIN}', 'site_admin', 'Ana Admin');
    update workers set permits = '{}', permit_expiry = '{}';
    update workers set permits = '{Hot Work,Lifting}', permit_expiry = '{"Hot Work": "2027-01-31"}' where worker_code = 'W001'`);
  for (const file of files.filter((f) => f >= "014")) await db.exec(await read(`../supabase/migrations/${file}`));
}, 30_000);

describe("certificates", () => {
  it("starts from the permits that workers already had, with their dates", async () => {
    expect(await certificates()).toEqual(["Hot Work Accepted 2027-01-31 now", "Lifting Accepted unknown now"]);
    expect(await held()).toEqual({ permits: ["Hot Work", "Lifting"], permit_expiry: { "Hot Work": "2027-01-31" } });
  });

  describe("from a clean start", () => {
    beforeEach(async () => {
      await db.exec("delete from certificates; update workers set permits = '{}', permit_expiry = '{}'");
    });

    it("follows the worker form: new, changed, without expiry, and taken away but kept as history", async () => {
      await as(ADMIN, `update workers set permits = '{Hot Work,Lifting}', permit_expiry = '{"Hot Work": "none"}' where worker_code = 'W001'`);
      expect(await certificates()).toEqual(["Hot Work Accepted none now", "Lifting Accepted unknown now"]);
      await as(ADMIN, `update workers set permits = '{Lifting}', permit_expiry = '{"Lifting": "2027-05-01"}' where worker_code = 'W001'`);
      expect(await certificates()).toEqual(["Hot Work Accepted none ended", "Lifting Accepted 2027-05-01 now"]);
      expect(await held()).toEqual({ permits: ["Lifting"], permit_expiry: { Lifting: "2027-05-01" } });
    });

    it("keeps the worker in step when an admin adds, renews and removes one", async () => {
      const add = (expires: string) =>
        as(ADMIN, `insert into certificates (worker_id, permit_id, expires_on, files) values (${W1}, ${permit("Hot Work")}, '${expires}', '{a.pdf}')`);
      await add("2026-12-31");
      expect(await held()).toEqual({ permits: ["Hot Work"], permit_expiry: { "Hot Work": "2026-12-31" } });
      await add("2027-12-31");
      expect(await certificates()).toEqual(["Hot Work Accepted 2026-12-31 ended", "Hot Work Accepted 2027-12-31 now"]);
      expect(await held()).toEqual({ permits: ["Hot Work"], permit_expiry: { "Hot Work": "2027-12-31" } });
      expect(await as(ADMIN, "select distinct added_by_name from certificates")).toEqual([{ added_by_name: "Ana Admin" }]);

      await as(ADMIN, "update certificates set expires_on = null, no_expiry = true where ended_at is null");
      expect((await held()).permit_expiry).toEqual({ "Hot Work": "none" });
      await as(ADMIN, "update certificates set ended_at = now() where ended_at is null");
      expect(await held()).toEqual({ permits: [], permit_expiry: {} });
      expect(await certificates()).toHaveLength(2);
    });

    it("changes nothing for the worker until an admin accepts what they sent", async () => {
      await as(ADMIN, `update workers set permits = '{Lifting}', permit_expiry = '{"Lifting": "2026-12-31"}' where worker_code = 'W001'`);
      const send = `insert into certificates (worker_id, permit_id, expires_on, files, status, sent_by_worker)
        values (${W1}, ${permit("Lifting")}, '2028-01-01', '{b.jpg}', 'Waiting', true)`;
      await server(send);
      await expect(server(send)).rejects.toThrow(/unique/); // one at a time
      expect((await held()).permit_expiry).toEqual({ Lifting: "2026-12-31" });
      expect(await as(ADMIN, "select expires_on::text from document_expiry")).toEqual([{ expires_on: "2026-12-31" }]);

      await as(ADMIN, "update certificates set status = 'Accepted', expires_on = '2027-12-31' where status = 'Waiting'");
      expect(await certificates()).toEqual(["Lifting Accepted 2026-12-31 ended", "Lifting Accepted 2027-12-31 now"]);
      expect((await held()).permit_expiry).toEqual({ Lifting: "2027-12-31" });
      expect(await as(ADMIN, "select decided_by_name from certificates where sent_by_worker")).toEqual([{ decided_by_name: "Ana Admin" }]);
      await expect(as(ADMIN, "update certificates set status = 'Rejected' where ended_at is null")).rejects.toThrow(/already decided/);
    });

    it("leaves the worker alone when one is rejected", async () => {
      await server(`insert into certificates (worker_id, permit_id, files, status, sent_by_worker) values (${W1}, ${permit("Hot Work")}, '{b.jpg}', 'Waiting', true)`);
      await as(ADMIN, "update certificates set status = 'Rejected', decision_note = 'Not clear' where status = 'Waiting'");
      expect(await held()).toEqual({ permits: [], permit_expiry: {} });
      // They can send it again.
      await server(`insert into certificates (worker_id, permit_id, files, status, sent_by_worker) values (${W1}, ${permit("Hot Work")}, '{c.jpg}', 'Waiting', true)`);
    });

    it("follows a new name, and warns of dates but not of certificates without expiry", async () => {
      await as(ADMIN, `update workers set permits = '{Hot Work,Lifting}', permit_expiry = '{"Hot Work": "2027-02-01", "Lifting": "none"}' where worker_code = 'W001'`);
      await as(ADMIN, "update permits set name = 'Hot Works' where name = 'Hot Work'");
      expect(await held()).toEqual({ permits: ["Hot Works", "Lifting"], permit_expiry: { "Hot Works": "2027-02-01", Lifting: "none" } });
      expect(await certificates()).toEqual(["Hot Works Accepted 2027-02-01 now", "Lifting Accepted none now"]);
      expect(await as(ADMIN, "select permit, expires_on::text from document_expiry")).toEqual([{ permit: "Hot Works", expires_on: "2027-02-01" }]);
      await as(ADMIN, "update permits set name = 'Hot Work' where name = 'Hot Works'");
    });

    it("is for admins only", async () => {
      await as(ADMIN, `insert into certificates (worker_id, permit_id) values (${W1}, ${permit("Hot Work")})`);
      expect(await as(OUTSIDER, "select id from certificates")).toEqual([]);
      expect(await as(OUTSIDER, "select id from certificates_report")).toEqual([]);
      await expect(as(OUTSIDER, `insert into certificates (worker_id, permit_id) select worker_id, permit_id from certificates_report`)).resolves.toEqual([]);
      await expect(as(ADMIN, `insert into certificates (worker_id, permit_id, expires_on, no_expiry) values (${W1}, ${permit("Lifting")}, '2027-01-01', true)`)).rejects.toThrow(/check/);
    });
  });
});

describe("face change", () => {
  const send = `insert into face_changes (worker_id, descriptor, photo) values (${W1}, ${OTHER_FACE}, 'new.jpg')`;
  const face = async () =>
    (await db.query("select (face_descriptor ->> 0)::float as first, face_reference_url as photo from workers where worker_code = 'W001'")).rows[0];
  beforeEach(async () => {
    await db.exec(`delete from face_changes; update workers set face_descriptor = ${FACE}, face_reference_url = 'old.jpg', enrolled_at = now() where worker_code = 'W001'`);
  });

  it("keeps the old face until an admin accepts the new one", async () => {
    await server(send);
    await expect(server(send)).rejects.toThrow(/unique/);
    expect(await face()).toEqual({ first: 0.1, photo: "old.jpg" });
    await as(ADMIN, "update face_changes set status = 'Accepted' where status = 'Waiting'");
    expect(await face()).toEqual({ first: 0.2, photo: "new.jpg" });
    // The face numbers are only kept on the worker.
    expect((await db.query("select descriptor, old_photo, decided_by_name from face_changes")).rows).toEqual([
      { descriptor: null, old_photo: "old.jpg", decided_by_name: "Ana Admin" },
    ]);
    await expect(as(ADMIN, "update face_changes set status = 'Rejected'")).rejects.toThrow(/already decided/);
  });

  it("keeps the old face for good when the new one is rejected", async () => {
    await server(send);
    await as(ADMIN, "update face_changes set status = 'Rejected', decision_note = 'Not you' where status = 'Waiting'");
    expect(await face()).toEqual({ first: 0.1, photo: "old.jpg" });
  });

  it("never shows the face numbers to signed-in people", async () => {
    await server(send);
    await expect(as(ADMIN, "select descriptor from face_changes")).rejects.toThrow(/permission denied/);
    expect(await as(ADMIN, "select photo, worker_code from face_changes_report")).toEqual([{ photo: "new.jpg", worker_code: "W001" }]);
    expect(await as(OUTSIDER, "select id from face_changes")).toEqual([]);
    await expect(as(ADMIN, send)).rejects.toThrow(/permission denied/);
  });
});
