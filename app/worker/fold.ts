// POST /api/proposal/<number>/fold (SPEC.md §5, Fold in; §20): the chair folds an adopted amendment into its parent proposal as a new
// revision of the PARENT (reason 'fold'), never into adopted text. The amendment's wording is what the committee decided, so it is
// not edited here; if the parent moved on since it was written, that wording is rebased onto the parent's text as it is now (a
// decided amendment is locked, so Update could not do it). The parent's earlier revisions, and the wording bound to any
// consideration, stay as they were, and so does the parent's lock; a parent whose wording is decided is refused (changing it
// takes a reconsideration first). An amendment with open amendments of its own is refused: folded, it would strand them. One
// transaction, as for every write.
import type { StatusConfig } from "../core/deriveState";
import { restage } from "./rebase";
import { baseGuards, chainBases, revisionRow, type Bases, type Change, type Draft } from "./propose";
import { refuse } from "./read";
import { decisionDate } from "./status";
import { bump, commit, created, guard, isDeclared, NOT_DECLARED, readVersion, roleGuard, roleStill, SET_ID, type Ctx } from "./writeKit";

const ATTEMPTS = 5;
type Amendment = {
  id: string;
  parent_id: string | null;
  state: string;
  lock_state: string;
  status_id: string;
  current_rev: number;
  changes_json: string;
};
type Parent = {
  id: string;
  parent_id: string | null;
  state: string;
  lock_state: string;
  current_rev: number;
  passed_first: string | null;
  title: string;
  sections_json: string;
  blanks_json: string;
  alternatives_json: string;
  condition_text: string | null;
  origin_text: string | null;
  report_number: string | null;
  changes_json: string;
};
const REVISION = "JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev";

