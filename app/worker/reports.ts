// The committee's report endpoints (SPEC §5; §10; §20): the package's consideration order, and signing a minority report.
import { type StatusConfig } from "../core/deriveState";
import { cycleSlug } from "../core/admin";
import { minorityRule } from "../core/instanceSettings";
import { ROLES } from "../core/members";
import { auditRows } from "./auditLog";
import { patchConfig } from "./committee";
import { groupGuard, groupRead, groupRows, leaving } from "./goesWith";
import { refuse } from "./read";
import { PROPOSAL_ID } from "./propose";
import type { D1, D1Statement } from "./d1";
import {
  MAY,
  SET_ID,
  adminOrChair,
  bump,
  commit,
  created,
  guard,
  holds,
  oneLine,
  readVersion,
  roleGuard,
  roleStill,
  type Ctx,
} from "./writeKit";

/**
 * POST /api/report-order and POST /api/meeting-order {set, expected, order}: the chair of the set (or an admin) sets `report_order`, or
 * `agenda_order` for what is still to decide, in the set's config, and nothing else (SPEC §5).
 */
export const reportOrder = (ctx: Ctx): Promise<Response> => saveOrder(ctx, "report_order", "report-order");
export const meetingOrder = (ctx: Ctx): Promise<Response> => saveOrder(ctx, "agenda_order", "meeting-order");
async function saveOrder(ctx: Ctx, key: "report_order" | "agenda_order", action: "report-order" | "meeting-order"): Promise<Response> {
  const { db, member, body } = ctx;
  const { set, expected, order } = body;
  if (typeof set !== "string" || !SET_ID.test(set)) return refuse(400, "bad-request");
  // Before anything about the set is read: another set's chair learns nothing, not even that it exists.
  if (!member.admin && member.roles[set] !== "chair") return refuse(403, "forbidden");
  const ids = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
  if (!ids(order) || new Set(order).size !== order.length || !(expected === null || ids(expected))) return refuse(400, "bad-request");
  const may = adminOrChair(member.fingerprint, set);
  return patchConfig(
    ctx,
    set,
    [key],
    { [key]: expected ?? undefined },
    { [key]: order },
    {
      guard: guard(db, may[0], ...may[1]),
      log: () => auditRows(db, ctx.now, member.fingerprint, action, { set }),
      still: () => holds(db, may),
    },
  );
}

type Row = Record<string, unknown>;
const ACTIONS = ["sign", "unsign", "declare", "undeclare"] as const;

/** Do the rules as read (the set's over the instance's) let a member write a minority report? */
export const reportAllowed = (configJson: string, instanceJson: string): boolean => {
  const own = (JSON.parse(configJson) as { minority_report?: { allowed?: unknown } }).minority_report?.allowed;
  return typeof own === "boolean" ? own : (minorityRule(JSON.parse(instanceJson))?.allowed ?? true);
};
export const rulesGuard = (db: D1, set: string, configJson: string, instanceJson: string): D1Statement =>
  guard(
    db,
    "EXISTS (SELECT 1 FROM sets WHERE id = ? AND config_json = ?) AND (SELECT minority_report_json FROM instance_settings WHERE id = 1) = ?",
    set,
    configJson,
    instanceJson,
  );
/** Why a report cannot answer `target` (its parent_id, state, lock_state and `declared`), or null. */
export const targetRefusal = (target: Row | null | undefined, allowed: boolean): Response | null => {
  if (!target || target["parent_id"] !== null || target["state"] !== "open" || target["declared"] === 1) return refuse(409, "bad-target");
  if (target["lock_state"] !== "decided") return refuse(409, "not-decided");
  return allowed ? null : refuse(409, "not-permitted");
};
export const targetGuard = (db: D1, set: string, forId: string): D1Statement =>
  guard(
    db,
    "EXISTS (SELECT 1 FROM proposals p WHERE p.set_id = ? AND p.id = ? AND p.parent_id IS NULL AND p.state = 'open' AND p.lock_state = 'decided' AND NOT EXISTS (SELECT 1 FROM minority_reports m WHERE m.set_id = p.set_id AND m.proposal_id = p.id))",
    set,
    forId,
  );
