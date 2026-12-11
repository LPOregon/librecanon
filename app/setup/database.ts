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

/** The database's id; created when absent. A new one gets schema.sql in ONE call that also marks the release's base and steps as applied. */
export async function ensureDatabase(c: Cf, org: string, pkg: Pkg): Promise<{ id: string; created: boolean }> {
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
  await query(c, id, `${pkg.schema.trimEnd().replace(/;?$/, ";")}\nINSERT OR IGNORE INTO schema_steps (id, applied_at) VALUES ${marks};`);
  return { id, created: true };
}

/** Brings the instance's database level with this release before it is deployed (SPEC.md §15 Engine updates). A release applies the steps the
 * instance lacks, one request each with its schema_steps row; a build from a commit applies none and takes this build's base. */
export async function syncSchema(c: Cf, dbId: string, pkg: { engine: Pick<Engine, "base" | "version">; steps: string }): Promise<void> {
  const { base, version } = pkg.engine;
  if (typeof base !== "string" || !BASE_ID.test(base)) throw new SetupError(`the package names no database base: ${REINSTALL}`);
  if (COMMIT_SHA.test(version)) {
    // Pre-release the operator edits schema.sql in the sandbox by hand, and every such edit changes the base.
    await query(
      c,
      dbId,
      `DELETE FROM schema_steps WHERE id LIKE 'base-%'; INSERT INTO schema_steps (id, applied_at) VALUES ('${base}', '${nowIso()}')`,
    );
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
