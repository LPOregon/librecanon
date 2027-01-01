import { timeZone } from "../core/instanceSettings";
import { additive } from "../updater/policy";
import { CfError, SetupError, type Cf } from "./cf";

// The D1 database of an instance (SPEC.md §15, "Instance setup" and "Engine updates"). Everything is found by name: `librecanon-<org>`.

/** The `engine` block of the package's package.json (app/scripts/release.mjs). */
export type Engine = {
  version: string;
  compatibility_date: string;
  compatibility_flags: string[];
  run_worker_first: string[] | boolean;
  releases: string;
  base: string;
  steps: string[];
};
/** The package's own files, read beside setup.js by the CLI: `steps` is the text of steps.json ("" when missing). */
export type Pkg = { engine: Engine; schema: string; steps: string };

export const COMMIT_SHA = /^[0-9a-f]{40}$/; // a build from a commit (the sandbox); any other engine version that is not a release is refused
const RELEASE_TAG = /^v\d+\.\d+\.\d+$/;
const BASE_ID = /^base-[a-z0-9-]{1,58}$/; // the schema base row: the half-made check looks for `base-%`
const SCHEMA_ID = /^[a-z0-9][a-z0-9-]{0,63}$/; // a schema_steps id; checked before it is written into SQL
const REINSTALL = "reinstall the package (npx librecanon@latest)";

export const dbName = (org: string): string => `librecanon-${org}`;
const nowIso = (): string => new Date().toISOString(); // the form the updater writes

export async function query(c: Cf, dbId: string, sql: string): Promise<any[]> {
  const answer = await c("POST", `/d1/database/${dbId}/query`, { sql });
  return answer?.[0]?.results ?? [];
}

/** The database's id; created when absent. A new one gets schema.sql in ONE call that also marks the release's base and steps as applied, and
 * sets `zone` as the instance's time zone if `timeZone` accepts it (`timeZone` in the answer). An existing database is never touched. */