/** The declaration and its declarer's own signature, the first. */
export const declarationRows = (
  db: D1,
  set: string,
  proposalId: string,
  forId: string,
  member: Ctx["member"],
  note: string | null,
  now: string,
): D1Statement[] => [
  db
    .prepare(
      "INSERT INTO minority_reports (set_id, proposal_id, for_id, declarer_fingerprint, declarer_name, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(set, proposalId, forId, member.fingerprint, member.name, now),
  db
    .prepare("INSERT INTO minority_signers (set_id, proposal_id, fingerprint, name, note, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(set, proposalId, member.fingerprint, member.name, note, now),
];

/** Its cycle is over: closed with it, or withdrawn or folded in one the set has left (told apart by slug, as a restore does). */
const cycleClosed = (p: Row): boolean =>
  p["state"] === "cycle-closed" || cycleSlug(String(p["cycle"] ?? "")) !== cycleSlug(String(p["set_cycle"] ?? ""));

/**
 * POST /api/proposal/<n>/minority-report {set, action, for?, rev?, note?, seen?} (SPEC §5, §10, §20; RONR 51:64-71).
 * - `declare {for, rev, note?, seen?}`: a member or chair declares proposal <n> the minority report for the decided top-level proposal `for`, and is its first signer.
 *   A report goes with nothing: declaring takes <n> out of its group in the same write, whoever declares, so no tie can hold a report up.
 *   `seen` is the newest `goes-with` event the declarer saw on <n> (none: 0): a group changed since is `tie-changed`. Undeclaring restores nothing.
 * - `undeclare`: the declarer once no one else has signed, or the proposal's author if someone else declared it. All signatures go with it.
 * - `sign {for, rev, note?, was?}` / `unsign`: the caller's own signature, never a name in the request; `note` is what they do not agree with (51:71), replaced by signing again.
 *   `was` is the note as the signer read it (null: none): a note changed since (another tab) is `stale-report`, not overwritten.
 * Both are refused (`closed`) once the proposal's cycle is closed, whatever its state: who signed what was printed stays.
 * No one, the chair included, can remove another person's individual signature (51:66).
 * Allowed after the text is locked. `declare` and `sign` are refused where the effective rule (the set's over the instance's) bars minority reports.
 */
export async function minorityReport(ctx: Ctx, params: string[], attempt = 0): Promise<Response> {
  const { db, member, body, now } = ctx;
  const { set, action, note } = body;
  const forId = body["for"];
  if (typeof set !== "string" || !SET_ID.test(set) || !ACTIONS.includes(action as (typeof ACTIONS)[number]))
    return refuse(400, "bad-request");
  if (action === "declare" || action === "sign" ? !(typeof forId === "string" && PROPOSAL_ID.test(forId)) : forId !== undefined)
    return refuse(400, "bad-request");
  // A signature (the declarer's included) is for the revision the signer saw: the wording it signed.
  const seen = body["rev"];
  if (action === "sign" || action === "declare" ? !Number.isSafeInteger(seen) || (seen as number) < 1 : seen !== undefined)
    return refuse(400, "bad-request");
  if (note !== undefined && ((action !== "declare" && action !== "sign") || oneLine(note, 500) === undefined))
    return refuse(400, "bad-request");
  const noteText = typeof note === "string" ? note : null;
  const was = body["was"];
  if (was !== undefined && ((action !== "sign" && action !== "declare") || (was !== null && oneLine(was, 500) === undefined)))
    return refuse(400, "bad-request");
  const tieSeen = body["seen"];
  if (tieSeen !== undefined && (action !== "declare" || !Number.isSafeInteger(tieSeen) || (tieSeen as number) < 0))
    return refuse(400, "bad-request");
  // Before anything about the proposal is read: someone with no part in this set learns nothing about it.
  // Withdrawing your own name needs only a place in the set (a member reduced to alternate can still take it off); anything else needs more.
  const roles: readonly string[] = action === "unsign" ? ROLES : MAY.propose;
  if (!roles.includes(member.roles[set] ?? "")) return refuse(403, "forbidden");

  const number = Number(params[0]);
  const proposalQuery = db
    .prepare(
      "SELECT p.id, p.state, p.cycle, (SELECT json_extract(config_json, '$.cycle') FROM sets WHERE id = p.set_id) AS set_cycle, p.current_rev, p.parent_id, p.status_id, p.proposer_fingerprint, m.proposal_id IS NOT NULL AS carries, m.for_id, m.declarer_fingerprint, (SELECT changes_json FROM proposal_revisions r WHERE r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev) = '[]' AS no_change, EXISTS (SELECT 1 FROM minority_reports a WHERE a.set_id = p.set_id AND a.for_id = p.id) AS answered FROM proposals p LEFT JOIN minority_reports m ON m.set_id = p.set_id AND m.proposal_id = p.id WHERE p.set_id = ? AND p.number = ?",
    )
    .bind(set, number);
  const [proposalRows, configRows, instanceRows, signedRows, forRows, groupedRows] = (await db.batch([
    proposalQuery,
    db.prepare("SELECT config_json FROM sets WHERE id = ?").bind(set),
    db.prepare("SELECT minority_report_json FROM instance_settings WHERE id = 1"),
    db
      .prepare(
        "SELECT fingerprint, note FROM minority_signers WHERE set_id = ? AND proposal_id = (SELECT id FROM proposals WHERE set_id = ? AND number = ?)",
      )
      .bind(set, set, number),
    db
      .prepare(
        "SELECT p.id, p.parent_id, p.lock_state, p.state, EXISTS (SELECT 1 FROM minority_reports m WHERE m.set_id = p.set_id AND m.proposal_id = p.id) AS declared FROM proposals p WHERE p.set_id = ? AND p.id = ?",
      )
      .bind(set, typeof forId === "string" ? forId : ""),
    groupRead(db, set, number), // the proposal and what it goes with, which declaring takes it out of
  ])) as Array<{ results: Row[] }>;
  const proposal = proposalRows?.results[0];
  if (!proposal) return refuse(404, "not-found");
  const proposalId = String(proposal["id"]);
  const carries = proposal["carries"] === 1;

  const configJson = String(configRows?.results[0]?.["config_json"]);
  const instanceJson = String(instanceRows?.results[0]?.["minority_report_json"]);
  const allowed = reportAllowed(configJson, instanceJson);
  const rulesAsRead = rulesGuard(db, set, configJson, instanceJson);
  const cycleStillOpen = guard(
    db,
    "EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND state <> 'cycle-closed') AND EXISTS (SELECT 1 FROM sets WHERE id = ? AND json_extract(config_json, '$.cycle') IS ?)",
    set,
    proposalId,
    set,
    proposal["set_cycle"] ?? null,
  );
  const signed = signedRows?.results ?? [];

  let statements: D1Statement[];
  /** What declaring read of the proposal's group: its newest change, and all of it. */
  let tieRead: { tie: number; text: string } | undefined;
  if (action === "declare") {
    if (carries) return refuse(409, "already-declared");
    // Nothing is declared yet, so no note was there to read: a note the caller saw came from a declaration since withdrawn.
    if (was !== undefined && was !== null) return refuse(409, "stale-report");
    // A minority report never answers, and is never answered by, another minority report.
    if (proposal["answered"] === 1) return refuse(409, "already-answered");
    if (proposal["state"] !== "open") return refuse(409, "not-open");
    // An amendment's effective wording follows its parent's, which stays editable: only a top-level proposal can be frozen.
    if (proposal["parent_id"] !== null) return refuse(409, "bad-substitute");
    if (proposal["current_rev"] !== seen) return refuse(409, "stale-report");
    const target = forRows?.results[0];
    // An open top-level proposal of the set and not itself a minority report (two proposals never answer each other). It may be this one:
    // a report on the committee's own decision asks that the proposal be adopted (SPEC §5).
    const refusal = targetRefusal(target, allowed);
    if (refusal) return refusal;
    // A minority report is not the committee's report: a standing recommendation is, so it cannot be one. Reconsider it first.
    const statuses = (JSON.parse(configJson) as { statuses: StatusConfig[] }).statuses;
    if (statuses.find((s) => s.id === proposal["status_id"])?.["in_package"] === true) return refuse(409, "in-package");
    const group = groupRows(groupedRows?.results[0]);
    const mine = group.rows.find((r) => r.number === number)!;
    // Nothing is undone where it goes with nothing, so what the declarer saw is not asked then.
    if (mine.group !== null && mine.tie !== (tieSeen ?? 0)) return refuse(409, "tie-changed");
    tieRead = { tie: mine.tie, text: group.text };
    statements = [
      // The substitute still open and undeclared, the target still a decided top-level proposal, and the rules that decided `allowed`.
      guard(
        db,
        "EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND state = 'open' AND parent_id IS NULL AND current_rev = ? AND status_id = ?) AND NOT EXISTS (SELECT 1 FROM minority_reports WHERE set_id = ? AND (proposal_id = ? OR for_id = ?))",
        set,
        proposalId,
        seen,
        proposal["status_id"],
        set,
        proposalId,
        proposalId,
      ),
      mine.group === null
        ? guard(db, "EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND group_id IS NULL)", set, proposalId)
        : groupGuard(db, set, number, null, group.text),
      targetGuard(db, set, forId as string),
      rulesAsRead,
      ...declarationRows(db, set, proposalId, forId as string, member, noteText, now),
      ...(mine.group === null ? [] : leaving(db, set, group.rows, mine, member, now)),
    ];
  } else if (action === "undeclare") {
    if (!carries) return refuse(409, "not-minority-report");
    if (cycleClosed(proposal)) return refuse(409, "closed");
    const declarer = proposal["declarer_fingerprint"];
    const declaredByMe = declarer === member.fingerprint;
    if (!declarer || (!declaredByMe && proposal["proposer_fingerprint"] !== member.fingerprint)) return refuse(403, "forbidden");
    // Filed as a report with no wording: undeclared, it would be a proposal that proposes nothing. Its author withdraws it.
    if (proposal["no_change"] === 1) return refuse(409, "no-change-report");
    if (declaredByMe && signed.some((r) => r["fingerprint"] !== member.fingerprint)) return refuse(409, "has-signers");
    statements = [
      cycleStillOpen,
      guard(
        db,
        "EXISTS (SELECT 1 FROM minority_reports WHERE set_id = ? AND proposal_id = ? AND for_id = ? AND declarer_fingerprint IS ?)",
        set,
        proposalId,
        proposal["for_id"],
        declarer,
      ),
      guard(
        db,
        declaredByMe
          ? "NOT EXISTS (SELECT 1 FROM minority_signers WHERE set_id = ? AND proposal_id = ? AND fingerprint <> ?)"
          : "EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND proposer_fingerprint = ?)",
        set,
        proposalId,
        member.fingerprint,
      ),
      db.prepare("DELETE FROM minority_signers WHERE set_id = ? AND proposal_id = ?").bind(set, proposalId),
      db.prepare("DELETE FROM minority_reports WHERE set_id = ? AND proposal_id = ?").bind(set, proposalId),
    ];
  } else {
    if (!carries) return refuse(409, "not-minority-report");
    if (action === "unsign" && cycleClosed(proposal)) return refuse(409, "closed");
    if (action === "sign" && proposal["parent_id"] !== null) return refuse(409, "bad-substitute");
    const print = member.fingerprint;
    const mine = signed.find((r) => r["fingerprint"] === print);
    if (action === "sign" && (proposal["for_id"] !== forId || proposal["current_rev"] !== seen)) return refuse(409, "stale-report");
    if (was !== undefined && (mine?.["note"] ?? null) !== was) return refuse(409, "stale-report");
    if (action === "sign" ? mine !== undefined && (mine["note"] ?? null) === noteText : mine === undefined)
      return created({ dataVersion: null }); // already so: nothing to write
    if (action === "sign") {
      if (!allowed) return refuse(409, "not-permitted");
      if (proposal["state"] !== "open") return refuse(409, "not-open");
    }
    statements = [
      // What was read, still as read: the proposal (open to sign, and still a minority report), and the rules that decided `allowed`.
      guard(
        db,
        "EXISTS (SELECT 1 FROM proposals p JOIN minority_reports m ON m.set_id = p.set_id AND m.proposal_id = p.id WHERE p.set_id = ? AND p.id = ? AND (? <> 'sign' OR (p.state = 'open' AND p.parent_id IS NULL AND p.current_rev = ? AND m.for_id = ?)))",
        set,
        proposalId,
        action,
        seen ?? null,
        forId ?? null,
      ),
      action === "sign" ? rulesAsRead : cycleStillOpen,
      // The caller's note still as they read it, when they said what that was.
      ...(was !== undefined
        ? [
            guard(
              db,
              "(SELECT note FROM minority_signers WHERE set_id = ? AND proposal_id = ? AND fingerprint = ?) IS ?",
              set,
              proposalId,
              print,
              was,
            ),
          ]
        : []),
      action === "sign"
        ? db
            .prepare(
              "INSERT INTO minority_signers (set_id, proposal_id, fingerprint, name, note, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (set_id, proposal_id, fingerprint) DO UPDATE SET note = excluded.note",
            )
            .bind(set, proposalId, print, member.name, noteText, now)
        : db.prepare("DELETE FROM minority_signers WHERE set_id = ? AND proposal_id = ? AND fingerprint = ?").bind(set, proposalId, print),
    ];
  }

  const done = await commit(db, [roleGuard(db, member.fingerprint, set, roles), ...statements, bump(db, now), readVersion(db)]);
  if (done.conflict) {
    if (!(await roleStill(db, member.fingerprint, set, roles))) return refuse(403, "forbidden");
    if (action === "declare" || action === "sign") {
      const latest = await proposalQuery.first<Row>();
      // Somebody else declared it first, which took it out of its group as well: that is the reason, not the group.
      if (action === "declare" && latest?.["id"] === proposalId && latest["carries"] === 1) return refuse(409, "already-declared");
      const noteNow =
        was === undefined
          ? undefined
          : ((
              await db
                .prepare("SELECT note FROM minority_signers WHERE set_id = ? AND proposal_id = ? AND fingerprint = ?")
                .bind(set, proposalId, member.fingerprint)
                .first<Row>()
            )?.["note"] ?? null);
      if (
        !latest ||
        latest["id"] !== proposalId ||
        latest["current_rev"] !== seen ||
        (action === "sign" && latest["for_id"] !== forId) ||
        noteNow !== was
      ) {
        return refuse(409, "stale-report");
      }
    }
    if (tieRead !== undefined) {
      const latest = groupRows(await groupRead(db, set, number).first());
      if (latest.rows.find((r) => r.number === number)?.tie !== tieRead.tie) return refuse(409, "tie-changed");
      // Something else of one it goes with moved, its status say, which is nothing to this: judged again from what stands now.
      if (latest.text !== tieRead.text && attempt < 2) return minorityReport(ctx, params, attempt + 1);
    }
    if (action === "undeclare" || action === "unsign") {
      const latest = await proposalQuery.first<Row>();
      if (latest?.["id"] === proposalId && cycleClosed(latest)) return refuse(409, "closed");
    }
    return refuse(409, "conflict");
  }
  return created({ dataVersion: done.results[done.results.length - 1]?.results?.[0]?.["dataVersion"] ?? null });
}
