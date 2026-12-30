import { CONSIDERING_BELOW } from "./lifecycle";
import { tooDeep } from "../core/markdown";
import { applySuggestion } from "../core/edit/suggestionTarget";
import { inPlace } from "../core/edit/suggestionPlace";
import { linesOfWording } from "../core/edit/split";
import { sha256Hex } from "../core/hash";
import { inputProblems } from "../core/merge/blank-lines";
import { splitlines } from "../core/merge/merge";
import { IDEA_ID, SUGGESTED_BY, type SuggestionRange } from "../core/passageIdeas";
import {
  finishWrite,
  parseSuggestionRange,
  chairAnswers,
  PROPOSER_VOTES,
  reviewsSuggestions,
  suggestionRangeOf,
  storedDraft,
  targetGuard,
  targetOf,
  type PassageTarget,
} from "./passageIdeas";
import { baseGuards, chainBases, growthRefusal, lengthRefusal, MAX_TEXT, revisionRow, staleRefusal, type Draft } from "./propose";
import type { D1Statement } from "./d1";
import { refuse } from "./read";
import { scheduleAutoReview } from "./review";
import { wordingPatch } from "./stored";
import { retitle, textAt } from "./rebase";
import {
  HIDDEN,
  LINE_BREAKS,
  SET_ID,
  byteLength,
  created,
  guard,
  isDeclared,
  sameWording,
  isObj,
  NOT_DECLARED,
  mayDo,
  roleGuard,
  type Ctx,
  roleStill,
} from "./writeKit";

const bad = () => refuse(400, "bad-request");
const stale = () => refuse(409, "stale-suggestion");
const isRevision = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const isUuid = (value: unknown): value is string => typeof value === "string" && IDEA_ID.test(value);

type StoredSuggestion = {
  proposal_id: string;
  source_rev: number;
  doc_id: string;
  source_sha: string;
  start_line: number;
  end_line: number;
  start_column: number | null;
  end_column: number | null;
  excerpt: string;
  replacement: string;
  author_fingerprint: string;
  author_name: string;
  reviewed_at: string | null;
  applied_rev: number | null;
  offered_id: string | null;
  withdrawn: number;
};
const suggestionOf = (ctx: Ctx, set: string, id: string) =>
  ctx.db.prepare("SELECT * FROM passage_suggestions WHERE set_id = ? AND suggestion_id = ?").bind(set, id).first<StoredSuggestion>();

async function wordingAt(ctx: Ctx, set: string, target: PassageTarget, range: SuggestionRange, replacement: string) {
  const draft = storedDraft(target);
  const own = draft.changes.find((c) => c.docId === range.docId);
  const bases = await chainBases(ctx.db, set, target.parent_id, true);
  const wording = own?.text ?? bases.text.get(range.docId);
  const base = bases.expected.get(range.docId);
  if (wording === undefined || base === undefined || (await sha256Hex(wording)) !== range.sha) return stale();
  const edit = applySuggestion(wording, range, replacement);
  // A fragment lands inside a line, so the composed wording is checked too: here, for suggest, offer and accept alike.
  if (!edit || !edit.excerpt.trim() || edit.excerpt.length > 20_000 || tooDeep(edit.nextText)) return bad();
  return {
    draft,
    wording,
    ...edit,
    bases,
    base,
    guards: own ? [] : baseGuards(ctx.db, set, [{ docId: range.docId, baseSha: base, text: wording }], bases),
  };
}

/**
 * The refusal for a suggestion put somewhere other than where it was made, or null. Its words and its author's name belong to that passage,
 * which is followed from the wording it was written on to `source`, the wording as it is now (SPEC §9, When the source moves).
 */
