import {
  BACKUP_FIELDS,
  BACKUP_FORMAT,
  BACKUP_PAGE_ITEMS,
  BACKUP_TABLES,
  MAX_ENCODED_BACKUP_ROW,
  isInstant,
  type BackupTable,
} from "../core/backupFile";
import { sha256Hex } from "../core/hash";
import { IDEA_ID } from "../core/passageIdeas";
import { BACKUP_FORMAT_V } from "../core/snapshot";
import { auditRows } from "./auditLog";
import { adminGuard, problems } from "./admin";
import { SETTINGS, TABLES, backupResponse, filled, shapeOk, restorePreamble, visibilityRank } from "./backup";
import { deleteValidationIndex, ensureValidationIndex, startValidation, validateStep, type ValidationCursor } from "./backupValidation";
import type { D1, D1Statement } from "./d1";
import { withLease } from "./signInState";
import { refuse } from "./read";
import { clockOf, commit, created, guard, isObj, type Ctx } from "./writeKit";

export const MAX_CHUNK_BYTES = MAX_ENCODED_BACKUP_ROW + 16_384;
const IDLE_MS = 30 * 60_000;
const STAGE = "backup_restore_stage";

type Manifest = {
  /** The archive's own time, which the restore's log row repeats. */
  exportedAt?: string;
  fields: string[];
  tables: string[];
  openTable: BackupTable | null;
};

interface Stage {
  session: string;
  owner: string;
  version: number;
  expires: number;
  settings: string | null;
  manifest: string;
  seq: number;
  digest: string | null;
  phase: "upload" | "sealed" | "valid" | "done";
  cursor: string | null;
  result: string | null;
}

const stageTable = (table: BackupTable): string => "backup_stage_" + TABLES[table]!.sql;

const stageSchema = (db: D1) =>
  db.prepare(
    "CREATE TABLE IF NOT EXISTS " +
      STAGE +
      " (id INTEGER PRIMARY KEY CHECK(id = 1), session TEXT NOT NULL, owner TEXT NOT NULL, version INTEGER NOT NULL, expires INTEGER NOT NULL, settings TEXT, manifest TEXT NOT NULL, seq INTEGER NOT NULL, digest TEXT, phase TEXT NOT NULL, cursor TEXT, result TEXT) STRICT",
  );

/** The staged rows are a private copy of a record: emptied as soon as an upload ends. */
const clearStaging = (db: D1): D1Statement[] => BACKUP_TABLES.map((table) => db.prepare("DELETE FROM " + stageTable(table)));

const dropStaging = (db: D1): D1Statement[] => BACKUP_TABLES.map((table) => db.prepare("DROP TABLE IF EXISTS " + stageTable(table)));

/** Each upload gets new tables, so they always have today's columns. */
function createStaging(db: D1): D1Statement[] {
  return [
    ...dropStaging(db),
    ...BACKUP_TABLES.map((table) => {
      const { cols, pk } = TABLES[table]!;
      const columns = Object.entries(cols).map(
        ([name, kind]) => name + (kind[0] === "t" ? " TEXT" : " INTEGER") + (kind.endsWith("?") ? "" : " NOT NULL"),
      );
      return db.prepare("CREATE TABLE " + stageTable(table) + " (" + columns.join(", ") + ", UNIQUE (" + pk.join(", ") + ")) STRICT");
    }),
    ...(
      [
        ["members", "id", "id", true],
        ["proposals", "number", "number", true],
        ["proposals", "group", "set_id, group_id", false],
        ["proposals", "filing_key", "set_id, proposer_fingerprint, filing_key_hash", true],
        ["passageIdeas", "proposal", "set_id, proposal_id", true],
        ["statusEvents", "proposal", "set_id, proposal_id, id", false],
        ["reportRationales", "lineage", "set_id, proposal_id, decision_id, heading, coalesce(previous_accepted_id, 0)", true],
      ] as const
    ).map(([table, name, cols, unique]) =>
      db.prepare(
        "CREATE " +
          (unique ? "UNIQUE " : "") +
          "INDEX " +
          stageTable(table) +
          "_" +
          name +
          " ON " +
          stageTable(table) +
          " (" +
          cols +
          ")" +
          (table === "reportRationales" ? " WHERE accepted_at IS NOT NULL" : ""),
      ),
    ),
  ];
}

