// POST /api/proposal/<n>/placement and /api/proposal/<n>/correction (SPEC.md §5, Status and committee decisions: placement votes and clerical corrections; §8): the set's chair
// records a vote that moves a standing recommendation within the report (main report, if time permits, or removed), or corrects a miscopied
// count. Neither is a decision: status and lock stay where they are, and the original row is never touched. A placement names the decision
// it moves, a correction the event whose count it fixes. Both are judged against what the chair saw and fail whole when something landed since.
import { deriveState, standingDecision, type EventKind, type StateEvent, type StatusConfig } from "../core/deriveState";
import type { TemplateEntry } from "../core/snapshot";
import type { D1 } from "./d1";
import { refuse } from "./read";
import { badDate, castIn, countedOf, decisionDate, rollOf, rosterNames, tallyOf, type Roll, type Tally } from "./status";
import { commitStored, placementPatch } from "./stored";
import { bump, commit, created, guard, oneLine, readVersion, roleGuard, roleStill, SET_ID, type Ctx } from "./writeKit";

const bad = () => refuse(400, "bad-request");
const PLACEMENTS = ["primary", "reserve", "cut"];
const isId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
export type Event = {
  id: number;
  event_kind: string;
  status_id: string;
  bound_rev: number | null;
  reconsiders_event_id: number | null;
  target_event_id: number | null;
  tally_json: string | null;
  roll_json: string | null;
};
type Manner = { tally?: Tally; roll?: Roll; withoutObjection: boolean; consensus: boolean };

/** A vote's manner as `status.ts` takes it: a count or a roll (the roll's own count wins), general consent, or a reported consensus, never two. Undefined when malformed. */
function mannerOf(b: Record<string, unknown>): Manner | undefined {
  const tally = b["tally"] === undefined ? undefined : tallyOf(b["tally"]);
  const roll = b["roll"] === undefined ? undefined : rollOf(b["roll"]);
  if ((b["tally"] !== undefined && !tally) || (b["roll"] !== undefined && !roll)) return undefined;
  for (const k of ["withoutObjection", "consensus"]) if (b[k] !== undefined && typeof b[k] !== "boolean") return undefined;
  const withoutObjection = b["withoutObjection"] === true;
  const consensus = b["consensus"] === true;
  if ([tally || roll, withoutObjection, consensus].filter(Boolean).length > 1) return undefined;
  return { ...(tally && { tally }), ...(roll && { roll }), withoutObjection, consensus };
}

/** The set's statuses and report template, and the proposal by number, or a refusal. */
export async function proposalOf(ctx: { db: D1 }, set: string, number: number) {
  const setRow = await ctx.db.prepare("SELECT config_json FROM sets WHERE id = ?").bind(set).first<{ config_json: string }>();
  const row = setRow
    ? await ctx.db
        .prepare("SELECT id, parent_id, state, status_id, current_rev FROM proposals WHERE set_id = ? AND number = ?")
        .bind(set, number)
        .first<{ id: string; parent_id: string | null; state: string; status_id: string; current_rev: number }>()
    : null;
  if (!setRow || !row) return refuse(404, "not-found");
  try {
    const config = JSON.parse(setRow.config_json) as { statuses: StatusConfig[]; template?: TemplateEntry[] };
    return { row, statuses: config.statuses, template: config.template ?? [], configJson: setRow.config_json };
  } catch {
    return refuse(500, "bad-config");
  }
}

export const eventsOf = async (ctx: { db: D1 }, set: string, id: string): Promise<Event[]> =>
  (
    await ctx.db
      .prepare(
        "SELECT id, event_kind, status_id, bound_rev, reconsiders_event_id, target_event_id, tally_json, roll_json FROM status_events WHERE set_id = ? AND proposal_id = ? ORDER BY id",
      )
      .bind(set, id)
      .all<Event>()
  ).results;

