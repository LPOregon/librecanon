// Goes with (SPEC §5): the proposals the committee takes together. A group is the proposals of a set that share `group_id`, and every
// change of one writes a `goes-with` event on each proposal whose companions it changed. The app evaluates nothing from it.
import { MAX_TIED, goesWithNote } from "../core/goesWith";
import { PROPOSAL_ID } from "../core/ids";
import type { D1, D1Statement } from "./d1";
import { refuse } from "./read";
import { decisionDate } from "./status";
import { MAY, SET_ID, bump, commit, created, guard, mayDo, readVersion, roleGuard, roleStill, type Ctx, type Member } from "./writeKit";

/**
 * Every row the rules of a group are judged on, as one string: proposal ?2 (by number), the one named ?3 (by id; null for none) and
 * everyone in either's group, in number order. A batch asks for it again and fails unless it is the very same, which covers membership,
 * authors, states, competing versions, declarations and the last change at once.
 */
const ROWS = `SELECT json_group_array(json_array(id, number, parent_id, state, status_id, group_id, proposer_fingerprint, alternatives_json, declared, tie)) AS rows FROM (
  SELECT p.id, p.number, p.parent_id, p.state, p.status_id, p.group_id, p.proposer_fingerprint, r.alternatives_json,
    EXISTS (SELECT 1 FROM minority_reports m WHERE m.set_id = p.set_id AND m.proposal_id = p.id) AS declared,
    (SELECT COALESCE(MAX(e.id), 0) FROM status_events e WHERE e.set_id = p.set_id AND e.proposal_id = p.id AND e.event_kind = 'goes-with') AS tie
  FROM proposals p JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev
  WHERE p.set_id = ?1 AND p.number IS NOT NULL AND (p.number = ?2 OR p.id = ?3 OR p.group_id IN (SELECT group_id FROM proposals WHERE set_id = ?1 AND (number = ?2 OR id = ?3)))
  ORDER BY p.number)`;

export type Tied = {
  id: string;
  number: number;
  parentId: string | null;
  state: string;
  statusId: string;
  group: number | null;
  fingerprint: string | null;
  alternatives: string[];
  declared: boolean;
  /** Its newest `goes-with` event, 0 for none. */
  tie: number;
};

/** The read of `ROWS`, for a handler that batches it with its other reads. */
export const groupRead = (db: D1, set: string, number: number, add: string | null = null): D1Statement =>
  db.prepare(ROWS).bind(set, number, add);
/** What `groupRead` answered, and the string its guard holds it to. */
export function groupRows(row: Record<string, unknown> | null | undefined): { text: string; rows: Tied[] } {
  const text = String(row?.["rows"] ?? "[]");
  const rows = (JSON.parse(text) as unknown[][]).map(
    ([id, number, parentId, state, statusId, group, fingerprint, alternatives, declared, tie]) =>
      ({
        id,
        number,
        parentId,
        state,
        statusId,
        group,
        fingerprint,
        alternatives: JSON.parse(alternatives as string) as string[],
        declared: declared === 1,
        tie,
      }) as Tied,
  );
  return { text, rows };
}
/** Fails the batch unless `groupRead` would still answer `text`. */
export const groupGuard = (db: D1, set: string, number: number, add: string | null, text: string): D1Statement =>
  guard(db, `(${ROWS}) = ?4`, set, number, add, text);

/** A proposal whose companions a write changes: who it goes with afterwards, and before. */
type Change = { row: Tied; now: string[]; before: string[] };

const others = (rows: readonly Tied[], row: Tied): string[] => rows.filter((r) => r !== row).map((r) => r.id);

