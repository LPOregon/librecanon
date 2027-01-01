// POST /api/proposal/<number>/withdraw: withdraw or restore a proposal (SPEC.md §5). Withdrawing a proposal withdraws the
// open, unlocked amendments below it with it, at any depth, in the same transaction: the cascade is done by the database in
// that transaction (not from a list read beforehand), so an amendment proposed or a write landing meanwhile cannot be missed
// or make the withdrawal fail. A recorded decision (adopted or rejected) stays as it is. Withdraw and restore change the
// proposal's state, never its status or lock.
import { cycleSlug } from "../core/admin";
import type { EventKind } from "../core/deriveState";
import { refuse } from "./read";
import { goesWithOneOf } from "./goesWith";
import { PROPOSAL_ID, alternativesRefusal, parseAlternatives } from "./propose";
import { badDate, decisionDate, isDate } from "./status";
import {
  MAY,
  NOT_DECLARED,
  bump,
  isDeclared,
  commit,
  created,
  guard,
  holds,
  mayDo,
  oneLine,
  readVersion,
  roleGuard,
  roleStill,
  SET_ID,
  type Ctx,
} from "./writeKit";

type Row = {
  id: string;
  parent_id: string | null;
  proposer_fingerprint: string | null;
  state: string;
  lock_state: string;
  status_id: string;
  current_rev: number;
  cycle?: string | null;
  set_cycle?: string | null;
};

/** The ids below a proposal, at any depth (?1 = set, ?2 = proposal id). */
const BELOW =
  "WITH RECURSIVE d(id) AS (SELECT id FROM proposals WHERE set_id = ?1 AND parent_id = ?2 UNION SELECT p.id FROM proposals p JOIN d ON p.parent_id = d.id WHERE p.set_id = ?1)";
/** The ids above a proposal, to the root (?1 = set, ?2 = proposal id). */
const ABOVE =
  "WITH RECURSIVE a(id) AS (SELECT parent_id FROM proposals WHERE set_id = ?1 AND id = ?2 AND parent_id IS NOT NULL UNION SELECT p.parent_id FROM proposals p JOIN a ON p.id = a.id WHERE p.set_id = ?1 AND p.parent_id IS NOT NULL)";
/** An amendment at any depth below under consideration (?1 = set, ?2 = proposal id). */
export const CONSIDERING_BELOW = `${BELOW} SELECT 1 FROM proposals p JOIN d ON d.id = p.id WHERE p.set_id = ?1 AND p.state = 'open' AND p.lock_state = 'considering'`;
/** The proposal named as the replacement (?3) is open in the set and is neither the withdrawn one (?2) nor below it. */
const REPLACES = `${BELOW} SELECT 1 FROM proposals WHERE set_id = ?1 AND id = ?3 AND id <> ?2 AND state = 'open' AND id NOT IN (SELECT id FROM d)`;
const CLOSED_ABOVE = `${ABOVE} SELECT 1 FROM proposals p JOIN a ON a.id = p.id WHERE p.set_id = ?1 AND p.state <> 'open'`;