const databaseFull = (message: string): boolean => /SQLITE_FULL|disk is full|maximum (database|db) size/i.test(message);

/** Which archive table a database rule names, by its staging or live table (or index) name. The database's own text is not passed on. */
function brokenRule(message: string): Response {
  const table = BACKUP_TABLES.find((name) =>
    [stageTable(name) + ".", stageTable(name) + "_", " " + TABLES[name]!.sql + "."].some((mark) => message.includes(mark)),
  );
  return problems(400, "invalid-archive", [
    (table ? table + ": a" : "A") +
      " row breaks a database rule (a key used twice, an invalid value or too large a row). The live record was not changed.",
  ]);
}

/** Runs a staging batch; a refusal means it rolled back whole. */
async function stageWrite(db: D1, statements: D1Statement[]): Promise<Response | undefined> {
  try {
    await db.batch(statements);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (databaseFull(message)) return refuse(507, "restore-storage-full");
    if (/integer overflow/i.test(message)) return refuse(409, "restore-conflict"); // a guard
    if (/constraint|TOOBIG|too big/i.test(message)) return brokenRule(message);
    throw error;
  }
}

/** An expired upload does not wait for the next restore: the next backup request removes it. */
export async function reclaimStaging(db: D1, at: number): Promise<void> {
  const [, stale] = (await db.batch([stageSchema(db), db.prepare("SELECT session FROM " + STAGE + " WHERE expires <= ?").bind(at)])) as [
    unknown,
    { results: { session: string }[] },
  ];
  const session = stale.results[0]?.session;
  if (!session) return;
  // A conflict means the upload moved on meanwhile: leave it.
  await commit(db, [
    guard(db, "EXISTS (SELECT 1 FROM " + STAGE + " WHERE session = ? AND expires <= ?)", session, at),
    ...dropStaging(db),
    ensureValidationIndex(db),
    deleteValidationIndex(db, session),
    db.prepare("DELETE FROM " + STAGE),
  ]);
}

/** An unfinished upload blocks only while it is live, someone else's, and its starter is still an admin. */
const BLOCKS =
  "s.expires > ? AND s.phase <> 'done' AND s.owner <> ? AND EXISTS (SELECT 1 FROM members m WHERE m.fingerprint = s.owner AND m.admin = 1)";

export async function stageStart({ db, member, body, now }: Ctx): Promise<Response> {
  const session = body.requestId;
  if (typeof session !== "string" || !IDEA_ID.test(session)) return refuse(400, "bad-request");
  const at = Date.parse(now);
  const [, , found] = (await db.batch([
    stageSchema(db),
    ensureValidationIndex(db),
    db.prepare("SELECT s.*, (" + BLOCKS + ") AS blocks FROM " + STAGE + " s WHERE s.id = 1").bind(at, member.fingerprint),
  ])) as [unknown, unknown, { results: (Stage & { blocks: number })[] }];
  const current = found.results[0];
  if (current && current.expires > at && current.session === session && current.owner === member.fingerprint) {
    return backupResponse({ session, version: current.version, nextSeq: current.seq });
  }
  if (current?.blocks) return refuse(409, "restore-busy");
  const refused = await stageWrite(db, [
    adminGuard(db, member.fingerprint),
    guard(db, "NOT EXISTS (SELECT 1 FROM " + STAGE + " s WHERE " + BLOCKS + ")", at, member.fingerprint),
    ...createStaging(db),
    db.prepare("DELETE FROM backup_validation_revisions WHERE scope IN (SELECT session FROM " + STAGE + ")"),
    db.prepare("DELETE FROM " + STAGE),
    db
      .prepare(
        "INSERT INTO " +
          STAGE +
          " (id, session, owner, version, expires, manifest, seq, phase) SELECT 1, ?, ?, data_version, ?, ?, 0, 'upload' FROM instance_settings WHERE id = 1",
      )
      .bind(session, member.fingerprint, at + IDLE_MS, JSON.stringify({ fields: [], tables: [], openTable: null })),
  ]);
  if (refused?.status === 409) {
    // Say which guard lost: the caller's admin flag, or another admin's upload starting first.
    if (!(await db.prepare("SELECT 1 FROM members WHERE fingerprint = ? AND admin = 1").bind(member.fingerprint).first()))
      return refuse(403, "forbidden");
    return refuse(409, "restore-busy");
  }
  if (refused) return refused;
  const stage = await db
    .prepare("SELECT version FROM " + STAGE + " WHERE session = ? AND owner = ?")
    .bind(session, member.fingerprint)
    .first<{ version: number }>();
  return stage ? backupResponse({ session, version: stage.version, nextSeq: 0 }) : refuse(409, "restore-conflict");
}