async function placeRefusal(
  ctx: Ctx,
  set: string,
  target: PassageTarget,
  suggestion: StoredSuggestion,
  range: SuggestionRange,
  source: { wording: string; excerpt: string; bases: Awaited<ReturnType<typeof chainBases>> },
): Promise<Response | null> {
  const made = suggestionRangeOf(suggestion);
  if (JSON.stringify(made) === JSON.stringify(range)) return null;
  const own = await ctx.db
    .prepare(
      "SELECT json_extract(j.value, '$.text') AS text FROM proposal_revisions r, json_each(r.changes_json) j WHERE r.set_id = ? AND r.proposal_id = ? AND r.rev = ? AND json_extract(j.value, '$.docId') = ?",
    )
    .bind(set, target.id, suggestion.source_rev, made.docId)
    .first<{ text: string }>();
  const written = own?.text ?? (await textAt(ctx.db, set, made.docId, made.sha, source.bases));
  // Where that wording is no longer kept, only the very words it was written on say where it belongs.
  const there = written === undefined ? source.excerpt === suggestion.excerpt : inPlace(written, source.wording, made, range);
  return there ? null : refuse(409, "suggestion-elsewhere");
}

export async function suggestWording(ctx: Ctx): Promise<Response> {
  const { body, db, member, now } = ctx;
  const { set, suggestionId, sourceRev } = body;
  const targetKey = body["target"];
  const range = parseSuggestionRange(body["range"]);
  const proposed = body["replacement"];
  if (
    typeof set !== "string" ||
    !SET_ID.test(set) ||
    !isUuid(suggestionId) ||
    !isRevision(sourceRev) ||
    !range ||
    !isObj(targetKey) ||
    Object.keys(targetKey).length !== 1 ||
    typeof proposed !== "string" ||
    proposed.length > 20_000 ||
    proposed.includes("\u0000") ||
    LINE_BREAKS.test(proposed) ||
    HIDDEN.test(proposed) ||
    tooDeep(proposed)
  )
    return bad();
  const selector = isUuid(targetKey["ideaId"]) ? targetKey["ideaId"] : isRevision(targetKey["number"]) ? targetKey["number"] : undefined;
  if (selector === undefined) return bad();
  if (!mayDo(member, set, "comment")) return refuse(403, "forbidden");
  const target = await targetOf(db, set, selector);
  if (!target) return refuse(404, "not-found");
  const replacement = range.startColumn === undefined ? linesOfWording(proposed).join("\n") : proposed;
  const existing = await suggestionOf(ctx, set, suggestionId);
  if (existing)
    return existing.proposal_id === target.id &&
      existing.author_fingerprint === member.fingerprint &&
      existing.source_rev === sourceRev &&
      existing.replacement === replacement &&
      JSON.stringify(suggestionRangeOf(existing)) === JSON.stringify(range)
      ? created({ suggestionId })
      : refuse(409, "conflict");
  if (target.state !== "open" || target.lock_state === "decided") return refuse(409, "locked");
  if (target.passed_first !== null) return refuse(409, "passed-first");
  if (target.declared) return refuse(409, "minority-report");
  // Competing versions related since leave the wording as it was (SPEC §5), here and for each answer below.
  if (!(await sameWording(db, set, target.id, sourceRev, target.rev))) return stale();
  // Written on a text that has since changed: its page's lines are not the ones a suggestion would replace (SPEC §5).
  const { expected, behind } = await chainBases(db, set, target.parent_id, true);
  if (behind || storedDraft(target).changes.some((c) => expected.get(c.docId) !== c.baseSha))
    return refuse(409, target.number === null ? "idea-behind" : "target-behind");
  const source = await wordingAt(ctx, set, target, range, replacement);
  if (source instanceof Response) return source;
  if (source.excerpt === replacement) return refuse(409, "text-unchanged");
  const long = lengthRefusal([{ docId: range.docId, baseSha: source.base, text: source.nextText }], source.bases);
  if (long) return long;
  return finishWrite(
    ctx,
    set,
    "comment",
    [
      targetGuard(db, set, target),
      guard(db, `EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND ${NOT_DECLARED})`, set, target.id),
      ...source.guards,
      db
        .prepare(
          "INSERT INTO passage_suggestions (suggestion_id, set_id, proposal_id, source_rev, doc_id, source_sha, start_line, end_line, start_column, end_column, excerpt, replacement, author_fingerprint, author_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(
          suggestionId,
          set,
          target.id,
          sourceRev,
          range.docId,
          range.sha,
          range.start,
          range.end,
          range.startColumn ?? null,
          range.endColumn ?? null,
          source.excerpt,
          replacement,
          member.fingerprint,
          member.name,
          now,
        ),
    ],
    { suggestionId },
  );
}

