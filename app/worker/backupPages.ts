import { BACKUP_PAGE_ITEMS, BACKUP_TABLES, type BackupRow, type BackupTable } from "../core/backupFile";
import { problems } from "./admin";
import { SETTINGS, TABLES, backupResponse, pageRange, pageSizeExpression, takePage } from "./backup";
import { reclaimStaging } from "./backupStage";
import { deleteValidationIndex, ensureValidationIndex, startValidation, validateStep, type ValidationCursor } from "./backupValidation";
import { refuse } from "./read";
import { commit, guard, type Ctx } from "./writeKit";

const EXPORT_JOB = "backup_export_validation";
const EXPORT_IDLE_MS = 30 * 60_000;

const ADMIN = "EXISTS (SELECT 1 FROM members WHERE fingerprint = ? AND admin = 1)";

export async function exportStart({ db, member, now }: Ctx): Promise<Response> {
  await reclaimStaging(db, Date.parse(now));
  const [settings, ...tables] = (await db.batch([
    db.prepare("SELECT " + Object.keys(SETTINGS).join(", ") + " FROM instance_settings WHERE id = 1 AND " + ADMIN).bind(member.fingerprint),
    ...BACKUP_TABLES.map((table) => db.prepare("SELECT 1 FROM " + TABLES[table]!.sql + " LIMIT 1")),
  ])) as { results: BackupRow[] }[];
  const instanceSettings = settings?.results[0];
  return instanceSettings
    ? backupResponse({
        version: instanceSettings.data_version,
        exportedAt: now,
        instanceSettings,
        tables: BACKUP_TABLES.filter((_, index) => tables[index]?.results.length),
      })
    : refuse(403, "forbidden");
}

/** SQLite rowids cross JSON as decimal strings to retain all 64 bits. */
function validCursor(value: unknown): value is string | null {
  return (
    value === null ||
    (typeof value === "string" && /^-?(0|[1-9]\d{0,18})$/.test(value) && BigInt(value) >= -(1n << 63n) && BigInt(value) < 1n << 63n)
  );
}

export async function exportPage({ db, member, body }: Ctx): Promise<Response> {
  const { version, table, after } = body;
  if (!Number.isSafeInteger(version) || !BACKUP_TABLES.includes(table as BackupTable) || !validCursor(after))
    return refuse(400, "bad-request");
  const { cols, sql } = TABLES[table as BackupTable]!;
  const candidates = await db
    .prepare(
      "SELECT CAST(rowid AS TEXT) AS cursor, " +
        pageSizeExpression(cols) +
        " AS bytes FROM " +
        sql +
        " " +
        (after === null ? "" : "WHERE rowid > CAST(? AS INTEGER) ") +
        "ORDER BY rowid LIMIT " +
        (BACKUP_PAGE_ITEMS + 1),
    )
    .bind(...(after === null ? [] : [after]))
    .all<{ cursor: string; bytes: number }>();
  const page = takePage(candidates.results.slice(0, BACKUP_PAGE_ITEMS));
  const [range, bounds] = pageRange("rowid", page);
  const [gate, data] = (await db.batch([
    db.prepare("SELECT data_version AS version, " + ADMIN + " AS admin FROM instance_settings WHERE id = 1").bind(member.fingerprint),
    db
      .prepare(
        "SELECT " +
          Object.keys(cols).join(", ") +
          " FROM " +
          sql +
          " WHERE " +
          range +
          " AND " +
          ADMIN +
          " AND (SELECT data_version FROM instance_settings WHERE id = 1) = ? ORDER BY rowid",
      )
      .bind(...bounds, member.fingerprint, version),
  ])) as [{ results: { version: number; admin: number }[] }, { results: BackupRow[] }];
  if (gate.results[0]?.admin !== 1) return refuse(403, "forbidden");
  if (gate.results[0].version !== version) return refuse(409, "backup-version-changed");
  return backupResponse({ rows: data.results, next: page.length < candidates.results.length ? page.at(-1) : null });
}

