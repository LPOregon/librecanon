// POST /api/status-group and POST /api/status-group/undo (SPEC §5, Several at once): one result for several proposals the committee decided
// together, each with its own event, and taking that result back. All of them or none: one read, one transaction.
import { deriveState, standingDecision, type EventKind, type StateEvent, type StatusConfig } from "../core/deriveState";
import { IN_ERROR, MAX_GROUP } from "../core/meeting";
import { recorders } from "../core/snapshot";
import { problems } from "./admin";
import type { D1, D1Statement } from "./d1";
import { CONSIDERING_BELOW } from "./lifecycle";
import { chainBases, type Change } from "./propose";
import { refuse } from "./read";
import { textAt } from "./rebase";
import { badDate, castIn, decisionDate, tallyOf } from "./status";
import { bump, commit, created, guard, isObj, oneLine, readVersion, roleGuard, roleStill, SET_ID, type Ctx } from "./writeKit";

const ATTEMPTS = 3;
const CHAIR = ["chair"] as const;
const bad = () => refuse(400, "bad-request");
/** Nothing is recorded; `ids` are the items that are no longer as the chair saw them. */
const changed = (ids: string[]) => problems(409, "group-changed", ids);

type Row = Record<string, unknown>;
type Rows = Array<{ results: Row[] }>;
/** `last`: its newest event. `shown`: the newest that could move a result, which a change of what it goes with cannot (SPEC §5, `newestOn`). */
type Held = { id: string; history: StateEvent[]; last: number; shown: number };

const DECLARED = "EXISTS (SELECT 1 FROM minority_reports m WHERE m.set_id = p.set_id AND m.proposal_id = p.id)";
const isNumber = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 1;

/** Each proposal's events, in order, and whether an amendment below it has its vote open. */
async function eventsOf(db: D1, set: string, ids: string[]): Promise<{ held: Held[]; pending: Set<string> }> {
  const results = (await db.batch([
    ...ids.map((id) =>
      db
        .prepare(
          "SELECT id, event_kind, status_id, reconsiders_event_id FROM status_events WHERE set_id = ? AND proposal_id = ? ORDER BY id",
        )
        .bind(set, id),
    ),
    ...ids.map((id) => db.prepare(CONSIDERING_BELOW).bind(set, id)),
  ])) as Rows;
  const held = ids.map((id, i): Held => {
    const history = results[i]!.results.map((e) => ({
      id: Number(e["id"]),
      kind: e["event_kind"] as EventKind,
      status: String(e["status_id"]),
      reconsiders: e["reconsiders_event_id"] as number | null,
    }));
    return { id, history, last: history.at(-1)?.id ?? 0, shown: history.findLast((e) => e.kind !== "goes-with")?.id ?? 0 };
  });
  return { held, pending: new Set(ids.filter((_, i) => results[ids.length + i]!.results.length)) };
}

/** What every row of either write stands on, asserted in its transaction: the chair's role, and the statuses it was judged by. */
const standsOn = (ctx: Ctx, set: string, configJson: string): D1Statement[] => [
  roleGuard(ctx.db, ctx.member.fingerprint, set, CHAIR),
  guard(
    ctx.db,
    "EXISTS (SELECT 1 FROM sets WHERE id = ? AND json_extract(config_json, '$.statuses') IS json_extract(?, '$.statuses'))",
    set,
    configJson,
  ),
];
/** Nothing of any kind has been recorded on it since it was read. */
const unmoved = (db: D1, set: string, h: Held): D1Statement =>
  guard(db, "(SELECT COALESCE(MAX(id), 0) FROM status_events WHERE set_id = ? AND proposal_id = ?) = ?", set, h.id, h.last);
const moves = (db: D1, set: string, id: string, next: { status: string; lock: string }, now: string): D1Statement =>
  db
    .prepare("UPDATE proposals SET status_id = ?, lock_state = ?, updated_at = ? WHERE set_id = ? AND id = ?")
    .bind(next.status, next.lock, now, set, id);

/** Runs `check` and its write; one that lost a race looks again, and is refused with the reason or goes through on what it finds. */
async function settle(ctx: Ctx, set: string, check: () => Promise<Response | { statements: D1Statement[]; body: Row }>): Promise<Response> {
  const { db, now, member } = ctx;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const checked = await check();
    if (checked instanceof Response) return checked;
    // No patch of the stored snapshot: it is left behind, and the next read assembles it (stored.ts).
    const done = await commit(db, [...checked.statements, bump(db, now), readVersion(db)]);
    if (!done.conflict) return created({ ...checked.body, dataVersion: done.results.at(-1)?.results?.[0]?.["dataVersion"] ?? null });
    if (!(await roleStill(db, member.fingerprint, set, CHAIR))) return refuse(403, "forbidden");
  }
  return refuse(409, "conflict");
}

