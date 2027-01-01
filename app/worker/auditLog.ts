// The admin log's rows (SPEC §7, §10, §20): written in the batch of the change they record, and read by an admin alone.
import { MAX_DETAIL, keptSince, type AuditAction, type AuditRow } from "../core/auditLog";
import { IDEA_ID as UUID } from "../core/passageIdeas";
import type { D1, D1Statement } from "./d1";
import { privately, refuse, type ReadDeps } from "./read";
import { guard, memberOf, type Member } from "./writeKit";

/**
 * The row for a change, as statements for the change's own batch: no change, no row, and no row without its change. The ids and names of the actor
 * and the target are read from the roster inside that batch, so these go before a statement that removes, renames or re-addresses either, and after
 * one that adds them. The batch fails when the actor is not on the roster.
 */
export function auditRows(
  db: D1,
  now: string,
  actor: string,
  action: AuditAction,
  about: { target?: string; set?: string; detail?: string } = {},
): D1Statement[] {
  return [
    guard(db, "EXISTS (SELECT 1 FROM members WHERE fingerprint = ?)", actor),
    db
      .prepare(
        "INSERT INTO audit_log (uid, at, actor_id, actor_name, action, target_id, target_name, set_id, detail) " +
          "SELECT ?, ?, a.id, a.name, ?, t.id, t.name, ?, ? FROM members a LEFT JOIN members t ON t.fingerprint = ? WHERE a.fingerprint = ?",
      )
      .bind(
        crypto.randomUUID(),
        now,
        action,
        about.set ?? null,
        // Never half a character: a restore would refuse the row, and so would the next backup.
        about.detail ? about.detail.slice(0, MAX_DETAIL).replace(/[\uD800-\uDBFF]$/, "") : null,
        about.target ?? null,
        actor,
      ),
  ];
}

/** Drops the rows older than the period: the only thing that takes a row from the log (SPEC §10). The daily sweep runs it. */
export async function pruneLog(db: D1, now: number, days: number): Promise<void> {
  await db.prepare("DELETE FROM audit_log WHERE at < ?").bind(keptSince(now, days)).run();
}

const PAGE_ROWS = 100;
const COLUMNS = "uid, at, actor_name, action, target_name, set_id, detail";
const rowOf = (r: Record<string, unknown>): AuditRow => ({
  uid: String(r["uid"]),
  at: String(r["at"]),
  actor: String(r["actor_name"]),
  action: String(r["action"]) as AuditAction,
  ...(r["target_name"] !== null && { target: String(r["target_name"]) }),
  ...(r["set_id"] !== null && { set: String(r["set_id"]) }),
  ...(r["detail"] !== null && { detail: String(r["detail"]) }),
});

/** GET /api/admin/log[?before=<uid>]: rows newest first, for an admin only. A read: private, uncached, and never spends the write limit. */
export async function adminLogRead(request: Request, deps: ReadDeps): Promise<Response> {
  const who = await deps.verify(request);
  if (who instanceof Response) return privately(who);
  let print: string;
  try {
    print = await deps.fingerprint(who.email);
  } catch {
    return refuse(500, "not-configured");
  }
  let member: Member | undefined;
  try {
    member = await memberOf(deps.db, print);
  } catch {
    console.error("read: members unavailable");
    return refuse(503, "unavailable");
  }
  if (!member) return refuse(403, "not-on-list");
  if (!member.admin) return refuse(403, "forbidden");
  const before = new URL(request.url).searchParams.get("before");
  if (before !== null && !UUID.test(before)) return refuse(400, "bad-request");
  try {
    // The admin right is read again with the rows: a demotion after the check above must not still return them.
    const older = before === null ? "" : "WHERE (at, rowid) < (SELECT at, rowid FROM audit_log WHERE uid = ?) ";
    const [found, named, still] = (await deps.db.batch([
      deps.db
        .prepare(`SELECT ${COLUMNS} FROM audit_log ${older}ORDER BY at DESC, rowid DESC LIMIT ${PAGE_ROWS + 1}`)
        .bind(...(before === null ? [] : [before])),
      deps.db.prepare("SELECT 1 AS ok FROM audit_log WHERE uid = ?").bind(before ?? ""),
      deps.db.prepare("SELECT 1 AS ok FROM members WHERE fingerprint = ? AND admin = 1").bind(print),
    ])) as Array<{ results: Array<Record<string, unknown>> }>;
    if (!still?.results.length) return refuse(403, "forbidden");
    if (before !== null && !named?.results.length) return refuse(400, "bad-request");
    const rows = found?.results ?? [];
    return new Response(JSON.stringify({ rows: rows.slice(0, PAGE_ROWS).map(rowOf), more: rows.length > PAGE_ROWS }), {
      headers: { "content-type": "application/json", "cache-control": "private, no-store" },
    });
  } catch {
    console.error("read: admin log unavailable");
    return refuse(503, "unavailable");
  }
}