/**
 * POST /api/wording-suggestions/:id/withdraw {set}: the author alone takes back their own open suggestion while they hold a role in the
 * set (SPEC §9). It closes like a dismissal, reviewed by the author, and the text stays in the record; no edit. Anyone else's, or a
 * second withdraw, reads as not-found; a reviewed or offered one as suggestion-reviewed.
 */
export async function withdrawSuggestion(ctx: Ctx, [suggestionId]: string[]): Promise<Response> {
  const { db, member, now, body } = ctx;
  const set = body["set"];
  if (typeof set !== "string" || !SET_ID.test(set) || !isUuid(suggestionId)) return bad();
  if (!mayDo(member, set, "comment")) return refuse(403, "forbidden");
  const suggestion = await suggestionOf(ctx, set, suggestionId);
  if (!suggestion || suggestion.author_fingerprint !== member.fingerprint || suggestion.withdrawn) return refuse(404, "not-found");
  if (suggestion.reviewed_at !== null || suggestion.offered_id !== null) return refuse(409, "suggestion-reviewed");
  return finishWrite(
    ctx,
    set,
    "comment",
    [
      guard(
        db,
        "EXISTS (SELECT 1 FROM passage_suggestions WHERE set_id = ? AND suggestion_id = ? AND author_fingerprint = ? AND reviewed_at IS NULL AND offered_id IS NULL)",
        set,
        suggestionId,
        member.fingerprint,
      ),
      db
        .prepare("UPDATE passage_suggestions SET reviewed_by = ?, reviewed_at = ?, withdrawn = 1 WHERE set_id = ? AND suggestion_id = ?")
        .bind(member.name, now, set, suggestionId),
    ],
    { suggestionId },
  );
}