/** POST /api/status-group {set, items: [{number, expectedRev, last}], status, date?, note?, tally? | withoutObjection | consensus}: the chair's, for top-level proposals. */
export async function statusGroup(ctx: Ctx): Promise<Response> {
  const { db, member, body, now } = ctx;
  const { set, items, status } = body;
  if (typeof set !== "string" || !SET_ID.test(set) || typeof status !== "string" || !SET_ID.test(status)) return bad();
  if (!Array.isArray(items) || items.length < 2 || items.length > MAX_GROUP) return bad();
  const isItem = (i: unknown) =>
    isObj(i) &&
    Object.keys(i).length === 3 &&
    isNumber(i["number"]) &&
    isNumber(i["expectedRev"]) &&
    (i["last"] === 0 || isNumber(i["last"]));
  if (!items.every(isItem)) return bad();
  const asked = items as Array<{ number: number; expectedRev: number; last: number }>;
  if (new Set(asked.map((i) => i.number)).size !== asked.length) return bad();
  const date = decisionDate(body["date"], now);
  if (date === undefined) return badDate();
  const note = body["note"] === undefined ? null : oneLine(body["note"], 500);
  const tally = body["tally"] === undefined ? undefined : tallyOf(body["tally"]);
  if (note === undefined || (body["tally"] !== undefined && !tally)) return bad();
  for (const k of ["withoutObjection", "consensus"]) if (body[k] !== undefined && typeof body[k] !== "boolean") return bad();
  const [consent, consensus] = [body["withoutObjection"] === true, body["consensus"] === true];
  if ([tally !== undefined, consent, consensus].filter(Boolean).length > 1) return bad();
  if (member.roles[set] !== "chair") return refuse(403, "forbidden");
  if (!castIn(tally, undefined) && !consent && !consensus) return refuse(400, "manner-required");

  return settle(ctx, set, async () => {
    const [configs, ...found] = (await db.batch([
      db.prepare("SELECT config_json FROM sets WHERE id = ?").bind(set),
      ...asked.map(({ number, expectedRev }) =>
        db
          .prepare(
            `SELECT p.id, p.parent_id, p.state, p.current_rev, (SELECT json_group_array(json_object('docId', json_extract(c.value, '$.docId'), 'baseSha', json_extract(c.value, '$.baseSha'))) FROM json_each(r.changes_json) c) AS written_on, ${DECLARED} AS declared,
  EXISTS (SELECT 1 FROM proposals c WHERE c.set_id = p.set_id AND c.parent_id = p.id AND c.state = 'folded') AS folded,
  (?3 <= p.current_rev AND NOT EXISTS (SELECT 1 FROM proposal_revisions x WHERE x.set_id = p.set_id AND x.proposal_id = p.id AND x.rev > ?3 AND x.rev <= p.current_rev AND x.reason NOT IN ('relate', 'title', 'condition'))) AS same
FROM proposals p JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev WHERE p.set_id = ?1 AND p.number = ?2`,
          )
          .bind(set, number, expectedRev),
      ),
    ])) as Rows;
    const configJson = configs?.results[0]?.["config_json"] as string | undefined;
    const rows = found.map((r) => r.results[0]);
    if (configJson === undefined || !rows.every((r) => r !== undefined)) return refuse(404, "not-found");
    const { statuses } = JSON.parse(configJson) as { statuses: StatusConfig[] };
    const def = statuses.find((s) => s.id === status && s.applies_to.includes("proposal"));
    if (def?.decided !== true) return refuse(400, "unknown-status");
    if (!recorders(def).includes("chair")) return refuse(403, "forbidden");
    // An amendment's result folds, and may reopen what it amends: it is never one of several (SPEC §5).
    if (rows.some((r) => r["parent_id"] !== null)) return bad();
    const ids = rows.map((r) => String(r["id"]));
    const { held, pending } = await eventsOf(db, set, ids);
    const moved = rows.filter(
      (r, i) =>
        r["state"] !== "open" ||
        r["same"] !== 1 ||
        // Anything recorded on it since: a hold, a vote closed, a result taken back.
        held[i]!.shown !== asked[i]!.last ||
        pending.has(ids[i]!) ||
        (def["in_package"] === true && r["declared"] === 1) ||
        deriveState(held[i]!.history, statuses, "proposal").lock === "decided",
    );
    if (moved.length) return changed(moved.map((r) => String(r["id"])));
    // A decision binds the wording as written: refused when the text a document was written on cannot be found (SPEC §5).
    const bases = await chainBases(db, set, null);
    const known = new Map<string, boolean>();
    const lost: string[] = [];
    for (const [i, r] of rows.entries())
      for (const c of JSON.parse(String(r["written_on"])) as Array<Pick<Change, "docId" | "baseSha">>) {
        if (bases.expected.get(c.docId) === c.baseSha) continue;
        const key = `${c.docId}/${c.baseSha}`;
        if (!known.has(key)) known.set(key, (await textAt(db, set, c.docId, c.baseSha, bases)) !== undefined);
        if (!known.get(key)) lost.push(ids[i]!);
      }
    if (lost.length) return problems(409, "base-unavailable", [...new Set(lost)]);

    return {
      statements: [
        ...standsOn(ctx, set, configJson),
        ...rows.flatMap((r, i) => [
          guard(
            db,
            "EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND state = 'open' AND parent_id IS NULL AND current_rev = ?)",
            set,
            ids[i],
            r["current_rev"],
          ),
          unmoved(db, set, held[i]!),
          guard(db, `NOT EXISTS (${CONSIDERING_BELOW})`, set, ids[i]),
          ...(def["in_package"] === true
            ? [guard(db, "NOT EXISTS (SELECT 1 FROM minority_reports WHERE set_id = ? AND proposal_id = ?)", set, ids[i])]
            : []),
        ]),
        ...rows.flatMap((r, i) => {
          const { history, last } = held[i]!;
          const next = deriveState([...history, { id: last + 1, kind: "status", status, reconsiders: null }], statuses, "proposal");
          return [
            db
              .prepare(
                "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, recorder_fingerprint, recorder_name, recorded_date, note, tally_json, without_objection, consensus, as_amended, group_event_id, created_at) VALUES (?, ?, ?, 'status', ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT MAX(id) FROM status_events WHERE set_id = ? AND proposal_id = ? AND id > ?), ?)",
              )
              .bind(
                set,
                ids[i],
                status,
                r["current_rev"],
                member.fingerprint,
                member.name,
                date,
                note,
                tally ? JSON.stringify(tally) : null,
                consent ? 1 : 0,
                consensus ? 1 : 0,
                r["folded"],
                // The first of them, added a moment ago in this transaction; on the first itself, none yet.
                set,
                ids[0],
                held[0]!.last,
                now,
              ),
            moves(db, set, ids[i]!, next, now),
          ];
        }),
      ],
      body: { status },
    };
  });
}

