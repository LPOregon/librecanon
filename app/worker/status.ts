// POST /api/status (SPEC.md §5 Status and committee decisions, Formal consideration; §9 Status): records a status, a decision,
// a formal consideration or its release, or a reconsideration. One transaction. The state the event is judged against is
// derived (core/deriveState) from the proposal's events, and the transaction asserts that no event, revision or closure has
// landed since: a write that lost a race fails whole, then looks again and is either refused with its reason or retried.
import { deriveState, standingDecision, type Derived, type EventKind, type StateEvent, type StatusConfig } from "../core/deriveState";
import { recorders } from "../core/snapshot";
import { isStoredName } from "../core/members";
import { isDate } from "../core/setConfig";
import { chainBases, MAX_CHAIN, type Change } from "./propose";
import { textAt } from "./rebase";
import { CONSIDERING_BELOW } from "./lifecycle";
import { refuse } from "./read";
import type { D1 } from "./d1";
import { commitStored, statusPatch, type Recorded } from "./stored";
import { bump, created, guard, isObj, mayDo, oneLine, readVersion, roleGuard, roleStill, sameWording, SET_ID, type Ctx } from "./writeKit";

export { isDate };

export type Tally = { yes: number; no: number; abstain: number };
export type Roll = Array<{ member: string; vote: string }>;
type Req = {
  set: string;
  number: number;
  event: "status" | "consider" | "return_to_drafting";
  status?: string;
  reconsiders?: number;
  note?: string;
  ballot?: string;
  date: string;
  tally?: Tally;
  roll?: Roll;
  withoutObjection: boolean;
  consensus: boolean;
  asAmended?: boolean;
  expectedRev?: number;
  reopens?: number[];
  /** On a release: the event that opened the vote, or last agreed wording in it, as the chair saw it. */
  opening?: number;
};
type Row = { id: string; parent_id: string | null; state: string; current_rev: number };

const VOTES = ["yes", "no", "abstain", "absent"];
const MAX_ROLL = 200;
const MAX_TALLY = 10_000; // votes in one count: more than any committee or convention body has
const EARLIEST = "2000-01-01"; // a decision date before this is a typing slip
const ATTEMPTS = 5; // each round of simultaneous recorders lets one win; the rest look again. A committee is small.
const bad = () => refuse(400, "bad-request");

export const tallyOf = (v: unknown): Tally | undefined => {
  if (!isObj(v) || Object.keys(v).length !== 3) return undefined;
  const { yes, no, abstain } = v;
  return [yes, no, abstain].every((n) => Number.isSafeInteger(n) && (n as number) >= 0 && (n as number) <= MAX_TALLY)
    ? { yes: yes as number, no: no as number, abstain: abstain as number }
    : undefined;
};
export const rollOf = (v: unknown): Roll | undefined => {
  if (!Array.isArray(v) || v.length < 1 || v.length > MAX_ROLL) return undefined;
  const roll: Roll = [];
  for (const r of v) {
    if (
      !isObj(r) ||
      Object.keys(r).length !== 2 ||
      typeof r["member"] !== "string" ||
      !isStoredName(r["member"]) ||
      typeof r["vote"] !== "string" ||
      !VOTES.includes(r["vote"]) ||
      roll.some((x) => x.member === r["member"])
    )
      return undefined;
    roll.push({ member: r["member"], vote: r["vote"] });
  }
  return roll;
};

/** The roster for a roll call: the set's member and chair rows (SPEC §10). */
export const rosterNames = async (db: D1, set: string): Promise<string[]> =>
  (
    await db
      .prepare(
        "SELECT m.name FROM members m JOIN member_roles r ON r.fingerprint = m.fingerprint WHERE r.set_id = ? AND r.role IN ('member', 'chair')",
      )
      .bind(set)
      .all<{ name: string }>()
  ).results.map((r) => r.name);