export async function withdraw(ctx: Ctx, [numberText]: string[]): Promise<Response> {
  const { db, member, body, now } = ctx;
  const set = body["set"];
  const expectedRev = body["expectedRev"];
  const action = body["action"];
  const note = body["note"] === undefined ? undefined : (oneLine(body["note"], 500) ?? null);
  const replacedBy = body["replacedBy"];
  // Kept as the note's last clause (SPEC §5), as a closed proposal's note names the one it was carried forward as.
  const recorded = typeof replacedBy !== "string" ? note : note ? `${note}; replaced by #${replacedBy}` : `Replaced by #${replacedBy}`;
  if (
    typeof set !== "string" ||
    !SET_ID.test(set) ||
    !Number.isSafeInteger(expectedRev) ||
    (expectedRev as number) < 1 ||
    (action !== "withdraw" && action !== "restore") ||
    note === null ||
    (replacedBy !== undefined && (action !== "withdraw" || typeof replacedBy !== "string" || !PROPOSAL_ID.test(replacedBy))) ||
    (recorded?.length ?? 0) > 500
  )
    return refuse(400, "bad-request");
  if (!mayDo(member, set, "propose")) return refuse(403, "forbidden");
  const date = decisionDate(body["date"], now);
  if (date === undefined) return badDate();

  const check = async (): Promise<Response | Row> => {
    const row = await db
      .prepare(
        `SELECT id, parent_id, proposer_fingerprint, state, lock_state, status_id, current_rev, cycle, (SELECT json_extract(config_json, '$.cycle') FROM sets WHERE id = proposals.set_id) AS set_cycle FROM proposals WHERE set_id = ? AND number = ?`,
      )
      .bind(set, Number(numberText))
      .first<Row>();
    if (!row) return refuse(404, "not-found");
    if (row.proposer_fingerprint !== member.fingerprint && member.roles[set] !== "chair") return refuse(403, "forbidden");
    // An audit-trail rule: someone else acting on the author's draft says why, so the history shows it.
    if (row.proposer_fingerprint !== member.fingerprint && note === undefined) return refuse(400, "note-required");
    if (action === "restore") {
      if (row.state !== "withdrawn") return refuse(409, "not-withdrawn");
      // By slug, as Committee settings tells cycles apart: a relabel is not another cycle.
      if (cycleSlug(row.cycle ?? "") !== cycleSlug(row.set_cycle ?? "")) return refuse(409, "cycle-over");
      if (row.current_rev !== expectedRev) return refuse(409, "stale-revision");
      // Every ancestor, not only the parent: an adopted amendment can stay open between a withdrawn proposal and its withdrawn amendment.
      if (await db.prepare(CLOSED_ABOVE).bind(set, row.id).first()) return refuse(409, "parent-closed");
      return row;
    }
    if (row.state !== "open") return refuse(409, "closed");
    if (row.lock_state !== "draft") return refuse(409, "locked");
    if (row.current_rev !== expectedRev) return refuse(409, "stale-revision");
    if (await db.prepare(CONSIDERING_BELOW).bind(set, row.id).first()) return refuse(409, "amendment-locked");
    if (replacedBy !== undefined && !(await db.prepare(REPLACES).bind(set, row.id, replacedBy).first()))
      return refuse(409, "bad-replacement");
    return row;
  };

  const first = await check();
  if (first instanceof Response) return first;
  const row = first;
  const withdrawing = action === "withdraw";
  // The author's own role must still allow writing; anyone else needs to still be the chair.
  const roles = row.proposer_fingerprint === member.fingerprint ? MAY.propose : (["chair"] as const);
  const event = (kind: Extract<EventKind, "withdraw" | "restore">) =>
    db
      .prepare(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, recorder_fingerprint, recorder_name, recorded_date, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(set, row.id, row.status_id, kind, member.fingerprint, member.name, date, recorded ?? null, now);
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
        ...(replacedBy === undefined ? [] : [guard(db, `EXISTS (${REPLACES})`, set, row.id, replacedBy)]),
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
        guard(db, "EXISTS (SELECT 1 FROM sets WHERE id = ? AND json_extract(config_json, '$.cycle') IS ?)", set, row.set_cycle ?? null),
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

/** Bound to set, proposal and event: that hold is on file and nothing that ends or replaces it came after. */
const HOLD_STANDS =
  "SELECT 1 FROM status_events h WHERE h.set_id = ? AND h.proposal_id = ? AND h.id = ? AND h.event_kind = 'held-over' AND NOT EXISTS (SELECT 1 FROM status_events l WHERE l.set_id = h.set_id AND l.proposal_id = h.proposal_id AND l.id > h.id AND l.event_kind IN ('held-over', 'withdraw', 'restore', 'fold', 'cycle-closed', 'hold-undone'))";

/** POST /api/proposal/<number>/hold-over/undo {set, event, date?}: the chair takes a hold-over back. A second event names it, and both stay in the history. Nothing else changes. */
export async function undoHoldOver(ctx: Ctx, [numberText]: string[]) {
  const { db, member, body, now } = ctx;
  const { set, event } = body;
  const date = decisionDate(body["date"], now);
  if (date === undefined) return badDate();
  if (typeof set !== "string" || !SET_ID.test(set) || !Number.isSafeInteger(event) || (event as number) < 1)
    return refuse(400, "bad-request");
  if (member.roles[set] !== "chair") return refuse(403, "forbidden");
  const number = Number(numberText);
  const check = async () => {
    const row = await db
      .prepare("SELECT id, state, lock_state FROM proposals WHERE set_id = ? AND number = ?")
      .bind(set, number)
      .first<{ id: string; state: string; lock_state: string }>();
    if (!row) return refuse(404, "not-found");
    if (row.state !== "open") return refuse(409, "closed");
    if (row.lock_state === "decided") return refuse(409, "decided");
    if (!(await db.prepare(HOLD_STANDS).bind(set, row.id, event).first())) return refuse(409, "hold-changed");
    return row;
  };
  const row = await check();
  if (row instanceof Response) return row;
  const done = await commit(db, [
    roleGuard(db, member.fingerprint, set, ["chair"]),
    guard(
      db,
      `EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND state = 'open' AND lock_state <> 'decided') AND EXISTS (${HOLD_STANDS})`,
      set,
      row.id,
      set,
      row.id,
      event,
    ),
    db
      .prepare(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, recorder_fingerprint, recorder_name, recorded_date, target_event_id, created_at) SELECT set_id, id, status_id, 'hold-undone', ?, ?, ?, ?, ? FROM proposals WHERE set_id = ? AND id = ?",
      )
      .bind(member.fingerprint, member.name, date, event, now, set, row.id),
    bump(db, now),
    readVersion(db),
  ]);
  if (done.conflict) {
    if (!(await roleStill(db, member.fingerprint, set, ["chair"]))) return refuse(403, "forbidden");
    const again = await check();
    return again instanceof Response ? again : refuse(409, "conflict");
  }
  return created({ id: row.id, number, dataVersion: done.results.at(-1)?.results?.[0]?.["dataVersion"] });
}

/**
 * POST /api/proposal/<number>/hold-over {set, to, note, date?, expectedRev?}: the chair records that the committee put an open,
 * undecided proposal off to a day after `date` (SPEC §5, Held over). It decides nothing: status, lock and state stay as they are.
 */
export async function holdOver(ctx: Ctx, [numberText]: string[]): Promise<Response> {
  const { db, member, body, now } = ctx;
  const set = body["set"];
  const to = body["to"];
  const expectedRev = body["expectedRev"];
  const note = oneLine(body["note"], 500);
  const date = decisionDate(body["date"], now);
  if (date === undefined) return badDate();
  if (typeof set !== "string" || !SET_ID.test(set) || !isDate(to) || note === undefined || to <= date) return refuse(400, "bad-request");
  if (expectedRev !== undefined && (!Number.isSafeInteger(expectedRev) || (expectedRev as number) < 1)) return refuse(400, "bad-request");
  if (member.roles[set] !== "chair") return refuse(403, "forbidden");
  const check = async (): Promise<Response | Row> => {
    const row = await db
      .prepare(
        "SELECT id, parent_id, proposer_fingerprint, state, lock_state, status_id, current_rev FROM proposals WHERE set_id = ? AND number = ?",
      )
      .bind(set, Number(numberText))
      .first<Row>();
    if (!row) return refuse(404, "not-found");
    if (row.state !== "open") return refuse(409, "closed");
    if (row.lock_state === "decided") return refuse(409, "decided");
    // Reasons edited meanwhile are no change to what is put off.
    if (expectedRev !== undefined && expectedRev !== row.current_rev) {
      const same = await db
        .prepare(
          "SELECT 1 AS same FROM proposal_revisions a JOIN proposal_revisions b ON b.set_id = a.set_id AND b.proposal_id = a.proposal_id AND b.changes_json = a.changes_json AND b.blanks_json = a.blanks_json WHERE a.set_id = ? AND a.proposal_id = ? AND a.rev = ? AND b.rev = ?",
        )
        .bind(set, row.id, expectedRev, row.current_rev)
        .first<{ same: number }>();
      if (!same) return refuse(409, "stale-revision");
    }
    return row;
  };
  const row = await check();
  if (row instanceof Response) return row;
  const done = await commit(db, [
    roleGuard(db, member.fingerprint, set, ["chair"]),
    guard(
      db,
      "EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND state = 'open' AND lock_state <> 'decided' AND status_id = ? AND current_rev = ?)",
      set,
      row.id,
      row.status_id,
      row.current_rev,
    ),
    db
      .prepare(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, recorder_fingerprint, recorder_name, recorded_date, note, held_to, created_at) VALUES (?, ?, ?, 'held-over', ?, ?, ?, ?, ?, ?)",
      )
      .bind(set, row.id, row.status_id, member.fingerprint, member.name, date, note, to, now),
    bump(db, now),
    readVersion(db),
  ]);
  if (done.conflict) {
    if (!(await roleStill(db, member.fingerprint, set, ["chair"]))) return refuse(403, "forbidden");
    const again = await check();
    if (again instanceof Response) return again;
    // Another session changed the status this hold was read under: say so rather than a bare conflict.
    return refuse(409, again.status_id !== row.status_id ? "status-changed" : "conflict");
  }
  return created({ id: row.id, number: Number(numberText), dataVersion: done.results.at(-1)?.results?.[0]?.["dataVersion"] });
}