export async function reviewSuggestion(ctx: Ctx, [suggestionId]: string[]): Promise<Response> {
  const { db, member, now, body } = ctx;
  const { set, action, expectedRev } = body;
  const reviewedRange = parseSuggestionRange(body["reviewedRange"]);
  if (
    typeof set !== "string" ||
    !SET_ID.test(set) ||
    !isUuid(suggestionId) ||
    !isRevision(expectedRev) ||
    (action !== "accept" && action !== "dismiss") ||
    (body["reviewedRange"] !== undefined && (!reviewedRange || action !== "accept"))
  )
    return bad();
  if (!mayDo(member, set, "propose")) return refuse(403, "forbidden");
  const suggestion = await suggestionOf(ctx, set, suggestionId);
  if (!suggestion) return refuse(404, "not-found");
  const selector = await db
    .prepare(
      "SELECT p.number, i.idea_id FROM proposals p LEFT JOIN passage_ideas i ON i.set_id = p.set_id AND i.proposal_id = p.id WHERE p.set_id = ? AND p.id = ?",
    )
    .bind(set, suggestion.proposal_id)
    .first<{ number: number | null; idea_id: string }>();
  if (!selector) return refuse(404, "not-found");
  const target = await targetOf(db, set, selector.number ?? selector.idea_id);
  if (!target) return refuse(404, "not-found");
  if (!reviewsSuggestions(target, member.fingerprint, member.roles[set])) return refuse(403, "forbidden");
  if (target.lock_state !== "draft" || target.state !== "open") return refuse(409, "locked");
  if (suggestion.reviewed_at !== null || suggestion.offered_id !== null) return refuse(409, "suggestion-reviewed");
  if (!(await sameWording(db, set, target.id, expectedRev, target.rev))) return stale();
  const unreviewed = guard(
    db,
    "EXISTS (SELECT 1 FROM passage_suggestions WHERE set_id = ? AND suggestion_id = ? AND reviewed_at IS NULL AND offered_id IS NULL)",
    set,
    suggestionId,
  );
  const resolve = (revision: number | null) =>
    db
      .prepare("UPDATE passage_suggestions SET reviewed_by = ?, reviewed_at = ?, applied_rev = ? WHERE set_id = ? AND suggestion_id = ?")
      .bind(member.name, now, revision, set, suggestionId);
  // The author's authority is the target row's; the chair's, where no author can answer, is the role and that absence, re-checked with the commit.
  const byChair = chairAnswers(target);
  const sameTarget = [
    targetGuard(db, set, target),
    ...(byChair
      ? [
          roleGuard(db, member.fingerprint, set, ["chair"]),
          guard(db, `EXISTS (SELECT 1 FROM proposals p WHERE p.set_id = ? AND p.id = ? AND NOT ${PROPOSER_VOTES})`, set, target.id),
        ]
      : []),
  ];
  // A chair demoted mid-write, or whose author is back, is refused as forbidden: `finishWrite` only asks for the wider propose roles.
  const stillAbsent = async () => {
    const now = await targetOf(db, set, selector.number ?? selector.idea_id);
    return !now || chairAnswers(now);
  };
  const asReviewer = async (done: Response) =>
    done.status === 409 && byChair && !((await roleStill(db, member.fingerprint, set, ["chair"])) && (await stillAbsent()))
      ? refuse(403, "forbidden")
      : done;
  if (action === "dismiss")
    return asReviewer(
      await finishWrite(ctx, set, "propose", [...sameTarget, unreviewed, resolve(null)], { suggestionId, revision: target.rev }),
    );
  // Accepting changes the wording, which a passed-first proposal keeps as the convention passed it (SPEC §5, R13); dismissing does not.
  if (target.passed_first !== null) return refuse(409, "passed-first");
  if (await isDeclared(db, set, target.id)) return refuse(409, "minority-report");
  if (await db.prepare(CONSIDERING_BELOW).bind(set, target.id).first()) return refuse(409, "amendment-pending");
  // Relating alternatives leaves the wording as it was (SPEC §5): a suggestion written before it still applies.
  if (
    (reviewedRange && reviewedRange.docId !== suggestion.doc_id) ||
    (!reviewedRange && !(await sameWording(db, set, target.id, suggestion.source_rev, target.rev)))
  )
    return stale();
  const range = reviewedRange ?? suggestionRangeOf(suggestion);
  const source = await wordingAt(ctx, set, target, range, suggestion.replacement);
  if (source instanceof Response) return source;
  const elsewhere = await placeRefusal(ctx, set, target, suggestion, range, source);
  if (elsewhere) return elsewhere;
  const { draft, wording, nextText, bases, base } = source;
  // The length is checked on the result alone: a suggestion may shorten wording that is over the limit.
  const refusal = staleRefusal(draft.changes, bases) ?? (bases.behind ? refuse(409, "stale-base") : null);
  if (refusal) return refusal;
  if (nextText === wording || !nextText.trim()) return refuse(409, "text-unchanged");
  if (inputProblems(splitlines(nextText)).length) return bad();
  draft.changes = draft.changes.filter((c) => c.docId !== range.docId);
  if (nextText !== bases.text.get(range.docId)) draft.changes.push({ docId: range.docId, baseSha: base, text: nextText });
  if (draft.changes.length > 10 || draft.changes.reduce((total, c) => total + byteLength(c.text), 0) > MAX_TEXT)
    return refuse(413, "too-large");
  const long = lengthRefusal(draft.changes, bases) ?? (target.number === null ? growthRefusal(draft.changes, bases) : null);
  if (long) return long;
  if (draft.changes.length === 0 && (target.number !== null || target.question === "")) return refuse(409, "needs-wording");
  await retitle(db, set, draft, target, bases);
  const revision = target.rev + 1;
  const saved = await finishWrite(
    ctx,
    set,
    "propose",
    [
      ...sameTarget,
      guard(db, `EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND ${NOT_DECLARED})`, set, target.id),
      guard(db, `NOT EXISTS (${CONSIDERING_BELOW})`, set, target.id),
      unreviewed,
      ...baseGuards(db, set, [...draft.changes, { docId: range.docId, baseSha: base, text: nextText }], bases),
      revisionRow(db, set, target.id, revision, "edit", ctx, draft, { origin: target.origin_text, report: target.report_number }),
      db.prepare("UPDATE proposals SET current_rev = ?, updated_at = ? WHERE set_id = ? AND id = ?").bind(revision, now, set, target.id),
      resolve(revision),
    ],
    { suggestionId, revision },
    target.number === null ? undefined : wordingPatch(ctx, set, target.id, draft),
  );
  // Accepting on a filed draft changes its wording: an automatic review follows, as for an edit.
  if (saved.status === 201 && target.number !== null) scheduleAutoReview(ctx, set, target.number, revision);
  return asReviewer(saved);
}

