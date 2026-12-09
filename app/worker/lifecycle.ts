// POST /api/proposal/<number>/withdraw: withdraw or restore a proposal (SPEC.md §5). Withdrawing a proposal withdraws the
// open, unlocked amendments below it with it, at any depth, in the same transaction: the cascade is done by the database in
// that transaction (not from a list read beforehand), so an amendment proposed or a write landing meanwhile cannot be missed
// or make the withdrawal fail. A recorded decision (adopted or rejected) stays as it is. Withdraw and restore change the
// proposal's state, never its status or lock.
import { refuse } from "./read";
import { MAY, bump, commit, created, guard, mayDo, oneLine, readVersion, roleGuard, roleStill, SET_ID, type Ctx } from "./writeKit";

type Row = {
  id: string;
  parent_id: string | null;
  proposer_fingerprint: string | null;
  state: string;
  lock_state: string;
  status_id: string;
  current_rev: number;
};

/** The ids below a proposal, at any depth (?1 = set, ?2 = proposal id). */
const BELOW =
  "WITH RECURSIVE d(id) AS (SELECT id FROM proposals WHERE set_id = ?1 AND parent_id = ?2 UNION SELECT p.id FROM proposals p JOIN d ON p.parent_id = d.id WHERE p.set_id = ?1)";
/** The ids above a proposal, to the root (?1 = set, ?2 = proposal id). */
const ABOVE =
  "WITH RECURSIVE a(id) AS (SELECT parent_id FROM proposals WHERE set_id = ?1 AND id = ?2 AND parent_id IS NOT NULL UNION SELECT p.parent_id FROM proposals p JOIN a ON p.id = a.id WHERE p.set_id = ?1 AND p.parent_id IS NOT NULL)";
/** An amendment at any depth below under consideration (?1 = set, ?2 = proposal id). */
export const CONSIDERING_BELOW = `${BELOW} SELECT 1 FROM proposals p JOIN d ON d.id = p.id WHERE p.set_id = ?1 AND p.state = 'open' AND p.lock_state = 'considering'`;
const CLOSED_ABOVE = `${ABOVE} SELECT 1 FROM proposals p JOIN a ON a.id = p.id WHERE p.set_id = ?1 AND p.state <> 'open'`;