/** POST /api/proposal/<n>/placement {set, decision, expectedRev, expected, question, placement, carried, date?, ballot?, note?, tally? | roll? | withoutObjection | consensus}. */
export async function placement(ctx: Ctx, [numberText]: string[]): Promise<Response> {
  const { db, member, body, now } = ctx;
  const { set, decision: expectedDecision, expectedRev, expected, carried } = body;
  const question = oneLine(body["question"], 500);
  const ballot = body["ballot"] === undefined ? undefined : oneLine(body["ballot"], 200);
  const note = body["note"] === undefined ? undefined : oneLine(body["note"], 500);
  const date = decisionDate(body["date"], now);
  const manner = mannerOf(body);
  if (
    typeof set !== "string" ||
    !SET_ID.test(set) ||
    !isId(expectedDecision) ||
    expectedDecision < 1 ||
    !Number.isSafeInteger(expectedRev) ||
    (expectedRev as number) < 1 ||
    !isId(expected) ||
    question === undefined ||
    !PLACEMENTS.includes(body["placement"] as string) ||
    typeof carried !== "boolean" ||
    date === undefined ||
    !manner ||
    (body["ballot"] !== undefined && ballot === undefined) ||
    (body["note"] !== undefined && note === undefined)
  )
    return date === undefined ? badDate() : bad();
  if (member.roles[set] !== "chair") return refuse(403, "forbidden");
  const number = Number(numberText);

  const check = async () => {
    const found = await proposalOf(ctx, set, number);
    if (found instanceof Response) return found;
    const { row, statuses, configJson } = found;
    if (row.state !== "open") return refuse(409, "closed");
    if (row.parent_id !== null) return bad(); // an amendment is placed with the proposal it amends
    // The last read before the commit: the guards below hold the transaction to it.
    const events = await eventsOf(ctx, set, row.id);
    const history: StateEvent[] = events.map((e) => ({
      id: e.id,
      kind: e.event_kind as EventKind,
      status: e.status_id,
      reconsiders: e.reconsiders_event_id,
    }));
    const standing = standingDecision(history, statuses, "proposal");
    const decision = events.find((e) => e.id === standing);
    // A status only later configured as decided bound no wording, so there is no decided wording to place.
    if (!decision || decision.bound_rev === null) return refuse(409, "not-decided");
    // The decision the chair saw: a reconsideration and a fresh recommendation on the same wording, with no placement yet, look the same otherwise.
    if (decision.id !== expectedDecision) return refuse(409, "stale-decision");
    // A placement moves a recommendation within the report; whether the committee recommends an item at all is a decision (Reconsider, then decide).
    if (statuses.find((s) => s.id === decision.status_id)?.["in_package"] !== true) return refuse(409, "not-in-package");
    if (expectedRev !== row.current_rev) return refuse(409, "stale-revision");
    const latest = events
      .filter((e) => e.event_kind === "placement" && e.target_event_id === standing)
      .reduce((m, e) => Math.max(m, e.id), 0);
    if (expected !== latest) return refuse(409, "stale-placement");
    if (!castIn(manner.tally, manner.roll) && !manner.withoutObjection && !manner.consensus) return refuse(400, "manner-required");
    if (manner.roll) {
      const roster = await rosterNames(db, set);
      if (manner.roll.some((r) => !roster.includes(r.member))) return refuse(400, "unknown-member");
    }
    return {
      row,
      configJson,
      standing: decision.id,
      // Not the current revision: an Update may have placed the decided wording on a newer text since (SPEC §5).
      boundRev: decision.bound_rev,
      status: deriveState(history, statuses, "proposal").status,
      lastEvent: events.reduce((m, e) => Math.max(m, e.id), 0),
    };
  };

  const checked = await check();
  if (checked instanceof Response) return checked;
  const { row, configJson, standing, boundRev, status, lastEvent } = checked;
  const counted = countedOf(manner.tally, manner.roll);
  const event = {
    event_kind: "placement",
    bound_rev: boundRev,
    recorder_name: member.name,
    recorded_date: date,
    note: note ?? null,
    ballot: ballot ?? null,
    tally_json: counted ? JSON.stringify(counted) : null,
    roll_json: manner.roll ? JSON.stringify(manner.roll) : null,
    without_objection: manner.withoutObjection ? 1 : 0,
    consensus: manner.consensus ? 1 : 0,
    target_event_id: standing,
    placement: body["placement"],
    carried: carried ? 1 : 0,
    question,
    created_at: now,
  };
  const record = db
    .prepare(
      "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, recorder_fingerprint, recorder_name, recorded_date, note, ballot, tally_json, roll_json, without_objection, consensus, target_event_id, placement, carried, question, created_at) VALUES (?, ?, ?, 'placement', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      set,
      row.id,
      status,
      event.bound_rev,
      member.fingerprint,
      event.recorder_name,
      event.recorded_date,
      event.note,
      event.ballot,
      event.tally_json,
      event.roll_json,
      event.without_objection,
      event.consensus,
      event.target_event_id,
      event.placement,
      event.carried,
      event.question,
      event.created_at,
    );
  const statements = [
    roleGuard(db, member.fingerprint, set, ["chair"]),
    guard(
      db,
      "EXISTS (SELECT 1 FROM sets WHERE id = ? AND json_extract(config_json, '$.statuses') IS json_extract(?, '$.statuses'))",
      set,
      configJson,
    ), // the statuses it was judged by; other settings may change
    guard(
      db,
      "EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND state = 'open' AND lock_state = 'decided' AND current_rev = ?)",
      set,
      row.id,
      row.current_rev,
    ),
    // No event of any kind has landed since: no other placement, and no reconsideration of the decision it moves.
    guard(db, "(SELECT COALESCE(MAX(id), 0) FROM status_events WHERE set_id = ? AND proposal_id = ?) = ?", set, row.id, lastEvent),
    record,
    bump(db, now),
    readVersion(db),
  ];
  const done = await commitStored(ctx, statements, placementPatch(ctx, set, row.id, event));
  if (done.conflict) {
    if (!(await roleStill(db, member.fingerprint, set, ["chair"]))) return refuse(403, "forbidden");
    const again = await check();
    return again instanceof Response ? again : refuse(409, "conflict");
  }
  const n = done.results.length;
  return created({
    id: row.id,
    number,
    event: done.results[statements.indexOf(record)]?.meta?.last_row_id ?? null,
    dataVersion: done.results[n - 1]?.results?.[0]?.["dataVersion"],
  });
}

