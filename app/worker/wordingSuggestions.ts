import { buildFileText } from "../src/core/edit/draft";
import { linesOfWording, spliceRange } from "../src/core/edit/split";
import { sha256Hex } from "../src/core/hash";
import { inputProblems } from "../src/core/merge/blank-lines";
import { splitlines } from "../src/core/merge/merge";
import { IDEA_ID, type PassageRange } from "../src/core/passageIdeas";
import { excerptOf, finishWrite, parseRange, storedDraft, targetGuard, targetOf, type PassageTarget } from "./passageIdeas";
import { baseGuards, baseRefusal, chainBases, MAX_TEXT, revisionRow, type Draft } from "./propose";
import type { D1Statement } from "./d1";
import { refuse } from "./read";
import { LINE_BREAKS, SET_ID, byteLength, created, guard, isObj, mayDo, type Ctx } from "./writeKit";

const bad = () => refuse(400, "bad-request");
const stale = () => refuse(409, "stale-suggestion");
const isRevision = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const isUuid = (value: unknown): value is string => typeof value === "string" && IDEA_ID.test(value);

type StoredSuggestion = {
  proposal_id: string; source_rev: number; doc_id: string; source_sha: string; start_line: number; end_line: number;
  replacement: string; author_fingerprint: string; reviewed_at: string | null; applied_rev: number | null; offered_id: string | null;
};
const suggestionOf = (ctx: Ctx, set: string, id: string) =>
  ctx.db.prepare("SELECT * FROM passage_suggestions WHERE set_id = ? AND suggestion_id = ?").bind(set, id).first<StoredSuggestion>();
const stampOf = (suggestion: StoredSuggestion): PassageRange =>
  ({ docId: suggestion.doc_id, sha: suggestion.source_sha, start: suggestion.start_line, end: suggestion.end_line });

async function wordingAt(ctx: Ctx, set: string, target: PassageTarget, range: PassageRange) {
  const draft = storedDraft(target);
  const own = draft.changes.find((c) => c.docId === range.docId);
  const bases = await chainBases(ctx.db, set, target.parent_id, true);
  const wording = own?.text ?? bases.text.get(range.docId);
  const base = bases.expected.get(range.docId);
  if (wording === undefined || base === undefined || await sha256Hex(wording) !== range.sha) return stale();
  const excerpt = excerptOf(wording, range);
  if (excerpt === undefined) return bad();
  return {
    draft, wording, excerpt, bases, base,
    guards: own ? [] : baseGuards(ctx.db, set, [{ docId: range.docId, baseSha: base, text: wording }], bases),
  };
}

