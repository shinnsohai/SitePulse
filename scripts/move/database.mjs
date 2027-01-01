// Copies and compares two databases. `db` is anything with query(sql, params) that gives { rows }.
// Never prints or returns what is in a row, only names of tables, counts and checksums.

const AUTH = ["auth.users", "auth.identities"];
const ROWS_AT_ONCE = 200;
const quote = (name) => name.split(".").map((part) => `"${part.replaceAll('"', '""')}"`).join(".");

async function inTransaction(db, start, work) {
  await db.query(start);
  try {
    await db.query("set local time zone 'UTC'");
    const result = await work();
    await db.query("commit");
    return result;
  } catch (error) {
    await db.query("rollback").catch(() => {});
    throw error;
  }
}
/** One moment of the old database, which cannot be changed through it. */
const reading = (db, work) => inTransaction(db, "begin isolation level repeatable read read only", work);

async function tablesOf(db) {
  const { rows } = await db.query(`select 'public.' || relname as name from pg_class
    where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1`);
  return rows.map((r) => r.name);
}
/** The columns that are stored, not worked out from others. */
async function columnsOf(db, table) {
  const { rows } = await db.query(`select attname as name from pg_attribute
    where attrelid = $1::regclass and attnum > 0 and not attisdropped and attgenerated = '' order by attnum`, [quote(table)]);
  return rows.map((r) => r.name);
}

/**
 * Everything that the scripts make: one line of text for each thing, by its name.
 * Leaves out rls_auto_enable, which Supabase itself adds to projects with "Enable RLS on new tables automatically".
 */
const STRUCTURE = `
  select 'column ' || c.relname || '.' || a.attname as name,
    concat_ws(' ', format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attidentity, a.attgenerated, pg_get_expr(d.adbin, d.adrelid)) as def
  from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
  left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm')
  union all
  select 'constraint ' || conrelid::regclass || '.' || conname, pg_get_constraintdef(oid) from pg_constraint
  where connamespace = 'public'::regnamespace and conrelid <> 0 and contype <> 'n'
  union all
  select 'index ' || indexname, indexdef from pg_indexes where schemaname = 'public'
  union all
  select 'trigger ' || tgrelid::regclass || '.' || tgname, concat(tgenabled, ' ', pg_get_triggerdef(t.oid))
  from pg_trigger t join pg_class c on c.oid = t.tgrelid
  where c.relnamespace = 'public'::regnamespace and not tgisinternal and tgname <> 'moving_closed'
  union all
  select 'function ' || p.oid::regprocedure, pg_get_functiondef(p.oid) || coalesce((select string_agg(x::text, ',' order by x::text) from unnest(p.proacl) x), '')
  from pg_proc p where pronamespace = 'public'::regnamespace and prokind in ('f', 'p') and proname not in ('moving_closed', 'rls_auto_enable')
  union all
  select 'view ' || relname, concat(reloptions::text, pg_get_viewdef(oid)) from pg_class where relnamespace = 'public'::regnamespace and relkind in ('v', 'm')
  union all
  select 'access to ' || relname, concat(relrowsecurity, relforcerowsecurity, (select string_agg(x::text, ',' order by x::text) from unnest(relacl) x))
  from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'v', 'm')
  union all
  select 'policy ' || schemaname || '.' || tablename || '.' || policyname, concat_ws(' ', permissive, roles::text, cmd, qual, with_check)
  from pg_policies where schemaname in ('public', 'storage')
  union all
  select 'type ' || t.typname, string_agg(e.enumlabel, ',' order by e.enumsortorder) from pg_type t join pg_enum e on e.enumtypid = t.oid
  where t.typnamespace = 'public'::regnamespace group by 1
  union all
  select 'file store ' || id, concat_ws(' ', public, file_size_limit, allowed_mime_types::text) from storage.buckets
  order by 1`;

async function structureOf(db) {
  const { rows } = await db.query(STRUCTURE);
  // Scripts pasted from Windows keep other line ends inside functions.
  return Object.fromEntries(rows.map((r) => [r.name, (r.def ?? "").replaceAll("\r\n", "\n")]));
}

async function sumsOf(db, columns) {
  const sums = {};
  for (const [table, names] of Object.entries(columns)) {
    const { rows } = await db.query(`select count(*)::int as rows, md5(coalesce(string_agg(sum, '' order by sum), '')) as sum
      from (select md5(to_jsonb(t)::text) as sum from (select ${names.map(quote).join(", ")} from ${quote(table)}) t) x`);
    sums[table] = rows[0];
  }
  return sums;
}

/** Columns that both have. Supabase may have added some to its own tables of accounts. */
async function sharedColumns(oldDb, newDb) {
  const columns = {};
  for (const table of [...AUTH, ...(await tablesOf(oldDb))]) {
    const inNew = new Set(await columnsOf(newDb, table));
    columns[table] = (await columnsOf(oldDb, table)).filter((c) => inNew.has(c));
  }
  return columns;
}

export function compareStructure(a, b) {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().flatMap((name) => {
    if (!(name in b)) return [`Only in the old project: ${name}`];
    if (!(name in a)) return [`Only in the new project: ${name}`];
    return a[name] === b[name] ? [] : [`Not the same: ${name}`];
  });
}
function compareSums(a, b) {
  return Object.keys(a).flatMap((table) => {
    if (a[table].rows !== b[table].rows) return [`${table}: ${a[table].rows} rows in the old project, ${b[table].rows} in the new`];
    return a[table].sum === b[table].sum ? [] : [`${table}: the same number of rows, but not the same contents`];
  });
}