/** The count a vote records: a roll's own count wins over a tally sent with it. */
export const countedOf = (tally: Tally | undefined, roll: Roll | undefined): Tally | undefined =>
  roll
    ? {
        yes: roll.filter((r) => r.vote === "yes").length,
        no: roll.filter((r) => r.vote === "no").length,
        abstain: roll.filter((r) => r.vote === "abstain").length,
      }
    : tally;
/** Were any votes cast? Every count zero, or a roll of only `absent`, is no vote. */
export const castIn = (tally: Tally | undefined, roll: Roll | undefined): boolean =>
  roll ? roll.some((r) => r.vote !== "absent") : tally ? tally.yes + tally.no + tally.abstain > 0 : false;

/** The date a recorder gives for what the committee did: today when absent, and a day ahead of the Worker's UTC day at most (time zones west of it). Undefined when malformed. */
export function decisionDate(value: unknown, now: string): string | undefined {
  if (value === undefined) return now.slice(0, 10);
  const tomorrow = new Date(Date.parse(`${now.slice(0, 10)}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  return isDate(value) && value <= tomorrow && value >= EARLIEST ? value : undefined;
}

/** The instance's day as the caller's browser sends it: the Worker's, the day before or the day after; the Worker's when absent. */
export function callerDay(value: unknown, now: string): string | undefined {
  const day = decisionDate(value, now);
  return day !== undefined && day >= new Date(Date.parse(now) - 86_400_000).toISOString().slice(0, 10) ? day : undefined;
}

/** The refusal for a date outside that window, named so the sheet can say which field (a device clock a day ahead of ours makes a normal-looking date fail). */
export const badDate = () => refuse(400, "bad-date");

/** The request, or undefined when any part is malformed or a field does not belong to the event. */
function parse(b: Record<string, unknown>, now: string): Req | undefined {
  const { set, number, event } = b;
  if (
    typeof set !== "string" ||
    !SET_ID.test(set) ||
    !Number.isSafeInteger(number) ||
    (number as number) < 1 ||
    (event !== "status" && event !== "consider" && event !== "return_to_drafting")
  )
    return undefined;
  const has = (...keys: string[]) => keys.some((k) => b[k] !== undefined);
  const note = b["note"] === undefined ? undefined : oneLine(b["note"], 500);
  const ballot = b["ballot"] === undefined ? undefined : oneLine(b["ballot"], 200);
  const tally = b["tally"] === undefined ? undefined : tallyOf(b["tally"]);
  const roll = b["roll"] === undefined ? undefined : rollOf(b["roll"]);
  const expectedRev = b["expectedRev"];
  // The decisions above that the chair was shown this write reopens (SPEC §5): absent is none.
  const reopens = b["reopens"];
  if (
    has("reopens") &&
    (event === "return_to_drafting" ||
      (event === "status" && b["reconsidersEventId"] === undefined) ||
      !Array.isArray(reopens) ||
      reopens.length > MAX_CHAIN ||
      !reopens.every((id) => Number.isSafeInteger(id) && id >= 1) ||
      new Set(reopens).size !== reopens.length)
  )
    return undefined;
  const opening = b["opening"];
  if (has("opening") && (event !== "return_to_drafting" || !Number.isSafeInteger(opening) || (opening as number) < 1)) return undefined;
  const date = decisionDate(b["date"], now);
  if (date === undefined) return undefined;
  if ((has("note") && note === undefined) || (has("ballot") && ballot === undefined) || (has("tally") && !tally) || (has("roll") && !roll))
    return undefined;
  if (has("withoutObjection") && typeof b["withoutObjection"] !== "boolean") return undefined;
  if (has("asAmended") && typeof b["asAmended"] !== "boolean") return undefined;
  if (has("consensus") && typeof b["consensus"] !== "boolean") return undefined;
  if (has("expectedRev") && (!Number.isSafeInteger(expectedRev) || (expectedRev as number) < 1)) return undefined;
  if (b["withoutObjection"] === true && has("tally", "roll")) return undefined; // unanimous consent has no count
  if (b["consensus"] === true && (has("tally", "roll") || b["withoutObjection"] === true)) return undefined; // a reported consensus is its own manner (SPEC §5)
  const rest = {
    set,
    number: number as number,
    event,
    date,
    ...(note !== undefined && { note }),
    ...(Array.isArray(reopens) && { reopens: reopens as number[] }),
    ...(opening !== undefined && { opening: opening as number }),
    withoutObjection: b["withoutObjection"] === true,
    consensus: b["consensus"] === true,
  };
  const pick = <T extends object>(r: T): Req => ({ ...rest, ...r }) as Req;

  if (event === "consider")
    return has("status", "ballot", "tally", "roll", "withoutObjection", "consensus", "asAmended", "reconsidersEventId") ||
      expectedRev === undefined
      ? undefined
      : pick({ expectedRev });
  if (event === "return_to_drafting")
    return has("status", "ballot", "tally", "roll", "withoutObjection", "consensus", "asAmended", "reconsidersEventId", "expectedRev") ||
      note === undefined
      ? undefined
      : pick({});
  if (b["reconsidersEventId"] !== undefined) {
    const id = b["reconsidersEventId"];
    // The note is the committee's authorization, as a release's is.
    if (
      has("status", "tally", "roll", "withoutObjection", "consensus", "asAmended", "expectedRev") ||
      !Number.isSafeInteger(id) ||
      (id as number) < 1 ||
      note === undefined
    )
      return undefined;
    return pick({ reconsiders: id as number, ...(ballot !== undefined && { ballot }) });
  }
  const status = b["status"];
  if (typeof status !== "string" || !SET_ID.test(status)) return undefined;
  return pick({
    status,
    ...(ballot !== undefined && { ballot }),
    ...(tally && { tally }),
    ...(roll && { roll }),
    ...(b["asAmended"] !== undefined && { asAmended: b["asAmended"] as boolean }),
    ...(expectedRev !== undefined && { expectedRev: expectedRev as number }),
  });
}

/** What one check decided to write: who may write it, the event's columns, the state it leaves the proposal in, and what it was judged against. */
type Plan = {
  configJson: string;
  roles: readonly string[];
  next: Derived;
  statusId: string;
  boundRev: number | null;
  reconsiders: number | null;
  asAmended: boolean;
  tally: Tally | undefined;
  lastEvent: number;
  row: Row;
  decides: boolean;
  above: Above[];
};
/** An amendment's ancestor as read, and, when its decision stands and this write reopens it, that reconsideration. */
type Above = { id: string; open: boolean; lastEvent: number; reopen?: { statusId: string; reconsiders: number; next: Derived } };

/** POST /api/status {set, number, event, ...}: whoever the status's `roles` name records it (the chair when it names none; the chair alone for consideration, release and reconsideration). */
export async function status(ctx: Ctx): Promise<Response> {
  const { db, member, body, now } = ctx;
  const req = parse(body, now);
  if (!req) return decisionDate(body["date"], now) === undefined ? badDate() : bad();
  const { set, number } = req;
  const chairOnly = req.event !== "status" || req.reconsiders !== undefined;
  if (chairOnly ? member.roles[set] !== "chair" : !mayDo(member, set, "propose")) return refuse(403, "forbidden");

  const check = async (): Promise<Response | { plan: Plan }> => {
    const setRow = await db.prepare("SELECT config_json FROM sets WHERE id = ?").bind(set).first<{ config_json: string }>();
    const row = setRow
      ? await db
          .prepare("SELECT id, parent_id, state, current_rev FROM proposals WHERE set_id = ? AND number = ?")
          .bind(set, number)
          .first<Row>()
      : null;
    if (!setRow || !row) return refuse(404, "not-found");
    if (row.state !== "open") return refuse(409, "closed");
    // A sheet opened before the chair only related alternatives still shows the wording that stands (SPEC §5).
    const current = req.expectedRev !== undefined && (await sameWording(db, set, row.id, req.expectedRev, row.current_rev));
    let statuses: StatusConfig[];
    try {
      statuses = (JSON.parse(setRow.config_json) as { statuses: StatusConfig[] }).statuses;
    } catch {
      return refuse(500, "bad-config");
    }
    const kind = row.parent_id === null ? "proposal" : "amendment";
    const def = req.status === undefined ? undefined : statuses.find((s) => s.id === req.status && s.applies_to.includes(kind));
    if (req.status !== undefined && !def) return refuse(400, "unknown-status");
    // A decision binds the revision the recorder confirmed; an ordinary status carries no revision and no "as amended" mark.
    if (
      req.event === "status" &&
      req.reconsiders === undefined &&
      ((def?.decided === true) !== (req.expectedRev !== undefined) || (def?.decided !== true && req.asAmended !== undefined))
    )
      return bad();
    const roles = chairOnly ? ["chair"] : recorders(def);
    if (!roles.includes(member.roles[set] ?? "")) return refuse(403, "forbidden");
    // A decision says how it was decided: a reported consensus, a count, a roll call or general consent, never a bare outcome, and a vote with no votes
    // cast (every count zero, or a roll of only `absent`; the roll's own count wins) is not a vote. Judged after the role, so someone who may not record it learns only that.
    const cast = castIn(req.tally, req.roll);
    if (def?.decided === true && !cast && !req.withoutObjection && !req.consensus) return refuse(400, "manner-required");

    if (req.roll) {
      const roster = await rosterNames(db, set);
      if (req.roll.some((r) => !roster.includes(r.member))) return refuse(400, "unknown-member");
    }
    // A consideration or a decision binds the wording as written (SPEC §5): refused when the text a document was written on cannot be found.
    let unverified = false;
    if ((req.event === "consider" || def?.decided === true) && current) {
      const bases = await chainBases(db, set, row.parent_id);
      const revision = await db
        .prepare("SELECT changes_json FROM proposal_revisions WHERE set_id = ? AND proposal_id = ? AND rev = ?")
        .bind(set, row.id, row.current_rev)
        .first<{ changes_json: string }>();
      for (const c of JSON.parse(revision?.changes_json ?? "[]") as Change[])
        if (bases.expected.get(c.docId) !== c.baseSha && (await textAt(db, set, c.docId, c.baseSha, bases)) === undefined)
          unverified = true;
    }
    const folded =
      def?.decided === true
        ? await db
            .prepare("SELECT 1 AS ok FROM proposals WHERE set_id = ? AND parent_id = ? AND state = 'folded' LIMIT 1")
            .bind(set, row.id)
            .first()
        : null;
    // The last read before the commit: what the guards below hold the transaction to.
    const events = (
      await db
        .prepare(
          "SELECT id, event_kind, status_id, reconsiders_event_id FROM status_events WHERE set_id = ? AND proposal_id = ? ORDER BY id",
        )
        .bind(set, row.id)
        .all<{ id: number; event_kind: string; status_id: string; reconsiders_event_id: number | null }>()
    ).results;
    const history: StateEvent[] = events.map((e) => ({
      id: e.id,
      kind: e.event_kind as EventKind,
      status: e.status_id,
      reconsiders: e.reconsiders_event_id,
    }));
    const derived = deriveState(history, statuses, kind);
    const lastEvent = events.reduce((m, e) => Math.max(m, e.id), 0);
    const plan = (
      over: Partial<Pick<Plan, "statusId" | "boundRev" | "reconsiders" | "asAmended" | "tally" | "decides" | "above">>,
    ): { plan: Plan } => {
      const p = {
        statusId: derived.status,
        boundRev: null,
        reconsiders: null,
        asAmended: false,
        tally: undefined,
        decides: false,
        above: [],
        ...over,
      };
      const next = deriveState(
        [...history, { id: lastEvent + 1, kind: req.event, status: p.statusId, reconsiders: p.reconsiders }],
        statuses,
        kind,
      );
      return { plan: { configJson: setRow.config_json, roles, next, lastEvent, row, ...p } };
    };

    if (derived.lock === "decided" && req.reconsiders === undefined) return refuse(409, "decided");
    // An amendment at any depth below under consideration is written on this wording (or on wording written on it), so deciding it would strand that amendment: refused below as amendment-pending, after the revision check.
    const amending =
      def?.decided === true && req.reconsiders === undefined ? await db.prepare(CONSIDERING_BELOW).bind(set, row.id).first() : null;
    if (req.event === "return_to_drafting") {
      if (derived.lock !== "considering") return refuse(409, "not-considering");
      // Closed and opened again, or its wording agreed anew, it is not the vote the chair saw (SPEC §5).
      const since = events.filter((e) => e.event_kind === "consider" || e.event_kind === "agree" || e.reconsiders_event_id !== null).at(-1);
      if (req.opening !== undefined && req.opening !== since?.id) return refuse(409, "not-considering");
      // The wording the release concerns is the one being voted on: only a fold, agreed wording or related alternatives, each the
      // committee's own act, write a revision while the vote is open (SPEC §5), so it is the current one.
      return plan({ boundRev: row.current_rev });
    }
    // The proposal and amendments this one amends, nearest first, with the reconsideration each decided one would take.
    const ancestors = async (): Promise<Above[]> => {
      const out: Above[] = [];
      for (let id = row.parent_id; id !== null;) {
        const a = await db
          .prepare("SELECT id, parent_id, state FROM proposals WHERE set_id = ? AND id = ?")
          .bind(set, id)
          .first<{ id: string; parent_id: string | null; state: string }>();
        if (!a) break;
        const evs = (
          await db
            .prepare(
              "SELECT id, event_kind, status_id, reconsiders_event_id FROM status_events WHERE set_id = ? AND proposal_id = ? ORDER BY id",
            )
            .bind(set, a.id)
            .all<{ id: number; event_kind: string; status_id: string; reconsiders_event_id: number | null }>()
        ).results;
        const h: StateEvent[] = evs.map((e) => ({
          id: e.id,
          kind: e.event_kind as EventKind,
          status: e.status_id,
          reconsiders: e.reconsiders_event_id,
        }));
        const aKind = a.parent_id === null ? "proposal" : "amendment";
        const last = evs.reduce((m, e) => Math.max(m, e.id), 0);
        const standing = standingDecision(h, statuses, aKind);
        const decision = evs.find((e) => e.id === standing);
        out.push({
          id: a.id,
          open: a.state === "open",
          lastEvent: last,
          ...(decision && {
            reopen: {
              statusId: decision.status_id,
              reconsiders: decision.id,
              next: deriveState(
                [...h, { id: last + 1, kind: "status", status: decision.status_id, reconsiders: decision.id }],
                statuses,
                aKind,
              ),
            },
          }),
        });
        id = a.parent_id;
      }
      return out;
    };
    // The note authorizes exactly the decisions the chair confirmed: one that appeared or was replaced since fails the whole write, and the per-ancestor guards hold it to commit.
    const sameReopens = (above: Above[]) => {
      const now = above.flatMap((a) => (a.reopen ? [a.reopen.reconsiders] : [])).sort((x, y) => x - y);
      const shown = [...(req.reopens ?? [])].sort((x, y) => x - y);
      return now.length === shown.length && now.every((id, i) => id === shown[i]);
    };
    if (req.event === "consider") {
      if (derived.lock === "considering") return refuse(409, "locked");
      if (!current) return refuse(409, "stale-revision");
      if (unverified) return refuse(409, "base-unavailable");
      // Taking up an amendment below a decided level reopens that decision too, in the same write; the note says how the committee agreed.
      const above = await ancestors();
      if (above.some((a) => !a.open)) return refuse(409, "parent-closed"); // its wording can no longer reach the text above
      if (above.some((a) => a.reopen) && req.note === undefined) return refuse(409, "parent-decided");
      if (!sameReopens(above)) return refuse(409, "reopen-changed");
      return plan({ boundRev: row.current_rev, above });
    }
    if (req.reconsiders !== undefined) {
      const target = events.find((e) => e.id === req.reconsiders);
      if (!target || target.event_kind !== "status") return refuse(400, "unknown-event"); // another proposal's event looks the same as none
      // Only the decision that stands can be reconsidered: deriveState reopens the question for it and for nothing else.
      const after = deriveState(
        [...history, { id: lastEvent + 1, kind: "status", status: target.status_id, reconsiders: target.id }],
        statuses,
        kind,
      );
      if (derived.lock !== "decided" || after.lock !== "considering") return refuse(409, "not-standing");
      // Reopening an amendment reopens every decision that stands above it, in the same write, with the same note: its wording could not change a decided text.
      const above = await ancestors();
      if (above.some((a) => !a.open)) return refuse(409, "parent-closed");
      if (!sameReopens(above)) return refuse(409, "reopen-changed");
      return plan({ statusId: target.status_id, reconsiders: target.id, above });
    }
    // A status, ordinary or decided.
    if (def?.decided === true && !current) return refuse(409, "stale-revision");
    if (amending) return refuse(409, "amendment-pending");
    if (def?.decided === true && unverified) return refuse(409, "base-unavailable");
    // A result with no vote open cannot change a decided text: opening the vote is what reopens the decision above (SPEC §5).
    const above = def?.decided === true && derived.lock !== "considering" ? (await ancestors()).filter((a) => a.open) : [];
    if (above.some((a) => a.reopen)) return refuse(409, "parent-decided");
    return plan({
      above,
      statusId: req.status!,
      boundRev: def?.decided === true ? row.current_rev : null,
      asAmended: req.asAmended ?? folded !== null,
      tally: countedOf(req.tally, req.roll),
      decides: def?.decided === true,
    });
  };

  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const checked = await check();
    if (checked instanceof Response) return checked;
    const { plan: p } = checked;
    const { row } = p;
    // The rows as written: the stored snapshot's patch builds its entries from them.
    const event = {
      status_id: p.statusId,
      event_kind: req.event satisfies EventKind,
      bound_rev: p.boundRev,
      recorder_name: member.name,
      recorded_date: req.date,
      note: req.note ?? null,
      ballot: req.ballot ?? null,
      tally_json: p.tally ? JSON.stringify(p.tally) : null,
      roll_json: req.roll ? JSON.stringify(req.roll) : null,
      without_objection: req.withoutObjection ? 1 : 0,
      consensus: req.consensus ? 1 : 0,
      as_amended: p.asAmended ? 1 : 0,
      reconsiders_event_id: p.reconsiders,
      created_at: now,
    };
    const record = db
      .prepare(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, recorder_fingerprint, recorder_name, recorded_date, note, ballot, tally_json, roll_json, without_objection, consensus, as_amended, reconsiders_event_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(
        set,
        row.id,
        event.status_id,
        event.event_kind,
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
        event.as_amended,
        event.reconsiders_event_id,
        event.created_at,
      );
    const reopened: Recorded[] = p.above.flatMap((a) =>
      a.reopen
        ? [
            {
              id: a.id,
              next: a.reopen.next,
              event: {
                status_id: a.reopen.statusId,
                event_kind: "status",
                recorder_name: member.name,
                recorded_date: req.date,
                note: req.note ?? null,
                ballot: req.ballot ?? null,
                reconsiders_event_id: a.reopen.reconsiders,
                created_at: now,
              },
            },
          ]
        : [],
    );
    // Check every changed item, including ancestors reopened by reconsidering an amendment.
    const statuses = (JSON.parse(p.configJson) as { statuses: StatusConfig[] }).statuses;
    const packaged = [{ id: row.id, next: p.next }, ...reopened]
      .filter(({ next }) => statuses.find((s) => s.id === next.status)?.["in_package"] === true)
      .map(({ id }) => id);
    const declared = "SELECT 1 FROM minority_reports WHERE set_id = ? AND proposal_id IN (SELECT value FROM json_each(?))";
    const packagedIds = JSON.stringify(packaged);
    if (packaged.length && (await db.prepare(declared).bind(set, packagedIds).first())) return refuse(409, "minority-report");
    const statements = [
      roleGuard(db, member.fingerprint, set, p.roles),
      // The statuses it was judged by are still the set's (other settings may change): a status no longer `decided` stops a decision standing without an event.
      guard(
        db,
        "EXISTS (SELECT 1 FROM sets WHERE id = ? AND json_extract(config_json, '$.statuses') IS json_extract(?, '$.statuses'))",
        set,
        p.configJson,
      ),
      guard(
        db,
        "EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND state = 'open' AND current_rev = ?)",
        set,
        row.id,
        row.current_rev,
      ),
      // No event of any kind has landed since the state was derived.
      guard(db, "(SELECT COALESCE(MAX(id), 0) FROM status_events WHERE set_id = ? AND proposal_id = ?) = ?", set, row.id, p.lastEvent),
      // Nothing was recorded on a proposal or amendment above this one since it was read, and each is still open.
      ...p.above.flatMap((a) => [
        guard(db, "(SELECT COALESCE(MAX(id), 0) FROM status_events WHERE set_id = ? AND proposal_id = ?) = ?", set, a.id, a.lastEvent),
        guard(db, "EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND state = 'open')", set, a.id),
      ]),
      // No amendment below this item became pending since it was read.
      ...(p.decides ? [guard(db, `NOT EXISTS (${CONSIDERING_BELOW})`, set, row.id)] : []),
      ...(packaged.length ? [guard(db, `NOT EXISTS (${declared})`, set, packagedIds)] : []),
      record,
      db
        .prepare("UPDATE proposals SET status_id = ?, lock_state = ?, updated_at = ? WHERE set_id = ? AND id = ?")
        .bind(p.next.status, p.next.lock, now, set, row.id),
      ...reopened.flatMap(({ id, next, event: e }) => [
        db
          .prepare(
            "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, recorder_fingerprint, recorder_name, recorded_date, note, ballot, reconsiders_event_id, created_at) VALUES (?, ?, ?, 'status', ?, ?, ?, ?, ?, ?, ?)",
          )
          .bind(
            set,
            id,
            e["status_id"],
            member.fingerprint,
            e["recorder_name"],
            e["recorded_date"],
            e["note"],
            e["ballot"],
            e["reconsiders_event_id"],
            now,
          ),
        db
          .prepare("UPDATE proposals SET status_id = ?, lock_state = ?, updated_at = ? WHERE set_id = ? AND id = ?")
          .bind(next.status, next.lock, now, set, id),
      ]),
      bump(db, now),
      readVersion(db),
    ];
    const done = await commitStored(ctx, statements, statusPatch(ctx, set, row, { id: row.id, next: p.next, event }, reopened));
    if (done.conflict) {
      if (!(await roleStill(db, member.fingerprint, set, p.roles))) return refuse(403, "forbidden");
      continue; // the check now sees what landed and refuses with its reason, or the write goes through on the new state
    }
    const n = done.results.length;
    return created({
      id: row.id,
      number,
      event: done.results[statements.indexOf(record)]?.meta?.last_row_id ?? null,
      status: p.next.status,
      lock: p.next.lock,
      dataVersion: done.results[n - 1]?.results?.[0]?.["dataVersion"],
    });
  }
  return refuse(409, "conflict");
}