export async function suggestWording(ctx: Ctx): Promise<Response> {
  const { body, db, member, now } = ctx;
  const { set, suggestionId, sourceRev } = body;
  const targetKey = body["target"];
  const range = parseRange(body["range"]);
  const proposed = body["replacement"];
  if (typeof set !== "string" || !SET_ID.test(set) || !isUuid(suggestionId) || !isRevision(sourceRev) || !range
      || !isObj(targetKey) || Object.keys(targetKey).length !== 1 || typeof proposed !== "string" || proposed.length > 20_000
      || proposed.includes("\u0000") || LINE_BREAKS.test(proposed)) return bad();
  const selector = isUuid(targetKey["ideaId"]) ? targetKey["ideaId"] : isRevision(targetKey["number"]) ? targetKey["number"] : undefined;
  if (selector === undefined) return bad();
  if (!mayDo(member, set, "comment")) return refuse(403, "forbidden");
  const target = await targetOf(db, set, selector);
  if (!target) return refuse(404, "not-found");
  const replacement = linesOfWording(proposed).join("\n");
  const existing = await suggestionOf(ctx, set, suggestionId);
  if (existing) return existing.proposal_id === target.id && existing.author_fingerprint === member.fingerprint
    && existing.source_rev === sourceRev && existing.replacement === replacement
    && JSON.stringify(stampOf(existing)) === JSON.stringify(range) ? created({ suggestionId }) : refuse(409, "conflict");
  if (target.state !== "open" || target.lock_state === "decided") return refuse(409, "locked");
  if (target.rev !== sourceRev) return stale();
  const source = await wordingAt(ctx, set, target, range);
  if (source instanceof Response) return source;
  if (splitlines(source.wording).slice(range.start, range.end).join("\n") === replacement) return refuse(409, "text-unchanged");
  return finishWrite(ctx, set, "comment", [
    targetGuard(db, set, target), ...source.guards,
    db.prepare("INSERT INTO passage_suggestions (suggestion_id, set_id, proposal_id, source_rev, doc_id, source_sha, start_line, end_line, excerpt, replacement, author_fingerprint, author_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(suggestionId, set, target.id, sourceRev, range.docId, range.sha, range.start, range.end, source.excerpt, replacement, member.fingerprint, member.name, now),
  ], { suggestionId });
}

export async function reviewSuggestion(ctx: Ctx, [suggestionId]: string[]): Promise<Response> {
  const { db, member, now, body } = ctx;
  const { set, action, expectedRev } = body;
  const reviewedRange = parseRange(body["reviewedRange"]);
  if (typeof set !== "string" || !SET_ID.test(set) || !isUuid(suggestionId) || !isRevision(expectedRev)
      || (action !== "accept" && action !== "dismiss") || (body["reviewedRange"] !== undefined && (!reviewedRange || action !== "accept"))) return bad();
  if (!mayDo(member, set, "propose")) return refuse(403, "forbidden");
  const suggestion = await suggestionOf(ctx, set, suggestionId);
  if (!suggestion) return refuse(404, "not-found");
  const selector = await db.prepare("SELECT p.number, i.idea_id FROM proposals p LEFT JOIN passage_ideas i ON i.set_id = p.set_id AND i.proposal_id = p.id WHERE p.set_id = ? AND p.id = ?")
    .bind(set, suggestion.proposal_id).first<{ number: number | null; idea_id: string }>();
  if (!selector) return refuse(404, "not-found");
  const target = await targetOf(db, set, selector.number ?? selector.idea_id);
  if (!target) return refuse(404, "not-found");
  if (target.proposer_fingerprint !== member.fingerprint) return refuse(403, "forbidden");
  if (target.lock_state !== "draft" || target.state !== "open") return refuse(409, "locked");
  if (suggestion.reviewed_at !== null || suggestion.offered_id !== null) return refuse(409, "suggestion-reviewed");
  if (target.rev !== expectedRev) return stale();
  const unreviewed = guard(db, "EXISTS (SELECT 1 FROM passage_suggestions WHERE set_id = ? AND suggestion_id = ? AND reviewed_at IS NULL AND offered_id IS NULL)", set, suggestionId);
  const resolve = (revision: number | null) => db.prepare("UPDATE passage_suggestions SET reviewed_by = ?, reviewed_at = ?, applied_rev = ? WHERE set_id = ? AND suggestion_id = ?")
    .bind(member.name, now, revision, set, suggestionId);
  const sameTarget = targetGuard(db, set, target);
  if (action === "dismiss") return finishWrite(ctx, set, "propose", [sameTarget, unreviewed, resolve(null)], { suggestionId, revision: expectedRev });
  if ((reviewedRange && reviewedRange.docId !== suggestion.doc_id) || (!reviewedRange && expectedRev !== suggestion.source_rev)) return stale();
  const range = reviewedRange ?? stampOf(suggestion);
  const source = await wordingAt(ctx, set, target, range);
  if (source instanceof Response) return source;
  const { draft, wording, bases, base } = source;
  const refusal = baseRefusal(draft.changes, bases);
  if (refusal) return refusal;
  const lines = spliceRange(splitlines(wording), range.start, range.end, suggestion.replacement);
  const nextText = buildFileText(wording, lines);
  if (nextText === wording || !nextText.trim()) return refuse(409, "text-unchanged");
  if (inputProblems(lines).length) return bad();
  draft.changes = draft.changes.filter((c) => c.docId !== range.docId);
  if (nextText !== bases.text.get(range.docId)) draft.changes.push({ docId: range.docId, baseSha: base, text: nextText });
  if (draft.changes.length > 10 || draft.changes.reduce((total, c) => total + byteLength(c.text), 0) > MAX_TEXT) return refuse(413, "too-large");
  if (target.number !== null && draft.changes.length === 0) return refuse(409, "needs-wording");
  const revision = expectedRev + 1;
  return finishWrite(ctx, set, "propose", [
    sameTarget, unreviewed, ...baseGuards(db, set, [...draft.changes, { docId: range.docId, baseSha: base, text: nextText }], bases),
    revisionRow(db, set, target.id, revision, "edit", ctx, draft, { origin: target.origin_text, report: target.report_number }),
    db.prepare("UPDATE proposals SET current_rev = ?, updated_at = ? WHERE set_id = ? AND id = ?").bind(revision, now, set, target.id),
    resolve(revision),
  ], { suggestionId, revision });
}


/** The normal amendment writer links a reviewed suggestion in the same transaction that creates the amendment. */
export async function prepareSuggestionOffer(
  ctx: Ctx, set: string, parent: unknown, draft: Draft,
): Promise<undefined | Response | { guards: D1Statement[]; link(id: string): D1Statement }> {
  const input = ctx.body["suggestionOffer"];
  if (input === undefined) return undefined;
  if (!isRevision(parent) || !isObj(input) || Object.keys(input).length !== 3
      || !isUuid(input["suggestionId"]) || !isRevision(input["expectedRev"])) return bad();
  const { suggestionId, expectedRev } = input;
  const range = parseRange(input["range"]);
  if (!range) return bad();
  const { db, member } = ctx;
  const [suggestion, target] = await Promise.all([suggestionOf(ctx, set, suggestionId), targetOf(db, set, parent)]);
  if (!target || !suggestion || suggestion.proposal_id !== target.id || range.docId !== suggestion.doc_id) return refuse(404, "not-found");
  if (suggestion.offered_id !== null) {
    const existing = await db.prepare("SELECT p.number, r.title, r.sections_json, r.blanks_json, r.alternatives_json, r.condition_text, r.changes_json FROM proposals p JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = 1 WHERE p.set_id = ? AND p.id = ? AND p.parent_id = ? AND p.proposer_fingerprint = ?")
      .bind(set, suggestion.offered_id, target.id, member.fingerprint).first<Parameters<typeof storedDraft>[0] & { number: number }>();
    return existing && JSON.stringify(storedDraft(existing)) === JSON.stringify(draft)
      ? created({ id: suggestion.offered_id, number: existing.number, revision: 1 }) : refuse(409, "suggestion-reviewed");
  }
  if (suggestion.reviewed_at !== null) return refuse(409, "suggestion-reviewed");
  if (target.state !== "open" || target.lock_state !== "considering" || target.rev !== expectedRev) return stale();
  const source = await wordingAt(ctx, set, target, range);
  if (source instanceof Response) return source;
  const submitted = draft.changes[0];
  const replacement = buildFileText(source.wording, spliceRange(splitlines(source.wording), range.start, range.end, suggestion.replacement));
  if (draft.changes.length !== 1 || !submitted || submitted.docId !== range.docId
      || submitted.baseSha !== range.sha || submitted.text !== replacement || replacement === source.wording) return refuse(409, "suggestion-wording-changed");
  return {
    guards: [
      targetGuard(db, set, target), ...source.guards,
      ...baseGuards(db, set, [], source.bases),
      guard(db, "EXISTS (SELECT 1 FROM passage_suggestions WHERE set_id = ? AND suggestion_id = ? AND reviewed_at IS NULL AND offered_id IS NULL)", set, suggestionId),
    ],
    link: (id) => db.prepare("UPDATE passage_suggestions SET offered_id = ? WHERE set_id = ? AND suggestion_id = ?").bind(id, set, suggestionId),
  };
}