const historyRows = (db: D1, set: string, changes: Change[], member: Member, now: string): D1Statement[] =>
  changes.map((c) =>
    db
      .prepare(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, recorder_fingerprint, recorder_name, recorded_date, note, created_at) VALUES (?, ?, ?, 'goes-with', ?, ?, ?, ?, ?)",
      )
      .bind(
        set,
        c.row.id,
        c.row.statusId,
        member.fingerprint,
        member.name,
        decisionDate(undefined, now)!, // always a day: none was sent
        goesWithNote(c.now, c.before),
        now,
      ),
  );

/**
 * `leaver` out of its group `group` (itself among them, in number order), for the caller's batch: a group left with one is no group, and
 * every proposal it changed has it in its history. Used here and by declaring a minority report (reports.ts).
 */
export function leaving(db: D1, set: string, group: readonly Tied[], leaver: Tied, member: Member, now: string): D1Statement[] {
  const left = group.filter((r) => r !== leaver);
  return [
    db
      .prepare(
        "UPDATE proposals SET group_id = CASE WHEN id = ? OR ? THEN NULL ELSE group_id END, updated_at = ? WHERE set_id = ? AND id IN (SELECT value FROM json_each(?))",
      )
      .bind(leaver.id, left.length === 1 ? 1 : 0, now, set, JSON.stringify(group.map((r) => r.id))),
    ...historyRows(
      db,
      set,
      group.map((row) => ({ row, before: others(group, row), now: row === leaver || left.length === 1 ? [] : others(left, row) })),
      member,
      now,
    ),
  ];
}

/** `p` and `q` and everyone in either's group, `union` (in number order), become one group: `p`'s number, else `q`'s, else a new one. */
function joining(db: D1, set: string, union: readonly Tied[], p: Tied, q: Tied, member: Member, now: string): D1Statement[] {
  const before = (row: Tied) =>
    others(
      union.filter((r) => r === row || (row.group !== null && r.group === row.group)),
      row,
    );
  return [
    db
      .prepare(
        "UPDATE proposals SET group_id = COALESCE(?, ?, (SELECT COALESCE(MAX(group_id), 0) + 1 FROM proposals)), updated_at = ? WHERE set_id = ? AND id = ?",
      )
      .bind(p.group, q.group, now, set, p.id),
    db
      .prepare(
        "UPDATE proposals SET group_id = (SELECT group_id FROM proposals WHERE set_id = ?1 AND id = ?2), updated_at = ?3 WHERE set_id = ?1 AND id IN (SELECT value FROM json_each(?4))",
      )
      .bind(set, p.id, now, JSON.stringify(others(union, p))),
    ...historyRows(
      db,
      set,
      union.map((row) => ({ row, before: before(row), now: others(union, row) })),
      member,
      now,
    ),
  ];
}

const ATTEMPTS = 3;

type Plan = { text: string; roles: readonly string[]; statements: D1Statement[]; goesWith: string[]; id: string };

/**
 * POST /api/proposal/<n>/goes-with {set, add: id, seen} to tie <n> and `add` (and what each already goes with), or {set, remove: true,
 * seen} to take <n> out of its group. The set's chair, the author of <n> and, to tie, the author of `add`. `seen` is the newest
 * `goes-with` event the sender saw on the two, 0 for none: a group changed since is `tie-changed`, never changed unseen. What is asked
 * for and already so is answered as done and writes nothing (a resend after a lost answer, a second tab).
 */