export async function withdraw(ctx: Ctx, [numberText]: string[]): Promise<Response> {
  const { db, member, body, now } = ctx;
  const set = body["set"];
  const expectedRev = body["expectedRev"];
  const action = body["action"];
  const note = body["note"] === undefined ? undefined : (oneLine(body["note"], 500) ?? null);
  if (
    typeof set !== "string" ||
    !SET_ID.test(set) ||
    !Number.isSafeInteger(expectedRev) ||
    (expectedRev as number) < 1 ||
    (action !== "withdraw" && action !== "restore") ||
    note === null
  )
    return refuse(400, "bad-request");
  if (!mayDo(member, set, "propose")) return refuse(403, "forbidden");
  const date = now.slice(0, 10);

  const check = async (): Promise<Response | Row> => {
    const row = await db
      .prepare(
        "SELECT id, parent_id, proposer_fingerprint, state, lock_state, status_id, current_rev FROM proposals WHERE set_id = ? AND number = ?",
      )
      .bind(set, Number(numberText))
      .first<Row>();
    if (!row) return refuse(404, "not-found");
    if (row.proposer_fingerprint !== member.fingerprint && member.roles[set] !== "chair") return refuse(403, "forbidden");
    // An audit-trail rule: someone else acting on the author's draft says why, so the history shows it.
    if (row.proposer_fingerprint !== member.fingerprint && note === undefined) return refuse(400, "note-required");
    if (action === "restore") {
      if (row.state !== "withdrawn") return refuse(409, "not-withdrawn");
      if (row.current_rev !== expectedRev) return refuse(409, "stale-revision");
      // Every ancestor, not only the parent: an adopted amendment can stay open between a withdrawn proposal and its withdrawn amendment.
      if (await db.prepare(CLOSED_ABOVE).bind(set, row.id).first()) return refuse(409, "parent-closed");
      return row;
    }
    if (row.state !== "open") return refuse(409, "closed");
    if (row.lock_state !== "draft") return refuse(409, "locked");
    if (row.current_rev !== expectedRev) return refuse(409, "stale-revision");
    if (await db.prepare(CONSIDERING_BELOW).bind(set, row.id).first()) return refuse(409, "amendment-locked");
    return row;
  };

  const first = await check();
  if (first instanceof Response) return first;
  const row = first;
  const withdrawing = action === "withdraw";
  // The author's own role must still allow writing; anyone else needs to still be the chair.
  const roles = row.proposer_fingerprint === member.fingerprint ? MAY.propose : (["chair"] as const);
  const event = (kind: "withdraw" | "restore") =>
    db
      .prepare(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, recorder_fingerprint, recorder_name, recorded_date, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(set, row.id, row.status_id, kind, member.fingerprint, member.name, date, note ?? null, now);
  const setState = (state: string) =>
    db.prepare("UPDATE proposals SET state = ?, updated_at = ? WHERE set_id = ? AND id = ?").bind(state, now, set, row.id);

  const statements = withdrawing
    ? [
        roleGuard(db, member.fingerprint, set, roles),
        guard(
          db,
          "EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND current_rev = ? AND state = 'open' AND lock_state = 'draft' AND proposer_fingerprint IS ? AND status_id = ?)",
          set,
          row.id,
          row.current_rev,
          row.proposer_fingerprint,
          row.status_id,
        ),
        guard(db, `NOT EXISTS (${CONSIDERING_BELOW})`, set, row.id),
        event("withdraw"),
        // Each open, unlocked amendment below gets its own event, then is withdrawn. Events first: they read the state the update changes.
        db
          .prepare(
            `${BELOW} INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, recorder_fingerprint, recorder_name, recorded_date, note, created_at) SELECT ?1, p.id, p.status_id, 'withdraw', ?3, ?4, ?5, ?6, ?7 FROM proposals p JOIN d ON d.id = p.id WHERE p.set_id = ?1 AND p.state = 'open' AND p.lock_state = 'draft' ORDER BY p.number`,
          )
          .bind(set, row.id, member.fingerprint, member.name, date, `Withdrawn with its parent, proposal ${row.id}`, now),
        db
          .prepare(
            `${BELOW} UPDATE proposals SET state = 'withdrawn', updated_at = ?3 WHERE set_id = ?1 AND id IN (SELECT id FROM d) AND state = 'open' AND lock_state = 'draft'`,
          )
          .bind(set, row.id, now),
        setState("withdrawn"),
        bump(db, now),
        db
          .prepare(
            "SELECT proposal_id FROM status_events WHERE set_id = ? AND event_kind = 'withdraw' AND created_at = ? AND recorder_fingerprint = ? ORDER BY id",
          )
          .bind(set, now, member.fingerprint),
        readVersion(db),
      ]
    : [
        roleGuard(db, member.fingerprint, set, roles),
        guard(
          db,
          "EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND current_rev = ? AND state = 'withdrawn' AND proposer_fingerprint IS ? AND status_id = ?)",
          set,
          row.id,
          row.current_rev,
          row.proposer_fingerprint,
          row.status_id,
        ), // the same item the right and the event were judged on, not another that holds the number after a backup restore
        guard(db, `NOT EXISTS (${CLOSED_ABOVE})`, set, row.id),
        event("restore"),
        setState("open"),
        bump(db, now),
        db.prepare("SELECT ? AS proposal_id").bind(row.id),
        readVersion(db),
      ];
  const done = await commit(db, statements);
  if (done.conflict) {
    if (!(await roleStill(db, member.fingerprint, set, roles))) return refuse(403, "forbidden");
    const again = await check();
    return again instanceof Response ? again : refuse(409, "conflict");
  }
  const n = done.results.length;
  const affected = (done.results[n - 2]?.results ?? []).map((r) => String(r["proposal_id"]));
  return created({ id: row.id, number: Number(numberText), affected, dataVersion: done.results[n - 1]?.results?.[0]?.["dataVersion"] });
}