async function load({ db, member, body, now }: Ctx): Promise<Stage | Response> {
  const session = body.session;
  if (typeof session !== "string" || !IDEA_ID.test(session)) return refuse(400, "bad-request");
  const [, found] = (await db.batch([
    stageSchema(db),
    db
      .prepare("SELECT * FROM " + STAGE + " WHERE session = ? AND owner = ? AND expires > ?")
      .bind(session, member.fingerprint, Date.parse(now)),
  ])) as [unknown, { results: Stage[] }];
  return found.results[0] ?? refuse(409, "restore-expired");
}

function stageGuard(ctx: Ctx, stage: Stage): D1Statement[] {
  return [
    adminGuard(ctx.db, ctx.member.fingerprint),
    guard(
      ctx.db,
      "EXISTS (SELECT 1 FROM " + STAGE + " WHERE session = ? AND owner = ? AND seq = ? AND phase = ? AND cursor IS ? AND expires > ?)",
      stage.session,
      stage.owner,
      stage.seq,
      stage.phase,
      stage.cursor,
      Date.parse(ctx.now),
    ),
    guard(ctx.db, "(SELECT data_version FROM instance_settings WHERE id = 1) = ?", stage.version),
  ];
}

export async function stageChunk(ctx: Ctx): Promise<Response> {
  const { db, body, now } = ctx;
  const { seq, items } = body;
  if (
    typeof seq !== "number" ||
    !Number.isSafeInteger(seq) ||
    seq < 0 ||
    !Array.isArray(items) ||
    items.length === 0 ||
    items.length > BACKUP_PAGE_ITEMS
  )
    return refuse(400, "bad-request");
  const stage = await load(ctx);
  if (stage instanceof Response) return stage;
  const digest = await sha256Hex(JSON.stringify(items));
  if (stage.phase !== "upload") return refuse(409, "restore-conflict");
  if (seq === stage.seq - 1 && digest === stage.digest) return backupResponse({ nextSeq: stage.seq });
  if (seq !== stage.seq) return refuse(409, "restore-conflict");

  const manifest = JSON.parse(stage.manifest) as Manifest;
  let settings = stage.settings;
  const statements: D1Statement[] = [];
  const list: string[] = [];
  const bad = (message: string) => {
    if (list.length < 10) list.push(message.slice(0, 300));
  };
  // Half of a surrogate pair: the database would store it as another character, so the checks over the staged rows could not name it.
  const broken = (where: string, row: Record<string, unknown>): boolean => {
    const keys = Object.keys(row).filter((key) => typeof row[key] === "string" && /\p{Surrogate}/u.test(row[key]));
    for (const key of keys) bad(`${where}.${key} holds half of a character`);
    return keys.length > 0;
  };
  for (const item of items) {
    if (!isObj(item)) return refuse(400, "bad-request");
    if (item.kind === "field") {
      const key = BACKUP_FIELDS.find((name) => name === item.key);
      if (!key || manifest.openTable || manifest.fields.includes(key)) return refuse(400, "invalid-archive");
      if (
        (key === "format" && item.value !== BACKUP_FORMAT) ||
        (key === "v" && item.value !== BACKUP_FORMAT_V) ||
        (key === "exportedAt" && !isInstant(item.value))
      )
        return refuse(400, "invalid-archive");
      if (key === "instanceSettings") {
        const value = isObj(item.value) ? filled(item.value, SETTINGS) : item.value;
        if (!shapeOk(key, value, SETTINGS, bad) || broken(key, value)) return problems(400, "invalid-archive", list);
        settings = JSON.stringify(value);
      }
      if (key === "exportedAt") manifest.exportedAt = item.value as string;
      manifest.fields.push(key);
      continue;
    }
    const table = BACKUP_TABLES.find((name) => name === item.table);
    if (!table) return refuse(400, "invalid-archive");
    if (item.kind === "start") {
      if (manifest.openTable || manifest.tables.includes(table)) return refuse(400, "invalid-archive");
      manifest.openTable = table;
    } else if (item.kind === "end") {
      if (manifest.openTable !== table) return refuse(400, "invalid-archive");
      manifest.tables.push(table);
      manifest.openTable = null;
    } else if (item.kind === "row") {
      if (manifest.openTable !== table) return refuse(400, "invalid-archive");
      const { cols } = TABLES[table]!;
      const row = isObj(item.row) ? filled(item.row, cols) : undefined;
      if (!row || !shapeOk(table, row, cols, bad) || broken(table, row)) return problems(400, "invalid-archive", list);
      const keys = Object.keys(cols);
      statements.push(
        db
          .prepare("INSERT INTO " + stageTable(table) + " (" + keys.join(", ") + ") VALUES (" + keys.map(() => "?").join(", ") + ")")
          .bind(...keys.map((key) => row[key])),
      );
    } else return refuse(400, "invalid-archive");
  }

  const nextSeq = stage.seq + 1;
  const refused = await stageWrite(db, [
    ...stageGuard(ctx, stage),
    ...statements,
    db
      .prepare("UPDATE " + STAGE + " SET seq = ?, digest = ?, manifest = ?, settings = ?, expires = ? WHERE id = 1")
      .bind(nextSeq, digest, JSON.stringify(manifest), settings, Date.parse(now) + IDLE_MS),
  ]);
  if (!refused) return backupResponse({ nextSeq });
  // An overlapping copy of this chunk (a retry of a slow request) may have committed it first.
  const current = await load(ctx);
  return !(current instanceof Response) && current.seq === nextSeq && current.digest === digest ? backupResponse({ nextSeq }) : refused;
}