/**
 * POST /api/proposal/<number>/alternatives {set, expectedRev, alternatives}: the chair sets or clears which proposals this one is a
 * competing version of (SPEC §5, Alternatives) on an open, undecided item that is not a declared minority report. A new revision
 * (reason 'relate') copies the current one with only `alternatives_json` changed, so the wording and its revision history stay as they are.
 */
export async function relate(ctx: Ctx, [numberText]: string[]): Promise<Response> {
  const { db, member, body, now } = ctx;
  const set = body["set"];
  const expectedRev = body["expectedRev"];
  const alternatives = parseAlternatives(body["alternatives"]);
  if (typeof set !== "string" || !SET_ID.test(set) || !Number.isSafeInteger(expectedRev) || !alternatives)
    return refuse(400, "bad-request");
  if (member.roles[set] !== "chair") return refuse(403, "forbidden");
  const row = await db
    .prepare(
      "SELECT p.id, p.state, p.lock_state, p.current_rev, r.alternatives_json FROM proposals p JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev WHERE p.set_id = ? AND p.number = ?",
    )
    .bind(set, Number(numberText))
    .first<{ id: string; state: string; lock_state: string; current_rev: number; alternatives_json: string }>();
  if (!row) return refuse(404, "not-found");
  if (row.state !== "open") return refuse(409, "closed");
  if (row.lock_state === "decided") return refuse(409, "decided");
  if (row.current_rev !== expectedRev) return refuse(409, "stale-revision");
  // The same alternatives again (a resend, or Save with nothing changed) write nothing: no revision, no "Updated" mark.
  const sorted = (ids: string[]) => JSON.stringify([...ids].sort());
  const held = JSON.parse(row.alternatives_json) as string[];
  if (sorted(alternatives) === sorted(held)) {
    const version = await readVersion(db).first<{ dataVersion: number }>();
    return created({ id: row.id, number: Number(numberText), revision: row.current_rev, dataVersion: version?.dataVersion });
  }
  const refusal = await alternativesRefusal(db, set, alternatives, { self: row.id, held });
  if (refusal) return refusal;
  // Nor one it goes with (SPEC §5): the chair takes it out of the group first.
  const tied = goesWithOneOf(set, row.id, alternatives);
  if (await holds(db, tied)) return refuse(409, "goes-with");
  const next = row.current_rev + 1;
  const done = await commit(db, [
    roleGuard(db, member.fingerprint, set, ["chair"]),
    guard(
      db,
      `EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND current_rev = ? AND state = 'open' AND lock_state <> 'decided' AND ${NOT_DECLARED})`,
      set,
      row.id,
      row.current_rev,
    ),
    guard(db, `NOT ${tied[0]}`, ...tied[1]),
    db
      .prepare(
        "INSERT INTO proposal_revisions (set_id, proposal_id, rev, editor_fingerprint, editor_name, reason, title, sections_json, blanks_json, alternatives_json, condition_text, origin_text, report_number, changes_json, created_at) SELECT set_id, proposal_id, ?, ?, ?, 'relate', title, sections_json, blanks_json, ?, condition_text, origin_text, report_number, changes_json, ? FROM proposal_revisions WHERE set_id = ? AND proposal_id = ? AND rev = ?",
      )
      .bind(next, member.fingerprint, member.name, JSON.stringify(alternatives), now, set, row.id, row.current_rev),
    db.prepare("UPDATE proposals SET current_rev = ?, updated_at = ? WHERE set_id = ? AND id = ?").bind(next, now, set, row.id),
    bump(db, now),
    readVersion(db),
  ]);
  if (done.conflict) {
    if (!(await roleStill(db, member.fingerprint, set, ["chair"]))) return refuse(403, "forbidden");
    if (await holds(db, tied)) return refuse(409, "goes-with");
    return refuse(409, (await isDeclared(db, set, row.id)) ? "minority-report" : "conflict");
  }
  return created({
    id: row.id,
    number: Number(numberText),
    revision: next,
    dataVersion: done.results.at(-1)?.results?.[0]?.["dataVersion"],
  });
}