/** POST /api/status-group/undo {set, group, date?}: reopens every result of the group as recorded in error, while all of them stand. `group` is its first event. */
export async function undoGroup(ctx: Ctx): Promise<Response> {
  const { db, member, body, now } = ctx;
  const { set, group } = body;
  if (typeof set !== "string" || !SET_ID.test(set) || !isNumber(group)) return bad();
  const date = decisionDate(body["date"], now);
  if (date === undefined) return badDate();
  if (member.roles[set] !== "chair") return refuse(403, "forbidden");

  return settle(ctx, set, async () => {
    const [configs, events] = (await db.batch([
      db.prepare("SELECT config_json FROM sets WHERE id = ?").bind(set),
      // Written in one transaction, so their ids run on from the first: a range of the key, not a search of the table.
      db
        .prepare(
          "SELECT e.id, e.proposal_id, e.status_id, p.state FROM status_events e JOIN proposals p ON p.set_id = e.set_id AND p.id = e.proposal_id WHERE e.id >= ?2 AND e.id < ?2 + ?3 AND e.set_id = ?1 AND (e.id = ?2 OR e.group_event_id = ?2) ORDER BY e.id",
        )
        .bind(set, group, MAX_GROUP),
    ])) as Rows;
    const configJson = configs?.results[0]?.["config_json"] as string | undefined;
    if (configJson === undefined) return refuse(404, "not-found");
    const results = events!.results;
    if (results.length < 2 || results[0]!["id"] !== group) return refuse(400, "unknown-event");
    const { statuses } = JSON.parse(configJson) as { statuses: StatusConfig[] };
    const { held } = await eventsOf(
      db,
      set,
      results.map((e) => String(e["proposal_id"])),
    );
    const moved = results.filter((e, i) => e["state"] !== "open" || standingDecision(held[i]!.history, statuses, "proposal") !== e["id"]);
    if (moved.length) return changed(moved.map((e) => String(e["proposal_id"])));
    const reopened = results.map((e, i) => {
      const { history, last } = held[i]!;
      const back = { id: last + 1, kind: "status" as const, status: String(e["status_id"]), reconsiders: Number(e["id"]) };
      return deriveState([...history, back], statuses, "proposal");
    });
    return {
      statements: [
        ...standsOn(ctx, set, configJson),
        ...held.flatMap((h) => [
          guard(db, "EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND state = 'open')", set, h.id),
          unmoved(db, set, h),
        ]),
        ...results.flatMap((e, i) => {
          const { id } = held[i]!;
          return [
            db
              .prepare(
                "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, recorder_fingerprint, recorder_name, recorded_date, note, reconsiders_event_id, created_at) VALUES (?, ?, ?, 'status', ?, ?, ?, ?, ?, ?)",
              )
              .bind(set, id, e["status_id"], member.fingerprint, member.name, date, IN_ERROR, e["id"], now),
            moves(db, set, id, reopened[i]!, now),
          ];
        }),
      ],
      body: { status: reopened[0]!.status },
    };
  });
}