export async function exportEnd({ db, member, body, now }: Ctx): Promise<Response> {
  const version = body.version;
  if (!Number.isSafeInteger(version)) return refuse(400, "bad-request");
  const owner = member.fingerprint;
  const settings = await db
    .prepare("SELECT " + Object.keys(SETTINGS).join(", ") + " FROM instance_settings WHERE id = 1 AND " + ADMIN)
    .bind(owner)
    .first();
  if (!settings) return refuse(403, "forbidden");
  if (settings.data_version !== version) return refuse(409, "backup-version-changed");

  const scope = "export:" + owner + ":" + version;
  const time = Date.parse(now);
  await db.batch([
    ensureValidationIndex(db),
    db.prepare(
      "CREATE TABLE IF NOT EXISTS " + EXPORT_JOB + " (scope TEXT PRIMARY KEY, expires INTEGER NOT NULL, cursor TEXT NOT NULL) STRICT",
    ),
    db
      .prepare("DELETE FROM backup_validation_revisions WHERE scope IN (SELECT scope FROM " + EXPORT_JOB + " WHERE expires <= ?)")
      .bind(time),
    db.prepare("DELETE FROM " + EXPORT_JOB + " WHERE expires <= ?").bind(time),
    db
      .prepare("INSERT OR IGNORE INTO " + EXPORT_JOB + " VALUES (?, ?, ?)")
      .bind(scope, time + EXPORT_IDLE_MS, JSON.stringify(startValidation)),
  ]);
  const job = await db
    .prepare("SELECT cursor FROM " + EXPORT_JOB + " WHERE scope = ?")
    .bind(scope)
    .first<{ cursor: string }>();
  if (!job) return refuse(409, "backup-version-changed");
  const guards = [
    guard(db, ADMIN, owner),
    guard(db, "(SELECT data_version FROM instance_settings WHERE id = 1) = ?", version),
    guard(db, "EXISTS (SELECT 1 FROM " + EXPORT_JOB + " WHERE scope = ? AND cursor = ?)", scope, job.cursor),
  ];
  if (job.cursor === "null") {
    const done = await commit(db, guards);
    return done.conflict ? refuse(409, "backup-version-changed") : backupResponse({ done: true });
  }

  const cursor = JSON.parse(job.cursor) as ValidationCursor;
  const step = await validateStep(db, { table: (name) => TABLES[name]!.sql, scope, settings, now }, cursor, owner);
  const refused = step.lockout
    ? refuse(409, "no-admin-in-archive")
    : step.problems.length
      ? problems(409, "invalid-archive", step.problems)
      : undefined;
  if (!refused) {
    const advanced = await commit(db, [
      ...guards,
      ...step.writes,
      ...(step.cursor === null ? [deleteValidationIndex(db, scope)] : []),
      db
        .prepare("UPDATE " + EXPORT_JOB + " SET cursor = ?, expires = ? WHERE scope = ?")
        .bind(JSON.stringify(step.cursor), time + EXPORT_IDLE_MS, scope),
    ]);
    if (!advanced.conflict) return backupResponse({ done: step.cursor === null });
  }
  // The step read live tables outside a transaction, and another tab may share this job: believe a refusal only if neither moved.
  // A refused job keeps its place, so every tab is told the same.
  const current = await db
    .prepare(
      "SELECT i.data_version AS version, " +
        ADMIN +
        " AS admin, e.cursor FROM instance_settings i" +
        " LEFT JOIN " +
        EXPORT_JOB +
        " e ON e.scope = ? WHERE i.id = 1",
    )
    .bind(owner, scope)
    .first<{ version: number; admin: number; cursor: string | null }>();
  if (current?.admin !== 1) return refuse(403, "forbidden");
  if (current.version !== version || current.cursor === null) return refuse(409, "backup-version-changed");
  return refused && current.cursor === job.cursor ? refused : backupResponse({ done: current.cursor === "null" });
}