export async function fold(ctx: Ctx, [numberText]: string[]): Promise<Response> {
  const { db, member, body, now } = ctx;
  const set = body["set"];
  const expectedRev = body["expectedRev"];
  if (typeof set !== "string" || !SET_ID.test(set) || !Number.isSafeInteger(expectedRev) || (expectedRev as number) < 1)
    return refuse(400, "bad-request");
  // Committee-authorized: the proposer cannot fold an amendment in alone (SPEC §5).
  if (member.roles[set] !== "chair") return refuse(403, "forbidden");
  const date = decisionDate(body["date"], now);
  if (date === undefined) return refuse(400, "bad-request");

  const check = async (): Promise<
    Response | { row: Amendment; parent: Parent; bases: Bases; own: Change[]; merged: Change[]; configJson: string }
  > => {
    const row = await db
      .prepare(
        `SELECT p.id, p.parent_id, p.state, p.lock_state, p.status_id, p.current_rev, r.changes_json FROM proposals p ${REVISION} WHERE p.set_id = ? AND p.number = ?`,
      )
      .bind(set, Number(numberText))
      .first<Amendment>();
    if (!row) return refuse(404, "not-found"); // the role is for the set named, so the proposal must be in it
    if (row.parent_id === null) return refuse(400, "not-an-amendment");
    if (row.state === "folded") return refuse(409, "folded");
    if (row.state !== "open") return refuse(409, "closed");
    const parent = await db
      .prepare(
        `SELECT p.id, p.parent_id, p.state, p.lock_state, p.current_rev, p.passed_first, r.title, r.sections_json, r.blanks_json, r.alternatives_json, r.condition_text, r.origin_text, r.report_number, r.changes_json FROM proposals p ${REVISION} WHERE p.set_id = ? AND p.id = ?`,
      )
      .bind(set, row.parent_id)
      .first<Parent>();
    if (!parent || parent.state !== "open") return refuse(409, "parent-closed");
    if (parent.passed_first !== null) return refuse(409, "passed-first");
    if (await isDeclared(db, set, parent.id)) return refuse(409, "minority-report");
    if (parent.lock_state === "decided") return refuse(409, "parent-decided");
    const bases = await chainBases(db, set, row.parent_id, true);
    if (bases.chain.some((a) => a.state !== "open")) return refuse(409, "parent-closed");
    const parentBases = await chainBases(db, set, parent.parent_id);
    const open = await db
      .prepare("SELECT 1 AS ok FROM proposals WHERE set_id = ? AND parent_id = ? AND state = 'open' LIMIT 1")
      .bind(set, row.id)
      .first();
    // The last read before the commit: what the guards below hold the transaction to.
    const cfg = await db.prepare("SELECT config_json FROM sets WHERE id = ?").bind(set).first<{ config_json: string }>();
    let statuses: StatusConfig[];
    try {
      statuses = (JSON.parse(cfg?.config_json ?? "") as { statuses: StatusConfig[] }).statuses;
    } catch {
      return refuse(500, "bad-config");
    }
    if (
      row.lock_state !== "decided" ||
      statuses.find((s) => s.id === row.status_id && s.applies_to.includes("amendment"))?.["enables_fold"] !== true
    )
      return refuse(409, "not-adopted");
    if (row.current_rev !== expectedRev) return refuse(409, "stale-revision");
    if (open) return refuse(409, "open-amendments"); // settle (fold or withdraw) the amendments to this amendment first

    const own = JSON.parse(row.changes_json) as Change[];
    if (own.some((c) => !bases.adopted.has(c.docId))) return refuse(400, "unknown-document");
    const staged = await restage(db, set, own, bases, "fold-conflict");
    if (staged instanceof Response) return staged;
    const folded = new Map(staged.changes.map((c) => [c.docId, c.text]));
    // The parent keeps the base each of its documents was written on; a document it did not change starts from the base it now has.
    const had = JSON.parse(parent.changes_json) as Change[];
    const merged = had.map((c) => (folded.has(c.docId) ? { ...c, text: folded.get(c.docId)! } : c));
    for (const [docId, text] of folded)
      if (!had.some((c) => c.docId === docId) && text !== bases.text.get(docId))
        merged.push({ docId, baseSha: parentBases.expected.get(docId)!, text });
    return { row, parent, bases, own, merged, configJson: cfg!.config_json };
  };

  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const checked = await check();
    if (checked instanceof Response) return checked;
    const { row, parent, bases, own, merged, configJson } = checked;
    const next = parent.current_rev + 1;
    const draft: Draft = {
      title: parent.title,
      sections: JSON.parse(parent.sections_json),
      blanks: JSON.parse(parent.blanks_json),
      alternatives: JSON.parse(parent.alternatives_json),
      ...(parent.condition_text !== null && { condition: parent.condition_text }),
      changes: merged,
    };
    const done = await commit(db, [
      roleGuard(db, member.fingerprint, set, ["chair"]),
      guard(
        db,
        "EXISTS (SELECT 1 FROM sets WHERE id = ? AND json_extract(config_json, '$.statuses') IS json_extract(?, '$.statuses'))",
        set,
        configJson,
      ), // the statuses it was judged by; other settings may change
      guard(
        db,
        "EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND state = 'open' AND current_rev = ? AND lock_state = 'decided' AND status_id = ?)",
        set,
        row.id,
        row.current_rev,
        row.status_id,
      ),
      // The parent still open, undecided and at the revision it was read at; and every ancestor above it, and the adopted documents, as the merge saw them.
      guard(
        db,
        `EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND state = 'open' AND current_rev = ? AND lock_state <> 'decided' AND passed_first IS NULL AND ${NOT_DECLARED})`,
        set,
        parent.id,
        parent.current_rev,
      ),
      guard(db, "NOT EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND parent_id = ? AND state = 'open')", set, row.id),
      ...baseGuards(db, set, own, bases),
      revisionRow(db, set, parent.id, next, "fold", ctx, draft, { origin: parent.origin_text, report: parent.report_number }),
      db.prepare("UPDATE proposals SET current_rev = ?, updated_at = ? WHERE set_id = ? AND id = ?").bind(next, now, set, parent.id),
      db.prepare("UPDATE proposals SET state = 'folded', updated_at = ? WHERE set_id = ? AND id = ?").bind(now, set, row.id),
      db
        .prepare(
          "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, recorder_fingerprint, recorder_name, recorded_date, note, created_at) VALUES (?, ?, ?, 'fold', ?, ?, ?, ?, ?)",
        )
        .bind(set, row.id, row.status_id, member.fingerprint, member.name, date, `Folded into ${parent.id}, revision ${next}`, now),
      bump(db, now),
      readVersion(db),
    ]);
    if (done.conflict) {
      if (!(await roleStill(db, member.fingerprint, set, ["chair"]))) return refuse(403, "forbidden");
      continue; // what it relied on moved: the check now refuses with the reason, or merges onto the newer parent
    }
    return created({
      id: row.id,
      number: Number(numberText),
      parent: parent.id,
      revision: next,
      dataVersion: done.results[done.results.length - 1]?.results?.[0]?.["dataVersion"],
    });
  }
  return refuse(409, "conflict");
}
