// POST /api/proposal/<number>/agree (SPEC.md §5 Record as agreed wording; §9): the chair records the wording the committee agreed on as a new
// revision of the same item. It is not a decision, not a motion and not an amendment: the item keeps its number, parent, status and lock, and
// the replaced wording stays in the history. One transaction; a write that lost a race fails whole, then is explained from what is there now.
import { PROPOSAL_LIMITS } from "../core/edit/draft";
import { IDEA_ID } from "../core/passageIdeas";
import { writeTitle } from "./chairTitle";
import { baseGuards, baseRefusal, chainBases, parseDraft, revisionRow, tidied, type Bases, type Draft, wordingKey } from "./propose";
import { refuse } from "./read";
import { retitle } from "./rebase";
import { CONSIDERING_BELOW } from "./lifecycle";
import { badDate, decisionDate } from "./status";
import { commitStored, shownRefusal, wordingPatch } from "./stored";
import {
  bump,
  created,
  guard,
  isDeclared,
  NOT_DECLARED,
  isObj,
  oneLine,
  readVersion,
  roleGuard,
  roleStill,
  sameWording,
  SET_ID,
  type Ctx,
} from "./writeKit";

const bad = () => refuse(400, "bad-request");

type Row = {
  id: string;
  parent_id: string | null;
  status_id: string;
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

/** An adopted amendment to the item that has not been folded in yet (?1 set, ?2 the item, then the ids of the statuses that enable folding): folding would rebase it onto wording it was not written on. */
const adoptedChild = (ids: readonly string[]) =>
  `SELECT 1 FROM proposals WHERE set_id = ?1 AND parent_id = ?2 AND state = 'open' AND lock_state = 'decided' AND status_id IN (${ids.map((_, i) => `?${i + 3}`).join(", ")})`;

/** POST /api/proposal/<n>/agree {set, expectedRev, changes, blanks?, title?, note?, date?, suggestionId?}: the set's chair records agreed wording. */
export async function agree(ctx: Ctx, [numberText]: string[]): Promise<Response> {
  const { db, member, body, now } = ctx;
  const { set, expectedRev, suggestionId } = body;
  const note = body["note"] === undefined ? undefined : oneLine(body["note"], 500);
  const typed = body["title"] === undefined ? undefined : oneLine(body["title"], PROPOSAL_LIMITS.title);
  const date = decisionDate(body["date"], now);
  if (
    typeof set !== "string" ||
    !SET_ID.test(set) ||
    !Number.isSafeInteger(expectedRev) ||
    (expectedRev as number) < 1 ||
    date === undefined ||
    (body["note"] !== undefined && note === undefined) ||
    (body["title"] !== undefined && typed === undefined) ||
    (suggestionId !== undefined && !(typeof suggestionId === "string" && IDEA_ID.test(suggestionId))) ||
    !Array.isArray(body["changes"]) ||
    (body["blanks"] !== undefined && !isObj(body["blanks"]))
  )
    return date === undefined ? badDate() : bad();
  // The author cannot record the committee's agreement, and a member of another set cannot record this one's.
  if (member.roles[set] !== "chair") return refuse(403, "forbidden");

  let folding: string[] = [];
  let configJson = "";
  const check = async (): Promise<Response | { row: Row; draft: Draft; bases: Bases; lastEvent: number }> => {
    const row = await db
      .prepare(
        "SELECT p.id, p.parent_id, p.status_id, p.state, p.lock_state, p.current_rev, p.passed_first, r.title, r.sections_json, r.blanks_json, r.alternatives_json, r.condition_text, r.origin_text, r.report_number, r.changes_json FROM proposals p JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev WHERE p.set_id = ? AND p.number = ?",
      )
      .bind(set, Number(numberText))
      .first<Row>();
    if (!row) return refuse(404, "not-found");
    // The wording and the blanks are the chair's: they are validated as an edit's are.
    const sent = parseDraft({ title: "-", sections: [], blanks: body["blanks"], changes: body["changes"] });
    const held = JSON.parse(row.changes_json) as Draft["changes"];
    // The same words on a text that has changed since are the committee's answer to that change, not nothing.
    const unchanged = (changes: Draft["changes"], blanks: Draft["blanks"]): boolean =>
      wordingKey(changes, blanks) === wordingKey(held, JSON.parse(row.blanks_json)) &&
      changes.every((c) => held.some((h) => h.docId === c.docId && h.baseSha === c.baseSha));
    let title = typed;
    // A title alone goes on the revision the form showed, or on this one where only competing versions were related since.
    let titleRev = expectedRev as number;
    if (typed !== undefined && expectedRev !== row.current_rev) {
      // The title the form opened with, sent back as it was, does not undo one the chair has set since.
      const opened = await db
        .prepare("SELECT title FROM proposal_revisions WHERE set_id = ? AND proposal_id = ? AND rev = ?")
        .bind(set, row.id, expectedRev)
        .first<{ title: string }>();
      if (opened?.title === typed) title = row.title;
      else if (opened?.title === row.title && (await sameWording(db, set, row.id, titleRev, row.current_rev))) titleRev = row.current_rev;
    }
    // A new title alone is no agreement on wording: it is saved as the chair's change of title. A note belongs to an agreement, so it is not dropped here.
    if (
      sent &&
      title !== undefined &&
      title !== row.title &&
      note === undefined &&
      suggestionId === undefined &&
      unchanged(sent.changes, sent.blanks)
    )
      return writeTitle(ctx, set, Number(numberText), titleRev, title);
    if (row.state !== "open") return refuse(409, "closed");
    if (await isDeclared(db, set, row.id)) return refuse(409, "minority-report");
    if (row.passed_first !== null) return refuse(409, "passed-first");
    if (row.lock_state === "decided") return refuse(409, "decided");
    // Only related alternatives since the sheet was opened leave the wording it shows standing (SPEC §5).
    if (!(await sameWording(db, set, row.id, expectedRev as number, row.current_rev))) return refuse(409, "stale-revision");
    // An amendment under consideration is written on the old wording and could not be brought along.
    if (await db.prepare(CONSIDERING_BELOW).bind(set, row.id).first()) return refuse(409, "amendment-pending");
    // The statuses whose adoption enables a fold (SPEC §5), from the set's own configuration, read afresh with each check.
    const config = await db.prepare("SELECT config_json FROM sets WHERE id = ?").bind(set).first<{ config_json: string }>();
    if (!config) return refuse(404, "not-found");
    configJson = config.config_json;
    try {
      folding = (
        JSON.parse(config.config_json) as { statuses: Array<{ id: string; enables_fold?: boolean; applies_to: string[] }> }
      ).statuses
        .filter((d) => d.enables_fold === true && d.applies_to.includes("amendment"))
        .map((d) => d.id);
    } catch {
      return refuse(500, "bad-config");
    }
    // Folding an adopted amendment rebases it onto its parent's wording, so it is folded before the wording is agreed.
    if (
      folding.length > 0 &&
      (await db
        .prepare(adoptedChild(folding))
        .bind(set, row.id, ...folding)
        .first())
    )
      return refuse(409, "amendment-adopted");
    if (!sent) return bad();
    const bases = await chainBases(db, set, row.parent_id);
    // Explanation, alternatives and condition carry over verbatim, and the title unless one was typed.
    const draft: Draft = {
      title: title ?? row.title,
      sections: JSON.parse(row.sections_json),
      blanks: sent.blanks,
      alternatives: JSON.parse(row.alternatives_json),
      ...(row.condition_text !== null && { condition: row.condition_text }),
      changes: tidied(sent.changes, bases, held),
    };
    const refusal = baseRefusal(draft.changes, bases, false, held);
    if (refusal) return refusal;
    if (title === undefined) await retitle(db, set, draft, row, bases);
    if (unchanged(draft.changes, draft.blanks)) return refuse(409, "text-unchanged");
    if (suggestionId !== undefined) {
      const found = await db
        .prepare(
          "SELECT doc_id, reviewed_at, offered_id FROM passage_suggestions WHERE set_id = ? AND suggestion_id = ? AND proposal_id = ?",
        )
        .bind(set, suggestionId, row.id)
        .first<{ doc_id: string; reviewed_at: string | null; offered_id: string | null }>();
      if (!found) return refuse(404, "not-found");
      if (found.reviewed_at !== null || found.offered_id !== null) return refuse(409, "suggestion-reviewed");
      // The suggestion is marked used only by wording that touches the document it was made on.
      if (!draft.changes.some((c) => c.docId === found.doc_id)) return refuse(409, "suggestion-wording-changed");
    }
    const last = await db
      .prepare("SELECT COALESCE(MAX(id), 0) AS id FROM status_events WHERE set_id = ? AND proposal_id = ?")
      .bind(set, row.id)
      .first<{ id: number }>();
    return { row, draft, bases, lastEvent: last?.id ?? 0 };
  };

  const checked = await check();
  if (checked instanceof Response) return checked;
  const { row, draft, bases, lastEvent } = checked;
  const rev = row.current_rev + 1;
  const event = {
    event_kind: "agree",
    bound_rev: rev,
    from_rev: row.current_rev,
    recorder_name: member.name,
    recorded_date: date,
    note: note ?? null,
    created_at: now,
  };
  const record = db
    .prepare(
      "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, from_rev, recorder_fingerprint, recorder_name, recorded_date, note, created_at) VALUES (?, ?, ?, 'agree', ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      set,
      row.id,
      row.status_id,
      event.bound_rev,
      event.from_rev,
      member.fingerprint,
      event.recorder_name,
      event.recorded_date,
      event.note,
      event.created_at,
    );
  const statements = [
    roleGuard(db, member.fingerprint, set, ["chair"]),
    // Nothing landed since the check: no decision, release, edit or second agreement, no amendment under consideration, no base that moved.
    guard(
      db,
      `EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND state = 'open' AND lock_state = ? AND current_rev = ? AND passed_first IS NULL AND ${NOT_DECLARED})`,
      set,
      row.id,
      row.lock_state,
      row.current_rev,
    ),
    guard(db, "(SELECT COALESCE(MAX(id), 0) FROM status_events WHERE set_id = ? AND proposal_id = ?) = ?", set, row.id, lastEvent),
    guard(db, `NOT EXISTS (${CONSIDERING_BELOW})`, set, row.id),
    guard(
      db,
      "EXISTS (SELECT 1 FROM sets WHERE id = ? AND json_extract(config_json, '$.statuses') IS json_extract(?, '$.statuses'))",
      set,
      configJson,
    ), // the statuses that decide which adopted amendments must be folded first
    ...(folding.length > 0 ? [guard(db, `NOT EXISTS (${adoptedChild(folding)})`, set, row.id, ...folding)] : []),
    ...baseGuards(db, set, draft.changes, bases),
    ...(suggestionId === undefined
      ? []
      : [
          guard(
            db,
            "EXISTS (SELECT 1 FROM passage_suggestions WHERE set_id = ? AND suggestion_id = ? AND proposal_id = ? AND reviewed_at IS NULL AND offered_id IS NULL)",
            set,
            suggestionId,
            row.id,
          ),
        ]),
    revisionRow(db, set, row.id, rev, "agree", ctx, draft, { origin: row.origin_text, report: row.report_number }),
    db.prepare("UPDATE proposals SET current_rev = ?, updated_at = ? WHERE set_id = ? AND id = ?").bind(rev, now, set, row.id),
    record,
    ...(suggestionId === undefined
      ? []
      : [
          db
            .prepare(
              "UPDATE passage_suggestions SET reviewed_by = ?, reviewed_at = ?, applied_rev = ? WHERE set_id = ? AND suggestion_id = ?",
            )
            .bind(member.name, now, rev, set, suggestionId),
        ]),
    bump(db, now),
    readVersion(db),
  ];
  const done = await commitStored(ctx, statements, wordingPatch(ctx, set, row.id, draft, event));
  if (done.conflict) {
    if (!(await roleStill(db, member.fingerprint, set, ["chair"]))) return refuse(403, "forbidden");
    const again = (await shownRefusal(ctx)) ?? (await check());
    return again instanceof Response ? again : refuse(409, "conflict");
  }
  const n = done.results.length;
  return created({
    id: row.id,
    number: Number(numberText),
    revision: rev,
    event: done.results[statements.indexOf(record)]?.meta?.last_row_id ?? null,
    dataVersion: done.results[n - 1]?.results?.[0]?.["dataVersion"],
  });
}