export async function stageSeal(ctx: Ctx): Promise<Response> {
  const stage = await load(ctx);
  if (stage instanceof Response) return stage;
  if (ctx.body.nextSeq !== stage.seq) return refuse(409, "restore-conflict");
  if (stage.phase === "sealed") return backupResponse({ sealed: true });
  if (stage.phase !== "upload") return refuse(409, "restore-conflict");
  const { openTable, tables, fields } = JSON.parse(stage.manifest) as Manifest;
  if (openTable || tables.length !== BACKUP_TABLES.length || fields.length !== BACKUP_FIELDS.length) {
    return refuse(400, "invalid-archive");
  }
  const refused = await stageWrite(ctx.db, [
    ...stageGuard(ctx, stage),
    ctx.db.prepare("UPDATE " + STAGE + " SET phase = 'sealed', expires = ? WHERE id = 1").bind(Date.parse(ctx.now) + IDLE_MS),
  ]);
  if (!refused) return backupResponse({ sealed: true });
  const current = await load(ctx);
  return !(current instanceof Response) && current.phase === "sealed" ? backupResponse({ sealed: true }) : refused;
}

export async function stageCancel(ctx: Ctx): Promise<Response> {
  const stage = await load(ctx);
  if (stage instanceof Response) return stage;
  if (stage.phase === "done") return backupResponse({ cancelled: false });
  const refused = await stageWrite(ctx.db, [
    adminGuard(ctx.db, ctx.member.fingerprint),
    guard(ctx.db, "EXISTS (SELECT 1 FROM " + STAGE + " WHERE session = ? AND owner = ? AND phase <> 'done')", stage.session, stage.owner),
    ...clearStaging(ctx.db),
    deleteValidationIndex(ctx.db, stage.session),
    ctx.db.prepare("DELETE FROM " + STAGE),
  ]);
  return refused ?? backupResponse({ cancelled: true });
}