export async function goesWith(ctx: Ctx, [numberText]: string[]): Promise<Response> {
  const { db, member, body, now } = ctx;
  const { set, add, remove, seen } = body;
  if (
    typeof set !== "string" ||
    !SET_ID.test(set) ||
    (add === undefined) === (remove === undefined) ||
    (add !== undefined && (typeof add !== "string" || !PROPOSAL_ID.test(add))) ||
    (remove !== undefined && remove !== true) ||
    !Number.isSafeInteger(seen) ||
    (seen as number) < 0
  )
    return refuse(400, "bad-request");
  if (!mayDo(member, set, "propose")) return refuse(403, "forbidden");
  const number = Number(numberText);
  const partner = typeof add === "string" ? add : null;
  const done201 = async (id: string, goesWith: string[]) => {
    const version = await readVersion(db).first<{ dataVersion: number }>();
    return created({ id, number, goesWith, dataVersion: version?.dataVersion });
  };

  const check = async (): Promise<Response | Plan> => {
    const { text, rows } = groupRows(await groupRead(db, set, number, partner).first());
    const p = rows.find((r) => r.number === number);
    const q = partner === null ? null : rows.find((r) => r.id === partner);
    // Only filed proposals are among the rows; an unfiled idea's id was refused above as malformed, whether or not there is one.
    if (!p || q === undefined) return refuse(404, "not-found");
    if (p === q) return refuse(400, "bad-request");
    const author = p.fingerprint === member.fingerprint || q?.fingerprint === member.fingerprint;
    if (!author && member.roles[set] !== "chair") return refuse(403, "forbidden");
    const groupOf = (x: Tied) => (x.group === null ? [x] : rows.filter((r) => r.group === x.group));
    const mine = groupOf(p);
    if (q ? p.group !== null && q.group === p.group : p.group === null) return done201(p.id, others(mine, p));
    // Nothing of a closed cycle changes. One named that goes with nothing is judged below.
    if ([...mine, ...(q && q.group !== null ? groupOf(q) : [])].some((r) => r.state === "cycle-closed")) return refuse(409, "closed");
    if (q) {
      if (p.state !== "open") return refuse(409, "closed");
      if (p.parentId !== null || p.declared || q.state !== "open" || q.parentId !== null || q.declared) return refuse(409, "bad-tie");
    }
    if (Math.max(p.tie, q?.tie ?? 0) !== seen) return refuse(409, "tie-changed");
    // With a partner, the rows are the two groups and nothing else.
    if (q) {
      if (rows.length > MAX_TIED) return refuse(409, "group-full");
      const ids = new Set(rows.map((r) => r.id));
      if (rows.some((r) => r.alternatives.some((a) => a !== r.id && ids.has(a)))) return refuse(409, "competing-tie");
    }
    return {
      text,
      // The right rests on authorship where there is one, which the role to propose carries; otherwise on the chair.
      roles: author ? MAY.propose : ["chair"],
      statements: q ? joining(db, set, rows, p, q, member, now) : leaving(db, set, mine, p, member, now),
      goesWith: q ? others(rows, p) : [],
      id: p.id,
    };
  };

  // A lost race is judged again from what stands now: `seen` still holds it to the groups the sender saw, so only what is nothing to a
  // group (a status recorded on one of them, say) goes through the second time.
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const plan = await check();
    if (plan instanceof Response) return plan;
    const done = await commit(db, [
      roleGuard(db, member.fingerprint, set, plan.roles),
      groupGuard(db, set, number, partner, plan.text),
      ...plan.statements,
      bump(db, now),
      readVersion(db),
    ]);
    if (!done.conflict)
      return created({ id: plan.id, number, goesWith: plan.goesWith, dataVersion: done.results.at(-1)?.results?.[0]?.["dataVersion"] });
    if (!(await roleStill(db, member.fingerprint, set, plan.roles))) return refuse(403, "forbidden");
  }
  return refuse(409, "conflict");
}

/**
 * Does proposal `id` go with one of `ids`? The two cannot then be competing versions of each other (SPEC §5), so a write naming one is
 * refused `goes-with`: asked before it, and again by its batch.
 */
export const goesWithOneOf = (set: string, id: string, ids: readonly string[]): [string, unknown[]] => [
  "EXISTS (SELECT 1 FROM proposals s JOIN proposals m ON m.set_id = s.set_id AND m.group_id = s.group_id WHERE s.set_id = ? AND s.id = ? AND m.id <> s.id AND m.id IN (SELECT value FROM json_each(?)))",
  [set, id, JSON.stringify(ids)],
];