export async function ensureDatabase(
  c: Cf,
  org: string,
  pkg: Pkg,
  zone?: string,
): Promise<{ id: string; created: boolean; timeZone?: string }> {
  const name = dbName(org);
  let db = (await c.list("/d1/database")).find((d) => d.name === name);
  if (!db) db = await c("POST", "/d1/database", { name });
  const id = String(db?.uuid ?? "");
  if (!id) throw new SetupError("Cloudflare's answer has no database id: run check, then run setup again");
  if ((await query(c, id, "SELECT name FROM sqlite_master WHERE name = 'instance_settings'")).length) {
    // The schema's first table is there: the one query that makes the schema also marks the base, so no base row means a database made some other way.
    const marked = await query(c, id, "SELECT id FROM schema_steps WHERE id LIKE 'base-%'").catch(() => []);
    if (!marked.length)
      throw new SetupError("the database is half-made (it has no schema base row): delete it in the dashboard and run setup again");
    return { id, created: false };
  }
  // A new site starts with its release's base and every step applied; an existing one is never marked here (only deploy applies what it lacks).
  const ids = [pkg.engine.base, ...(pkg.engine.steps ?? [])];
  if (!BASE_ID.test(String(pkg.engine.base)) || !ids.every((i) => typeof i === "string" && SCHEMA_ID.test(i)))
    throw new SetupError(`the package names no database base: ${REINSTALL}`);
  const marks = ids.map((i) => `('${i}', '${nowIso()}')`).join(", ");
  const set = timeZone(zone);
  // `timeZone` lets no quote through, so the JSON stands in the SQL as it is, like the checked ids above.
  const zoned = set ? `\nUPDATE instance_settings SET organization_json = '${JSON.stringify({ timeZone: set })}' WHERE id = 1;` : "";
  await query(
    c,
    id,
    `${pkg.schema.trimEnd().replace(/;?$/, ";")}\nINSERT OR IGNORE INTO schema_steps (id, applied_at) VALUES ${marks};${zoned}`,
  );
  return { id, created: true, ...(set && { timeZone: set }) };
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/; // a table or column name that is written into SQL

/** Pre-release only (SPEC.md §15): the sandbox's database made again from schema.sql with its rows kept, in ONE call so D1 applies all of it or
 * none. Every table schema.sql creates is copied aside, emptied, dropped and made again, then refilled from the copy (the columns both share, in the
 * new definition: its CHECKs and foreign keys hold the old rows to account). Tables schema.sql does not create (the restore stage) are left. */
async function rebuild(c: Cf, dbId: string, schema: string, base: string): Promise<void> {
  const tables = [...schema.matchAll(/^CREATE TABLE (\w+) \(/gm)].map((m) => m[1]!);
  if (!tables.length || tables.length !== (schema.match(/CREATE TABLE/gi) ?? []).length || !tables.every((t) => IDENT.test(t)))
    throw new SetupError(`the package's schema.sql is unreadable: ${REINSTALL}`);
  // The columns the new tables have: only those the old tables share are copied, so a column schema.sql dropped or renamed loses its data.
  const fresh = new (await import("node:sqlite")).DatabaseSync(":memory:");
  const want = new Map<string, Set<string>>();
  try {
    fresh.exec(schema);
    for (const t of tables)
      want.set(
        t,
        new Set(
          fresh
            .prepare(`SELECT name FROM pragma_table_info('${t}')`)
            .all()
            .map((r) => String(r.name)),
        ),
      );
  } catch {
    throw new SetupError(`the package's schema.sql is unreadable: ${REINSTALL}`);
  } finally {
    fresh.close();
  }
  const cols = new Map<string, string[]>();
  for (const r of await query(
    c,
    dbId,
    `SELECT m.name AS t, p.name AS c FROM sqlite_master m, pragma_table_info(m.name) p WHERE m.type = 'table' AND m.name IN ('sqlite_sequence', ${tables.map((t) => `'${t}'`).join(", ")}) ORDER BY m.name, p.cid`, // by name: D1's own _cf_ tables are off limits
  ))
    cols.set(String(r.t), [...(cols.get(String(r.t)) ?? []), String(r.c)]);
  const kept = tables.filter((t) => cols.has(t));
  for (const t of kept)
    if (!cols.get(t)!.every((x) => IDENT.test(x)))
      throw new SetupError(`the database's table ${t} has a column name that is not a plain word`);
  const back = [...kept].reverse(); // children first
  const names = kept.map((t) => `'${t}'`).join(", ");
  const seq = cols.has("sqlite_sequence");
  const sql = [
    "PRAGMA defer_foreign_keys = on", // the tables point at each other: checked at the commit, when all of them are back
    ...kept.map((t) => `CREATE TABLE ${t}__keep AS SELECT * FROM ${t}`),
    ...(seq ? ["CREATE TABLE seq__keep AS SELECT name, seq FROM sqlite_sequence"] : []),
    ...back.map((t) => `DELETE FROM ${t}`),
    ...back.map((t) => `DROP TABLE ${t}`),
    schema.trimEnd().replace(/;$/, ""),
    ...kept.flatMap((t) => {
      const list = cols
        .get(t)!
        .filter((x) => want.get(t)!.has(x))
        .map((x) => `"${x}"`)
        .join(", ");
      // The DELETE clears a row schema.sql seeds (the old table had it too, or the rebuild would be changing the data).
      return [`DELETE FROM "${t}"`, `INSERT INTO "${t}" (${list}) SELECT ${list} FROM "${t}__keep"`];
    }),
    ...(seq
      ? [
          `DELETE FROM sqlite_sequence WHERE name IN (${names})`,
          `INSERT INTO sqlite_sequence (name, seq) SELECT name, seq FROM seq__keep WHERE name IN (${names})`, // ids are never reused
          "DROP TABLE seq__keep",
        ]
      : []),
    "UPDATE instance_settings SET data_version = data_version + 1", // stored and cached copies follow this number (SETUP.md)
    "DELETE FROM schema_steps WHERE id LIKE 'base-%'",
    `INSERT INTO schema_steps (id, applied_at) VALUES ('${base}', '${nowIso()}')`,
    ...kept.map((t) => `DROP TABLE ${t}__keep`),
  ].join(";\n");
  try {
    await query(c, dbId, sql);
  } catch (e) {
    if (e instanceof CfError)
      throw new SetupError(
        `schema.sql changed and the database cannot be rebuilt from it with its rows (${e.detail.slice(0, 300)}): nothing was changed. ` +
          "Fix the rows or the edit, or delete the database in the dashboard and run setup again",
      );
    throw e;
  }
}

/** Brings the instance's database level with this release before it is deployed (SPEC.md §15 Engine updates). A release applies the steps the
 * instance lacks, one request each with its schema_steps row; a build from a commit applies none and takes this build's base, which first
 * rebuilds the tables when the base is not the stored one (the base is the hash of schema.sql until the first release freezes base.sql). */
export async function syncSchema(
  c: Cf,
  dbId: string,
  pkg: { engine: Pick<Engine, "base" | "version">; steps: string; schema: string },
): Promise<void> {
  const { base, version } = pkg.engine;
  if (typeof base !== "string" || !BASE_ID.test(base)) throw new SetupError(`the package names no database base: ${REINSTALL}`);
  if (COMMIT_SHA.test(version)) {
    // shortcut: a schema.sql edit that leaves the tables as they are (a comment) rebuilds too, harmlessly; a frozen base.sql never changes the base, so after the first release the steps are the way
    const stored = (await query(c, dbId, "SELECT id FROM schema_steps WHERE id LIKE 'base-%'")).map((r) => String(r.id));
    if (stored.length !== 1 || stored[0] !== base) await rebuild(c, dbId, pkg.schema, base);
    return;
  }
  if (!RELEASE_TAG.test(version))
    throw new SetupError(`the package names an engine version that is neither a release (vN.N.N) nor a commit: ${REINSTALL}`);
  let have: Set<string>;
  try {
    have = new Set((await query(c, dbId, "SELECT id FROM schema_steps")).map((r) => String(r.id)));
  } catch (e) {
    if (e instanceof CfError && /no such table/i.test(e.detail))
      throw new SetupError(
        "this site's database was made before the schema_steps table existed. If it matches this release's schema.sql, run " +
          "`CREATE TABLE schema_steps (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL) STRICT` and " +
          `\`INSERT INTO schema_steps VALUES ('${base}', '${nowIso()}')\` on it by hand (the dashboard's D1 console), then deploy again; ` +
          "if not, set the site up again from a backup (see SETUP.md, Updating)",
      );
    throw e;
  }
  const bases = [...have].filter((i) => i.startsWith("base-"));
  if (bases.length !== 1 || bases[0] !== base)
    throw new SetupError(
      "this site's database was not made by this release's base, so it cannot be updated in place: download a backup (Admin › Backup), " +
        'delete its database, set the site up again from this release and restore the backup (SETUP.md, "If the site says it must be set up again")',
    );
  let todo: { id: string; sql: string[] }[];
  try {
    const steps: { id: string; sql: string[] }[] = JSON.parse(pkg.steps);
    todo = steps.filter((x) => !have.has(x.id)).map((x) => ({ id: x.id, sql: [...x.sql] }));
  } catch {
    throw new SetupError(`steps.json is missing or unreadable: ${REINSTALL}`);
  }
  for (const { id, sql } of todo) {
    // every step is checked before the first is applied
    if (!SCHEMA_ID.test(String(id)) || !sql.every((x) => typeof x === "string"))
      throw new SetupError(`steps.json is unreadable: ${REINSTALL}`);
    if (!sql.every(additive))
      throw new SetupError(`step ${id} does more than add (SPEC.md §15 Engine updates), so it is not applied: ${REINSTALL}`);
  }
  for (const { id, sql } of todo)
    await query(c, dbId, [...sql, `INSERT INTO schema_steps (id, applied_at) VALUES ('${id}', '${nowIso()}')`].join("; "));
}