/** Runs the scripts on an empty new project, all or nothing. Each is { name, sql }, in order. */
export async function buildDatabase(newDb, scripts, { say = () => {} } = {}) {
  const tables = await tablesOf(newDb);
  if (tables.length > 0) throw new Error(`Nothing was run. The new project already has ${tables.length} tables.`);
  await inTransaction(newDb, "begin", async () => {
    for (const { name, sql } of scripts) {
      try {
        // Without values a whole script can go in one call.
        await (newDb.exec ? newDb.exec(sql) : newDb.query(sql));
      } catch (error) {
        throw new Error(`Nothing was run. ${name} failed: ${error.message}`, { cause: error });
      }
      say(`${name} done`);
    }
  });
}

/** What differs between the two databases now. Changes neither. */
export async function compareDatabases(oldDb, newDb) {
  return reading(oldDb, () =>
    reading(newDb, async () => {
      const structure = compareStructure(await structureOf(oldDb), await structureOf(newDb));
      // Without the same tables and columns the rows cannot be compared.
      if (structure.some((s) => / (column|access to) /.test(s) && !s.startsWith("Not the same: access"))) return { problems: structure, tables: {} };
      const columns = await sharedColumns(oldDb, newDb);
      const sums = await sumsOf(oldDb, columns);
      return { problems: [...structure, ...compareSums(sums, await sumsOf(newDb, columns))], tables: sums };
    }),
  );
}

/** Attendance that only the new project has: a sign that the app already uses it. */
async function onlyInNew(oldDb, newDb) {
  const ids = async (db) => (await db.query("select id::text as id from public.attendance_logs")).rows.map((r) => r.id);
  const old = new Set(await ids(oldDb));
  return (await ids(newDb)).filter((id) => !old.has(id)).length;
}

/**
 * Empties the new database and fills it with the old one's rows, in one transaction: it works completely or changes nothing.
 * The scripts must have run on the new project first.
 */
export async function copyDatabase(oldDb, newDb, { replaceNewer = false, say = () => {} } = {}) {
  return reading(oldDb, async () => {
    const differences = compareStructure(await structureOf(oldDb), await structureOf(newDb));
    if (differences.length > 0) throw new Error(`Nothing was copied. The two projects are not built the same:\n${differences.join("\n")}`);
    const newer = await onlyInNew(oldDb, newDb);
    if (newer > 0 && !replaceNewer) {
      throw new Error(`Nothing was copied. The new project has ${newer} attendance records that the old one does not have, and copying would delete them.\nIf they are only tests, add --replace-tests.`);
    }

    const columns = await sharedColumns(oldDb, newDb);
    const before = await sumsOf(oldDb, columns);
    await inTransaction(newDb, "begin", async () => {
      // Without this the copy would run every trigger: log entries, default rows and checks on who is asking.
      const quiet = (on) => newDb.query(`set local session_replication_role = ${on ? "replica" : "origin"}`);
      await quiet(true);
      await newDb.query(`truncate ${Object.keys(columns).filter((t) => !AUTH.includes(t)).map(quote).join(", ")}`);
      // With the normal rules on, this also clears what belongs to those accounts.
      await quiet(false);
      await newDb.query("delete from auth.users");
      await quiet(true);

      for (const [table, names] of Object.entries(columns)) {
        const list = names.map(quote).join(", ");
        await oldDb.query(`declare copying no scroll cursor for select to_jsonb(t)::text as row from (select ${list} from ${quote(table)}) t`);
        for (;;) {
          const { rows } = await oldDb.query(`fetch ${ROWS_AT_ONCE} from copying`);
          if (rows.length === 0) break;
          await newDb.query(`insert into ${quote(table)} (${list}) overriding system value
            select ${list} from jsonb_populate_recordset(null::${quote(table)}, $1::jsonb)`, [`[${rows.map((r) => r.row).join(",")}]`]);
        }
        await oldDb.query("close copying");
        if (before[table].rows > 0) say(`${table}: ${before[table].rows} rows`);
      }

      // The next number of each counter.
      const { rows: counters } = await oldDb.query("select quote_ident(schemaname) || '.' || quote_ident(sequencename) as name from pg_sequences where schemaname = 'public'");
      for (const { name } of counters) {
        const { rows } = await oldDb.query(`select last_value::text as last, is_called from ${name}`);
        await newDb.query("select setval($1::regclass, $2::bigint, $3)", [name, rows[0].last, rows[0].is_called]);
      }

      const wrong = compareSums(before, await sumsOf(newDb, columns));
      if (wrong.length > 0) throw new Error(`Nothing was copied. After copying, these did not match:\n${wrong.join("\n")}`);
    });
    return before;
  });
}

/** Every file by its store and path, with its size, type and the checksum that Supabase keeps. */
export async function filesOf(db) {
  const { rows } = await db.query(`select bucket_id as store, name as path, (metadata ->> 'size')::bigint::text as size, metadata ->> 'mimetype' as type,
    metadata ->> 'eTag' as sum, metadata ->> 'cacheControl' as cache from storage.objects
    where name not like '%/.emptyFolderPlaceholder' and name <> '.emptyFolderPlaceholder' order by 1, 2`);
  return new Map(rows.map((r) => [`${r.store}/${r.path}`, r]));
}
