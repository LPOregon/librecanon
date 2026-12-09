// Stored snapshot body read/write (SPEC.md §7; §10; §20). Kept as a leaf module so read.ts does not cycle through stored.ts and propose.ts.
import { ENGINE_VERSION, type Visibility } from "../core/snapshot";
import type { D1 } from "./d1";

/** D1 holds at most 2,000,000 bytes in a row: a larger body is not stored, and reads assemble. */
export const MAX_BODY = 1_999_000;
export const PLACEHOLDER_ENGINE = "0.0.0-local";
/** The engine the body is written and read under; undefined for the unset placeholder, whose deploys would not change it. */
export const storingEngine = (deps: { engine?: string }): string | undefined => {
  const engine = deps.engine ?? ENGINE_VERSION;
  return engine === PLACEHOLDER_ENGINE ? undefined : engine;
};

export const NOW_AT = "(SELECT data_version FROM instance_settings WHERE id = 1)";
const byteLength = (s: string): number => new TextEncoder().encode(s).length;

/** The body at the current data_version, with the visibility it is current under; null when there is none. One statement, so one version. */
export async function readStored(db: D1, engine: string): Promise<{ body: string; revision: number; visibility: Visibility } | null> {
  const row = await db
    .prepare(
      "SELECT s.visibility, b.revision, b.body FROM instance_settings s JOIN snapshot_body b ON b.id = 1 AND b.engine = ? AND b.revision = s.data_version AND b.visibility = s.visibility WHERE s.id = 1",
    )
    .bind(engine)
    .first<{ visibility: Visibility; revision: number; body: string }>();
  return row ?? null;
}

/**
 * Stores a freshly assembled body and where each proposal sits in it, only while the data is still at the version it was assembled from
 * and no other reader already stored that same (engine, revision, visibility). Negating `revision` claims the row for the path rewrite
 * inside this single transaction so a losing reader rewrites neither the body nor the path rows.
 */
export async function storeSnapshot(db: D1, engine: string, body: string, revision: number, visibility: Visibility): Promise<void> {
  if (body.length * 3 > MAX_BODY && byteLength(body) > MAX_BODY) return;
  const same = `${NOW_AT} = ?`;
  const claimed = -(revision + 1);
  await db.batch([
    db
      .prepare(
        `INSERT INTO snapshot_body (id, engine, revision, visibility, body) SELECT 1, ?, ?, ?, ? WHERE ${same} ON CONFLICT (id) DO UPDATE SET engine = excluded.engine, revision = excluded.revision, visibility = excluded.visibility, body = excluded.body WHERE snapshot_body.engine <> excluded.engine OR snapshot_body.revision <> ? OR snapshot_body.visibility <> excluded.visibility`,
      )
      .bind(engine, claimed, visibility, body, revision, revision),
    db.prepare("DELETE FROM snapshot_paths WHERE EXISTS (SELECT 1 FROM snapshot_body WHERE id = 1 AND revision < 0)"),
    db.prepare(
      "INSERT INTO snapshot_paths (set_id, id, path) SELECT json_extract(s.value, '$.id'), json_extract(p.value, '$.id'), '$.sets[' || s.key || '].proposals[' || p.key || ']' FROM snapshot_body b, json_each(b.body, '$.sets') s, json_each(s.value, '$.proposals') p WHERE b.id = 1 AND b.revision < 0",
    ),
    db.prepare("UPDATE snapshot_body SET revision = -revision - 1 WHERE id = 1 AND revision < 0"),
  ]);
}