export async function stageValidate(ctx: Ctx): Promise<Response> {
  const stage = await load(ctx);
  if (stage instanceof Response) return stage;
  if (stage.phase === "valid" || stage.phase === "done") return backupResponse({ done: true });
  if (stage.phase !== "sealed" || !stage.settings) return refuse(409, "restore-conflict");
  const cursor = stage.cursor === null ? startValidation : (JSON.parse(stage.cursor) as ValidationCursor);
  const step = await validateStep(
    ctx.db,
    {
      table: stageTable,
      scope: stage.session,
      settings: JSON.parse(stage.settings),
      now: ctx.now,
    },
    cursor,
    stage.owner,
  );
  const refused = step.problems.length
    ? problems(400, "invalid-archive", step.problems)
    : step.lockout
      ? refuse(409, "no-admin-in-archive")
      : await stageWrite(ctx.db, [
          ...stageGuard(ctx, stage),
          ...step.writes,
          ctx.db
            .prepare("UPDATE " + STAGE + " SET cursor = ?, phase = ?, expires = ? WHERE id = 1")
            .bind(step.cursor ? JSON.stringify(step.cursor) : null, step.cursor ? "sealed" : "valid", Date.parse(ctx.now) + IDLE_MS),
        ]);
  if (!refused) return backupResponse({ done: step.cursor === null });
  // An overlapping copy of this step, or a newer upload, may have moved the stage while it ran: believe a refusal only if neither did.
  const current = await load(ctx);
  if (current instanceof Response) return current;
  return current.cursor !== stage.cursor || current.phase !== stage.phase ? backupResponse({ done: current.phase !== "sealed" }) : refused;
}

/**
 * Each right somebody would hold after this restore and does not hold on the live site: to be an admin, to chair a set, to import one (SPEC §7).
 * People are matched by fingerprint and named as the live site names them.
 */
async function gainedRights(db: D1): Promise<string[]> {
  const who =
    "coalesce(m.name, a.name) AS name, m.fingerprint IS NOT NULL AS here FROM " +
    stageTable("members") +
    " a LEFT JOIN members m ON m.fingerprint = a.fingerprint";
  const { results } = await db
    .prepare(
      "SELECT 1 AS sort, 'Admin' AS gains, " +
        who +
        " WHERE a.admin = 1 AND coalesce(m.admin, 0) = 0 " +
        "UNION ALL SELECT 2, 'Chair of ' || coalesce((SELECT json_extract(config_json, '$.name') FROM sets WHERE id = r.set_id), " +
        "(SELECT json_extract(config_json, '$.name') FROM " +
        stageTable("sets") +
        " WHERE id = r.set_id)), " +
        who +
        " JOIN " +
        stageTable("memberRoles") +
        " r ON r.fingerprint = a.fingerprint WHERE r.role = 'chair' " +
        "AND NOT EXISTS (SELECT 1 FROM member_roles l WHERE l.fingerprint = r.fingerprint AND l.set_id = r.set_id AND l.role = 'chair') " +
        "UNION ALL SELECT 3, 'May import a set', " +
        who +
        " WHERE a.founding IS NOT NULL AND a.founding IS NOT m.founding ORDER BY 1, 2, 3, 4",
    )
    .all<{ gains: string; name: string; here: number }>();
  return results.map(({ gains, name, here }) => gains + ": " + name + (here ? "" : " (not on this site now)"));
}