/**
 * Whether a correction would leave the record as it is: the same counts, and, when it sends a roll, the same votes by member (in any order)
 * on a record that has a roll. A tally equal to a roll's count is no change either: it would only lose the names.
 */
function unchanged(now: Pick<Event, "tally_json" | "roll_json">, tally: Tally, roll: Roll | undefined): boolean {
  const had = now.tally_json === null ? undefined : (JSON.parse(now.tally_json) as Tally);
  if (!had || had.yes !== tally.yes || had.no !== tally.no || had.abstain !== tally.abstain) return false;
  if (!roll) return true;
  if (now.roll_json === null) return false;
  // Absent is no vote: a roll prefilled with a member who joined later, as absent, is the same record.
  const present = (list: Roll) => new Map(list.filter((r) => r.vote !== "absent").map((r) => [r.member, r.vote]));
  const before = present(JSON.parse(now.roll_json) as Roll);
  const after = present(roll);
  return before.size === after.size && [...after].every(([member, vote]) => before.get(member) === vote);
}

/** POST /api/proposal/<n>/correction {set, corrects, expected, tally? | roll?, reason, source, date?}. */
export async function correction(ctx: Ctx, [numberText]: string[]): Promise<Response> {
  const { db, member, body, now } = ctx;
  const { set, corrects, expected } = body;
  const reason = oneLine(body["reason"], 500);
  const source = oneLine(body["source"], 200);
  const date = decisionDate(body["date"], now);
  const tally = body["tally"] === undefined ? undefined : tallyOf(body["tally"]);
  const roll = body["roll"] === undefined ? undefined : rollOf(body["roll"]);
  if (
    typeof set !== "string" ||
    !SET_ID.test(set) ||
    !isId(corrects) ||
    corrects < 1 ||
    !isId(expected) ||
    reason === undefined ||
    source === undefined ||
    date === undefined ||
    (body["tally"] !== undefined && !tally) ||
    (body["roll"] !== undefined && !roll) ||
    (!tally && !roll)
  )
    return date === undefined ? badDate() : bad();
  if (member.roles[set] !== "chair") return refuse(403, "forbidden");
  const number = Number(numberText);
  const counted = countedOf(tally, roll)!;

  const check = async () => {
    const found = await proposalOf(ctx, set, number);
    if (found instanceof Response) return found;
    const events = await eventsOf(ctx, set, found.row.id);
    const target = events.find((e) => e.id === corrects);
    if (!target) return refuse(404, "not-found"); // another proposal's event looks the same as none
    // A count recorded on a status or a placement vote; a record by consent or consensus, or one with no count, has none to correct.
    if (!(target.event_kind === "status" || target.event_kind === "placement") || (target.tally_json === null && target.roll_json === null))
      return refuse(409, "nothing-to-correct");
    const corrections = events.filter((e) => e.event_kind === "correction" && e.target_event_id === corrects);
    const latest = corrections.at(-1);
    if (expected !== (latest?.id ?? 0)) return refuse(409, "stale-correction");
    if (unchanged(latest ?? target, counted, roll)) return refuse(409, "count-unchanged");
    if (!castIn(tally, roll)) return refuse(400, "votes-required"); // a correction is always a count: consent and consensus are not open to it
    if (roll) {
      const roster = await rosterNames(db, set);
      if (roll.some((r) => !roster.includes(r.member))) return refuse(400, "unknown-member");
    }
    return { row: found.row, target };
  };

  const checked = await check();
  if (checked instanceof Response) return checked;
  const { row, target } = checked;
  const record = db
    .prepare(
      "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, recorder_fingerprint, recorder_name, recorded_date, note, ballot, tally_json, roll_json, target_event_id, created_at) VALUES (?, ?, ?, 'correction', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      set,
      row.id,
      target.status_id,
      member.fingerprint,
      member.name,
      date,
      reason,
      source,
      JSON.stringify(counted),
      roll ? JSON.stringify(roll) : null,
      corrects,
      now,
    );
  const statements = [
    roleGuard(db, member.fingerprint, set, ["chair"]),
    // The correction the chair saw is still the latest: a second tab, a double click or a lost response cannot record it twice.
    guard(
      db,
      "(SELECT COALESCE(MAX(id), 0) FROM status_events WHERE target_event_id = ? AND event_kind = 'correction') = ?",
      corrects,
      expected,
    ),
    record,
    bump(db, now),
    readVersion(db),
  ];
  const done = await commit(db, statements);
  if (done.conflict) {
    if (!(await roleStill(db, member.fingerprint, set, ["chair"]))) return refuse(403, "forbidden");
    const again = await check();
    return again instanceof Response ? again : refuse(409, "conflict");
  }
  const n = done.results.length;
  return created({
    id: row.id,
    number,
    event: done.results[statements.indexOf(record)]?.meta?.last_row_id ?? null,
    dataVersion: done.results[n - 1]?.results?.[0]?.["dataVersion"],
  });
}