/** The normal amendment writer links a reviewed suggestion in the same transaction that creates the amendment. */
export async function prepareSuggestionOffer(
  ctx: Ctx,
  set: string,
  parent: unknown,
  draft: Draft,
): Promise<undefined | Response | { credit: string | null; guards: D1Statement[]; link(id: string): D1Statement }> {
  const input = ctx.body["suggestionOffer"];
  if (input === undefined) return undefined;
  if (
    !isRevision(parent) ||
    !isObj(input) ||
    Object.keys(input).length !== 3 ||
    !isUuid(input["suggestionId"]) ||
    !isRevision(input["expectedRev"])
  )
    return bad();
  const { suggestionId, expectedRev } = input;
  const range = parseSuggestionRange(input["range"]);
  if (!range) return bad();
  const { db, member } = ctx;
  const [suggestion, target] = await Promise.all([suggestionOf(ctx, set, suggestionId), targetOf(db, set, parent)]);
  if (!target || !suggestion || suggestion.proposal_id !== target.id || range.docId !== suggestion.doc_id) return refuse(404, "not-found");
  if (suggestion.offered_id !== null) {
    const existing = await db
      .prepare(
        "SELECT p.number, r.title, r.sections_json, r.blanks_json, r.alternatives_json, r.condition_text, r.changes_json FROM proposals p JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = 1 WHERE p.set_id = ? AND p.id = ? AND p.parent_id = ? AND p.proposer_fingerprint = ?",
      )
      .bind(set, suggestion.offered_id, target.id, member.fingerprint)
      .first<Parameters<typeof storedDraft>[0] & { number: number }>();
    return existing && JSON.stringify(storedDraft(existing)) === JSON.stringify(draft)
      ? created({ id: suggestion.offered_id, number: existing.number, revision: 1 })
      : refuse(409, "suggestion-reviewed");
  }
  // Open or dismissed may still go to the committee; used and withdrawn may not.
  if (suggestion.applied_rev !== null || suggestion.withdrawn) return refuse(409, "suggestion-reviewed");
  if (target.state !== "open" || target.lock_state === "decided" || !(await sameWording(db, set, target.id, expectedRev, target.rev)))
    return stale();
  const source = await wordingAt(ctx, set, target, range, suggestion.replacement);
  if (source instanceof Response) return source;
  const elsewhere = await placeRefusal(ctx, set, target, suggestion, range, source);
  if (elsewhere) return elsewhere;
  const submitted = draft.changes[0];
  const replacement = source.nextText;
  if (
    draft.changes.length !== 1 ||
    !submitted ||
    submitted.docId !== range.docId ||
    submitted.baseSha !== range.sha ||
    submitted.text !== replacement ||
    replacement === source.wording
  )
    return refuse(409, "suggestion-wording-changed");
  // Put to the committee by someone else, the amendment credits the suggester, except where names are hidden (SPEC §20).
  const visibility =
    suggestion.author_fingerprint === member.fingerprint
      ? null
      : ((await db.prepare("SELECT visibility FROM instance_settings WHERE id = 1").first<{ visibility: string }>())?.visibility ??
        "redacted");
  return {
    credit: visibility === null || visibility === "redacted" ? null : `${SUGGESTED_BY}${suggestion.author_name}`,
    guards: [
      ...(visibility === null ? [] : [guard(db, "EXISTS (SELECT 1 FROM instance_settings WHERE id = 1 AND visibility = ?)", visibility)]),
      targetGuard(db, set, target),
      ...source.guards,
      ...baseGuards(db, set, [], source.bases),
      guard(
        db,
        "EXISTS (SELECT 1 FROM passage_suggestions WHERE set_id = ? AND suggestion_id = ? AND offered_id IS NULL AND applied_rev IS NULL AND withdrawn = 0)",
        set,
        suggestionId,
      ),
    ],
    link: (id) =>
      db.prepare("UPDATE passage_suggestions SET offered_id = ? WHERE set_id = ? AND suggestion_id = ?").bind(id, set, suggestionId),
  };
}