export async function stageFinish(ctx: Ctx): Promise<Response> {
  const { db, body, now } = ctx;
  const stage = await load(ctx);
  if (stage instanceof Response) return stage;
  if (stage.phase === "done" && stage.result) return created(JSON.parse(stage.result));
  if (stage.phase !== "valid" || !stage.settings) return refuse(409, "restore-conflict");
  if (
    (body.confirmOpen !== undefined && typeof body.confirmOpen !== "boolean") ||
    (body.confirmRights !== undefined && typeof body.confirmRights !== "string")
  )
    return refuse(400, "bad-request");

  const settings = JSON.parse(stage.settings) as Record<string, unknown>;
  const live = await db
    .prepare("SELECT visibility, data_version FROM instance_settings WHERE id = 1")
    .first<{ visibility: string; data_version: number }>();
  if (!live) return refuse(503, "unavailable");
  // Somebody saved since the upload began: it can no longer be installed, so nothing is asked about it.
  if (live.data_version !== stage.version) return refuse(409, "restore-conflict");
  if (visibilityRank(settings.visibility) > visibilityRank(live.visibility) && body.confirmOpen !== true)
    return refuse(409, "confirm-required");
  // The confirmation names the list it was given for, so one given for another list is asked again.
  const gained = await gainedRights(db);
  if (gained.length && body.confirmRights !== (await sha256Hex(JSON.stringify(gained)))) return problems(409, "confirm-required", gained);

  const counts = (await db.batch(BACKUP_TABLES.map((table) => db.prepare("SELECT count(*) AS count FROM " + stageTable(table))))) as {
    results: { count: number }[];
  }[];
  const result = {
    restored: Object.fromEntries(BACKUP_TABLES.map((table, index) => [table, counts[index]!.results[0]!.count])),
    dataVersion: Math.max(stage.version, Number(settings.data_version)) + 1,
  };
  const ordering: Partial<Record<BackupTable, string>> = {
    proposals: "number, rowid",
    passageSuggestions: "rowid",
    statusEvents: "id",
    reportRationales: "id",
    auditLog: "rowid",
  };
  // The log is only added to: a row whose id is here already stays as it is (SPEC §7).
  const only: Partial<Record<BackupTable, string>> = { auditLog: " WHERE uid NOT IN (SELECT uid FROM audit_log)" };
  const write = () =>
    stageWrite(db, [
      ...stageGuard(ctx, stage),
      ...restorePreamble(ctx, settings, stage.version, live.visibility),
      ...BACKUP_TABLES.map((table) => {
        const { sql, cols } = TABLES[table]!;
        const columns = Object.keys(cols).join(", ");
        return db.prepare(
          "INSERT INTO " +
            sql +
            " (" +
            columns +
            ") SELECT " +
            columns +
            " FROM " +
            stageTable(table) +
            (only[table] ?? "") +
            (ordering[table] ? " ORDER BY " + ordering[table] : ""),
        );
      }),
      // After the members are back, so the log names the caller as the restored roster does.
      ...auditRows(db, now, ctx.member.fingerprint, "restore", { detail: (JSON.parse(stage.manifest) as Manifest).exportedAt }),
      ...clearStaging(db),
      deleteValidationIndex(db, stage.session),
      db
        .prepare("UPDATE " + STAGE + " SET phase = 'done', result = ?, settings = NULL, expires = ? WHERE id = 1")
        .bind(JSON.stringify(result), Date.parse(now) + IDLE_MS),
    ]);
  const finished = ctx.deps.access ? await withLease(db, clockOf(ctx), write) : await write();
  if (finished === "busy") return refuse(409, "sign-in-busy");
  if (finished?.status === 409) {
    const current = await load(ctx);
    if (!(current instanceof Response) && current.phase === "done" && current.result) return created(JSON.parse(current.result));
  }
  return finished ?? created(result);
}
