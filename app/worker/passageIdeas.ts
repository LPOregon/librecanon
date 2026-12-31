import { CONSIDERING_BELOW } from "./lifecycle";
import { deriveState, type Lock, type StatusConfig } from "../core/deriveState";
import { nextLetter } from "../core/ids";
import { namesReader } from "../core/mentions";
import { splitlines } from "../core/merge/merge";
import {
  IDEA_ID,
  type IdeaDetail,
  type IdeaReply,
  type IdeaSummary,
  type PassageRange,
  type SuggestionRange,
  type PassageRecord,
  quoteWithin,
  SUGGESTED_BY,
  type WordingSuggestion,
} from "../core/passageIdeas";
import type { D1, D1Statement } from "./d1";
import { alternativesRefusal, baseGuards, baseRefusal, chainBases, growthRefusal, parseDraft, revisionRow, type Draft } from "./propose";
import { privately, refuse, type ReadDeps } from "./read";
import { restage, retitle } from "./rebase";
import { scheduleAutoReview } from "./review";
import { commitStored, filingPatch, revisionOnly, type Patch } from "./stored";
import {
  MAY,
  SET_ID,
  bump,
  created,
  guard,
  holds,
  isObj,
  mayDo,
  oneLine,
  readVersion,
  roleGuard,
  roleStill,
  text,
  type Ctx,
} from "./writeKit";

const HEX_SHA = /^[0-9a-f]{64}$/;
const NUMBER = /^[1-9]\d{0,9}$/;
const bad = () => refuse(400, "bad-request");
const json = (data: unknown) => Response.json(data, { headers: { "cache-control": "private, no-store" } });

export function parseRange(value: unknown): PassageRange | undefined {
  if (!isObj(value) || Object.keys(value).length !== 4) return undefined;
  const { docId, sha, start, end } = value;
  if (
    typeof docId !== "string" ||
    !SET_ID.test(docId) ||
    typeof sha !== "string" ||
    !HEX_SHA.test(sha) ||
    typeof start !== "number" ||
    !Number.isSafeInteger(start) ||
    start < 0 ||
    typeof end !== "number" ||
    !Number.isSafeInteger(end) ||
    end <= start
  )
    return undefined;
  return { docId, sha, start, end };
}

export function parseSuggestionRange(value: unknown): SuggestionRange | undefined {
  if (!isObj(value)) return undefined;
  if (Object.keys(value).length === 4) return parseRange(value);
  const { startColumn, endColumn, ...lines } = value;
  const range = parseRange(lines);
  if (
    !range ||
    typeof startColumn !== "number" ||
    typeof endColumn !== "number" ||
    !Number.isSafeInteger(startColumn) ||
    !Number.isSafeInteger(endColumn) ||
    startColumn < 0 ||
    endColumn < 0
  )
    return undefined;
  return { ...range, startColumn, endColumn };
}

export function suggestionRangeOf(row: {
  doc_id: string;
  source_sha: string;
  start_line: number;
  end_line: number;
  start_column: number | null;
  end_column: number | null;
}): SuggestionRange {
  const range = { docId: row.doc_id, sha: row.source_sha, start: row.start_line, end: row.end_line };
  return row.start_column === null || row.end_column === null
    ? range
    : { ...range, startColumn: row.start_column, endColumn: row.end_column };
}

export function excerptOf(source: string, { start, end }: PassageRange): string | undefined {
  const lines = splitlines(source);
  if (end > lines.length) return undefined;
  const excerpt = lines.slice(start, end).join("\n");
  return excerpt.trim() && excerpt.length <= 20_000 ? excerpt : undefined;
}

type RevisionRow = {
  rev: number;
  title: string;
  editor_name: string;
  created_at: string;
  reason: string;
  changes_json: string;
  sections_json: string;
  blanks_json: string;
  alternatives_json: string;
  condition_text: string | null;
  origin_text: string | null;
  report_number: string | null;
};
export type PassageTarget = RevisionRow & {
  id: string;
  number: number | null;
  current_rev: number;
  /** The oldest revision with this one's wording: only `relate` revisions (alternatives) follow it. */
  wording_from: number;
  filed_rev: number | null;
  parent_id: string | null;
  proposer_name: string;
  proposer_fingerprint: string | null;
  /** The proposer is still a member or the chair here. */
  proposer_votes: number;
  state: string;
  lock_state: Lock;
  passed_first: string | null;
  declared: number;
  idea_id: string | null;
  doc_id: string;
  base_sha: string;
  start_line: number;
  end_line: number;
  question: string;
  quote: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
};
type SuggestionRow = {
  suggestion_id: string;
  source_rev: number;
  doc_id: string;
  source_sha: string;
  start_line: number;
  end_line: number;
  start_column: number | null;
  end_column: number | null;
  excerpt: string;
  replacement: string;
  author_name: string;
  created_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  applied_rev: number | null;
  offered_id: string | null;
  withdrawn: number;
  mine: number;
  applied_reason?: string | null;
  reworded_rev?: number | null;
};
type SummaryRow = Pick<
  PassageTarget,
  "id" | "number" | "title" | "proposer_name" | "created_at" | "doc_id" | "base_sha" | "start_line" | "end_line" | "resolved_at" | "quote"
> & {
  idea_id: string;
  earlier_text?: string | null;
  changes_json?: string | null;
  worded?: number;
  filed_for_you?: number;
  mine?: number;
  reply_count?: number;
  suggestion_json?: string | null;
};
/** With `proposals p`: its proposer is a member or the chair of the set. */
export const PROPOSER_VOTES =
  "EXISTS (SELECT 1 FROM member_roles h WHERE h.set_id = p.set_id AND h.fingerprint = p.proposer_fingerprint AND h.role IN ('member', 'chair'))";
// With its vote open the current revision is still the wording being voted on: only the committee's own acts write one then (SPEC §5).
const TARGET_ROWS = `SELECT p.id, p.number, p.current_rev, p.filed_rev, p.parent_id, p.proposer_name, p.proposer_fingerprint, p.state, p.lock_state, p.passed_first, EXISTS (SELECT 1 FROM minority_reports m WHERE m.set_id = p.set_id AND m.proposal_id = p.id) AS declared, ${PROPOSER_VOTES} AS proposer_votes, r.*, (SELECT MAX(w.rev) FROM proposal_revisions w WHERE w.set_id = p.set_id AND w.proposal_id = p.id AND w.rev <= r.rev AND w.reason NOT IN ('relate', 'title')) AS wording_from, i.idea_id, i.doc_id, i.base_sha, i.start_line, i.end_line, i.question, i.quote, i.resolved_by, i.resolved_at
  FROM proposals p
  JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev
  LEFT JOIN passage_ideas i ON i.set_id = p.set_id AND i.proposal_id = p.id`;

const SUGGESTIONS =
  "SELECT suggestion_id, source_rev, doc_id, source_sha, start_line, end_line, start_column, end_column, excerpt, replacement, author_name, created_at, reviewed_by, reviewed_at, applied_rev, offered_id, withdrawn, (author_fingerprint = ?1) AS mine, (SELECT r.reason FROM proposal_revisions r WHERE r.set_id = passage_suggestions.set_id AND r.proposal_id = passage_suggestions.proposal_id AND r.rev = passage_suggestions.applied_rev) AS applied_reason, (SELECT MAX(r.rev) FROM proposal_revisions r WHERE r.set_id = passage_suggestions.set_id AND r.proposal_id = passage_suggestions.proposal_id AND r.rev > passage_suggestions.applied_rev AND r.reason IN ('edit', 'fold', 'agree')) AS reworded_rev FROM passage_suggestions";

export function storedDraft(row: RevisionRow): Draft {
  return {
    title: row.title,
    sections: (JSON.parse(row.sections_json) as Draft["sections"]).map(({ heading, text }) => ({ heading, text })),
    blanks: JSON.parse(row.blanks_json),
    alternatives: JSON.parse(row.alternatives_json),
    ...(row.condition_text !== null && { condition: row.condition_text }),
    changes: (JSON.parse(row.changes_json) as Draft["changes"]).map(({ docId, baseSha, text }) => ({ docId, baseSha, text })),
  };
}

type Proposer = Pick<PassageTarget, "number" | "proposer_fingerprint" | "proposer_votes">;
/** No author is there to answer for a proposal: it was imported without one, or its author is no longer a member or the chair. An idea
 *  not yet filed stays its author's, whose role may never have voted. */
export const chairAnswers = (target: Proposer): boolean =>
  target.proposer_fingerprint === null || (target.number !== null && !target.proposer_votes);

/** Who accepts or dismisses a proposal's suggestions (SPEC §9): its author; the set's chair only where none can answer. */
export const reviewsSuggestions = (target: Proposer, fingerprint: string, role: string | null | undefined): boolean =>
  chairAnswers(target) ? role === "chair" : target.proposer_fingerprint === fingerprint;

export function targetOf(db: D1, set: string, selector: string | number): Promise<PassageTarget | null> {
  const key = typeof selector === "number" ? "p.number" : "i.idea_id";
  return db.prepare(`${TARGET_ROWS} WHERE p.set_id = ? AND ${key} = ?`).bind(set, selector).first<PassageTarget>();
}

function anchorOf(row: Pick<SummaryRow, "doc_id" | "base_sha" | "start_line" | "end_line">): PassageRange {
  return { docId: row.doc_id, sha: row.base_sha, start: row.start_line, end: row.end_line };
}

function summary(row: SummaryRow): IdeaSummary {
  const anchor = anchorOf(row);
  // Only the list read passes changes_json: an open unfiled idea's wording for this document (SPEC §20). A resolved one says only that it has some.
  const wording =
    row.number === null && row.changes_json
      ? (JSON.parse(row.changes_json) as Draft["changes"])
          .filter((c) => c.docId === row.doc_id)
          .map(({ docId, baseSha, text }) => ({ docId, baseSha, text }))
      : [];
  const worded = row.worded === 1;
  const earlierExcerpt = row.earlier_text ? excerptOf(row.earlier_text, anchor) : undefined;
  return {
    ideaId: row.idea_id,
    title: row.title,
    author: row.proposer_name,
    at: row.created_at,
    anchor,
    resolvedAt: row.resolved_at,
    ...(row.quote !== null && { quote: row.quote }),
    filed: row.number === null ? null : { id: row.id, number: row.number },
    ...(row.filed_for_you === 1 && { filedForYou: true as const }),
    ...(row.mine === 1 && { mine: true as const }),
    ...(row.reply_count && { replyCount: row.reply_count }),
    ...(earlierExcerpt && { earlierExcerpt }),
    ...(wording.length && { changes: wording }),
    ...(worded && { worded }),
    ...(!wording.length && !worded && row.suggestion_json && { suggestion: suggestionOf(row.suggestion_json) }),
  };
}

/** Rows of `sha` and `text` as the `earlierTexts` of an answer; nothing when there are none. */
const earlierTexts = (rows: { results: unknown[] } | undefined): { earlierTexts?: Record<string, string> } => {
  const texts = (rows?.results ?? []) as { sha: string; text: string }[];
  return texts.length ? { earlierTexts: Object.fromEntries(texts.map(({ sha, text }) => [sha, text])) } : {};
};

/** The newest open wording suggestion on an idea with no wording, for its margin card's Show change (list read only, SPEC §20). */
function suggestionOf(json: string): NonNullable<IdeaSummary["suggestion"]> {
  const row = JSON.parse(json) as Parameters<typeof suggestionRangeOf>[0] & { replacement: string };
  return { range: suggestionRangeOf(row), replacement: row.replacement };
}

function viewSuggestion(row: SuggestionRow): WordingSuggestion {
  return {
    suggestionId: row.suggestion_id,
    sourceRev: row.source_rev,
    author: row.author_name,
    at: row.created_at,
    range: suggestionRangeOf(row),
    excerpt: row.excerpt,
    replacement: row.replacement,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    appliedRev: row.applied_rev,
    ...(row.reworded_rev != null && { rewordedRev: row.reworded_rev }),
    offeredId: row.offered_id,
    ...(row.mine === 1 && { mine: true }),
    disposition: dispositionOf(row),
  };
}

function dispositionOf(
  row: Pick<SuggestionRow, "withdrawn" | "applied_rev" | "applied_reason" | "reviewed_at">,
): WordingSuggestion["disposition"] {
  if (row.withdrawn) return "withdrawn";
  if (row.applied_rev !== null) return row.applied_reason === "agree" ? "recorded" : "accepted";
  return row.reviewed_at !== null ? "dismissed" : "open";
}

/** The text each document would be written on now, by hash, and whether wording, or wording it amends, was written on another (SPEC §5).
 *  An open page asks every few seconds, so only an amendment reads and hashes the texts it is written on. */
async function basesNow(
  db: D1,
  set: string,
  parentId: string | null,
  changes: Draft["changes"],
): Promise<{ behind: boolean; shas: Map<string, string> }> {
  if (parentId !== null) {
    const { behind, expected } = await chainBases(db, set, parentId);
    return { behind: behind || changes.some((c) => expected.get(c.docId) !== c.baseSha), shas: expected };
  }
  const { results } = await db.prepare("SELECT id, sha FROM documents WHERE set_id = ?").bind(set).all<{ id: string; sha: string }>();
  const shas = new Map(results.map((d) => [d.id, d.sha]));
  return { behind: changes.some((c) => shas.get(c.docId) !== c.baseSha), shas };
}

export async function readPassageIdeas(request: Request, deps: ReadDeps): Promise<Response> {
  const who = await deps.verify(request);
  if (who instanceof Response) return privately(who);
  const params = new URL(request.url).searchParams;
  const set = params.get("set");
  const [doc, idea, number] = ["doc", "idea", "number"].map((key) => params.get(key));
  if (
    !set ||
    !SET_ID.test(set) ||
    [...params].length !== 2 ||
    [doc, idea, number].filter((value) => value != null).length !== 1 ||
    (doc != null && !SET_ID.test(doc)) ||
    (idea != null && !IDEA_ID.test(idea)) ||
    (number != null && !NUMBER.test(number))
  )
    return bad();
  const print = await deps.fingerprint(who.email).catch(() => null);
  if (!print) return refuse(500, "not-configured");
  const { db } = deps;
  // A single read transaction holds role, target and payload at the same version.
  const access = "EXISTS (SELECT 1 FROM member_roles WHERE fingerprint = ?1 AND set_id = ?2)";
  const context = `SELECT data_version AS dataVersion, (SELECT role FROM member_roles WHERE fingerprint = ?1 AND set_id = ?2) AS role, (SELECT name FROM members WHERE fingerprint = ?1) AS name FROM instance_settings WHERE id = 1`;
  const key = idea != null ? "i.idea_id" : "p.number";
  const filter = `p.set_id = ?2 AND ${key} = ?3 AND ${access}`;
  const scope = `(SELECT p.id FROM proposals p LEFT JOIN passage_ideas i ON i.set_id = p.set_id AND i.proposal_id = p.id WHERE ${filter})`;
  const signed = db.prepare(context).bind(print, set);
  try {
    if (doc != null) {
      const [ctx, result, named, roster, earlier] = (await db.batch([
        signed,
        db
          .prepare(
            `SELECT p.id, p.number, p.proposer_name, p.created_at, r.title, i.idea_id, i.doc_id, i.base_sha, i.start_line, i.end_line, i.quote, i.resolved_at, b.text AS earlier_text, CASE WHEN p.number IS NULL AND i.resolved_at IS NULL THEN r.changes_json END AS changes_json, p.number IS NULL AND i.resolved_at IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(r.changes_json) e WHERE json_extract(e.value, '$.docId') = i.doc_id) AS worded, EXISTS (SELECT 1 FROM proposal_revisions a JOIN proposal_revisions z ON z.set_id = a.set_id AND z.proposal_id = a.proposal_id AND z.rev = p.filed_rev WHERE a.set_id = p.set_id AND a.proposal_id = p.id AND a.rev = 1 AND a.editor_fingerprint = ?1 AND z.editor_fingerprint <> ?1) AS filed_for_you, (p.number IS NULL AND p.proposer_fingerprint = ?1) AS mine, (SELECT COUNT(*) FROM comments c WHERE c.set_id = p.set_id AND c.proposal_id = p.id AND c.committee_only = 1) AS reply_count,
            CASE WHEN p.number IS NULL AND i.resolved_at IS NULL THEN (SELECT json_object('doc_id', s.doc_id, 'source_sha', s.source_sha, 'start_line', s.start_line, 'end_line', s.end_line, 'start_column', s.start_column, 'end_column', s.end_column, 'replacement', s.replacement)
              FROM passage_suggestions s WHERE s.set_id = p.set_id AND s.proposal_id = p.id AND s.doc_id = i.doc_id AND s.source_rev <= p.current_rev
              AND NOT EXISTS (SELECT 1 FROM proposal_revisions w WHERE w.set_id = p.set_id AND w.proposal_id = p.id AND w.rev > s.source_rev AND w.rev <= p.current_rev AND w.reason NOT IN ('relate', 'title'))
              AND s.reviewed_at IS NULL AND s.applied_rev IS NULL AND s.offered_id IS NULL ORDER BY s.rowid DESC LIMIT 1) END AS suggestion_json
          FROM passage_ideas i JOIN proposals p ON p.set_id = i.set_id AND p.id = i.proposal_id
          JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev
          JOIN documents d ON d.set_id = i.set_id AND d.id = i.doc_id
          LEFT JOIN base_texts b ON b.set_id = i.set_id AND b.doc_id = i.doc_id AND b.sha = i.base_sha AND b.sha <> d.sha
          WHERE p.set_id = ?2 AND i.doc_id = ?3 AND ${access} ORDER BY p.updated_at DESC, i.idea_id`,
          )
          .bind(print, set, doc),
        // Bodies that may name the reader and that they have not replied after, never sent on. Revision 1 keeps the question's author: filing can move proposer_fingerprint.
        db
          .prepare(
            `SELECT i.idea_id, i.question AS body, f.created_at, f.editor_name AS author FROM passage_ideas i
          JOIN proposal_revisions f ON f.set_id = i.set_id AND f.proposal_id = i.proposal_id AND f.rev = 1
          WHERE i.set_id = ?2 AND i.doc_id = ?3 AND f.editor_fingerprint IS NOT ?1 AND instr(i.question, '@') > 0 AND ${access}
          AND NOT EXISTS (SELECT 1 FROM comments o WHERE o.set_id = i.set_id AND o.proposal_id = i.proposal_id AND o.committee_only = 1 AND o.author_fingerprint = ?1)
          UNION ALL SELECT i.idea_id, c.body, c.created_at, c.author_name FROM passage_ideas i
          JOIN comments c ON c.set_id = i.set_id AND c.proposal_id = i.proposal_id AND c.committee_only = 1
          WHERE i.set_id = ?2 AND i.doc_id = ?3 AND c.author_fingerprint IS NOT ?1 AND instr(c.body, '@') > 0 AND ${access}
          AND NOT EXISTS (SELECT 1 FROM comments o WHERE o.set_id = i.set_id AND o.proposal_id = i.proposal_id AND o.committee_only = 1 AND o.author_fingerprint = ?1 AND o.id > c.id)`,
          )
          .bind(print, set, doc),
        db
          .prepare(`SELECT m.name FROM member_roles r JOIN members m ON m.fingerprint = r.fingerprint WHERE r.set_id = ?2 AND ${access}`)
          .bind(print, set),
        // Open wording is placed on today's text from the one it was written on (SPEC §9): each such text once.
        db
          .prepare(
            `SELECT b.sha, b.text FROM base_texts b JOIN documents d ON d.set_id = b.set_id AND d.id = b.doc_id AND d.sha <> b.sha
          WHERE b.set_id = ?2 AND b.doc_id = ?3 AND ${access} AND b.sha IN (SELECT json_extract(e.value, '$.baseSha') FROM passage_ideas i
          JOIN proposals p ON p.set_id = i.set_id AND p.id = i.proposal_id AND p.number IS NULL
          JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev, json_each(r.changes_json) e
          WHERE i.set_id = ?2 AND i.doc_id = ?3 AND i.resolved_at IS NULL AND json_extract(e.value, '$.docId') = ?3)`,
          )
          .bind(print, set, doc),
      ])) as { results: unknown[] }[];
      const auth = ctx?.results[0] as { role: string | null; name: string; dataVersion: number } | undefined;
      if (!auth?.role) return refuse(403, "forbidden");
      const people = roster?.results as { name: string }[];
      const mentions = new Map<string, { mentionedAt: string; mentionedBy: string }>();
      for (const row of named?.results as { idea_id: string; body: string; created_at: string; author: string }[])
        if (
          row.created_at > (mentions.get(row.idea_id)?.mentionedAt ?? "") &&
          namesReader(row.body, { name: auth.name, role: auth.role }, people)
        )
          mentions.set(row.idea_id, { mentionedAt: row.created_at, mentionedBy: row.author });
      const ideas = (result?.results as SummaryRow[]).map((row) => ({ ...summary(row), ...mentions.get(row.idea_id) }));
      return json({ dataVersion: auth.dataVersion, ideas, ...earlierTexts(earlier) });
    }
    const selector = idea ?? Number(number);
    const [ctx, item, history, internalReplies, suggestions, excerpt, earlier] = (await db.batch([
      signed,
      db.prepare(`${TARGET_ROWS} WHERE ${filter}`).bind(print, set, selector),
      db
        .prepare(
          `SELECT * FROM proposal_revisions WHERE set_id = ?2 AND proposal_id = ${scope} AND EXISTS (SELECT 1 FROM passage_ideas WHERE set_id = ?2 AND proposal_id = proposal_revisions.proposal_id) ORDER BY rev`,
        )
        .bind(print, set, selector),
      db
        .prepare(
          `SELECT reply_id AS replyId, author_name AS author, body, created_at AS at FROM comments WHERE set_id = ?2 AND proposal_id = ${scope} AND committee_only = 1 ORDER BY id`,
        )
        .bind(print, set, selector),
      db.prepare(`${SUGGESTIONS} WHERE set_id = ?2 AND proposal_id = ${scope} ORDER BY rowid`).bind(print, set, selector),
      db
        .prepare(
          `SELECT b.text FROM passage_ideas i JOIN base_texts b ON b.set_id = i.set_id AND b.doc_id = i.doc_id AND b.sha = i.base_sha WHERE i.set_id = ?2 AND i.proposal_id = ${scope}`,
        )
        .bind(print, set, selector),
      // What each revision of an idea was written on, where that is no longer the adopted text.
      db
        .prepare(
          `SELECT DISTINCT b.sha, b.text FROM passage_ideas i JOIN proposal_revisions r ON r.set_id = i.set_id AND r.proposal_id = i.proposal_id, json_each(r.changes_json) e
          JOIN base_texts b ON b.set_id = i.set_id AND b.doc_id = json_extract(e.value, '$.docId') AND b.sha = json_extract(e.value, '$.baseSha')
          JOIN documents d ON d.set_id = b.set_id AND d.id = b.doc_id AND d.sha <> b.sha WHERE i.set_id = ?2 AND i.proposal_id = ${scope}`,
        )
        .bind(print, set, selector),
    ])) as { results: Record<string, unknown>[] }[];
    const auth = ctx?.results[0] as { role: string | null; dataVersion: number } | undefined;
    if (!auth?.role) return refuse(403, "forbidden");
    const row = item?.results[0] as unknown as PassageTarget | undefined;
    if (!row) return refuse(404, "not-found");
    const canDraft = auth.role === "member" || auth.role === "chair";
    let ideaDetail: IdeaDetail | null = null;
    if (row.idea_id !== null) {
      const original = excerptOf(String(excerpt?.results[0]?.["text"] ?? ""), anchorOf(row));
      if (original === undefined) return refuse(503, "unavailable");
      const revisions = (history?.results as unknown as RevisionRow[]).map((r) => ({
        revision: r.rev,
        editor: r.editor_name,
        reason: r.reason,
        at: r.created_at,
        draft: storedDraft(r),
      }));
      const latest = revisions.at(-1);
      if (!latest) return refuse(503, "unavailable");
      ideaDetail = {
        ...summary({ ...row, idea_id: row.idea_id, title: latest.draft.title, created_at: revisions[0]!.at }),
        question: row.question,
        excerpt: original,
        revision: row.current_rev,
        resolvedBy: row.resolved_by,
        draft: latest.draft,
        revisions,
      };
    }
    const canDismiss = canDraft && reviewsSuggestions(row, print, auth.role) && row.lock_state === "draft" && row.state === "open";
    const canEdit = canDismiss && row.passed_first === null && row.declared === 0;
    const canSuggest = row.state === "open" && row.lock_state !== "decided" && row.passed_first === null && row.declared === 0;
    const draft = storedDraft(row);
    // What the writes check too (worker/wordingSuggestions.ts), so none is offered that they would refuse.
    const now = canSuggest || canEdit ? await basesNow(db, set, row.parent_id, draft.changes) : undefined;
    const behind = now?.behind === true;
    // Written on a document this wording leaves alone, so no revision says that its text has changed.
    const moved = (s: SuggestionRow) =>
      now !== undefined && !draft.changes.some((c) => c.docId === s.doc_id) && now.shas.get(s.doc_id) !== s.source_sha;
    const result: PassageRecord = {
      dataVersion: auth.dataVersion,
      idea: ideaDetail,
      revision: row.rev,
      wordingFrom: row.wording_from,
      lock: row.lock_state,
      ...(row.lock_state === "considering" && { pendingDraft: draft }),
      proposer: chairAnswers(row) ? null : row.proposer_fingerprint === print ? "self" : "other",
      // A passed-first item's wording stays as the convention passed it, and a declared minority report's as its signers signed it (SPEC §5): no edit and no suggestion to accept.
      canEdit,
      ...(canEdit && (await db.prepare(CONSIDERING_BELOW).bind(set, row.id).first()) && { amendmentPending: true as const }),
      ...(behind && { behind: true as const }),
      canDismiss,
      // Filing is the author's or the set's chair's (SPEC §9), not the chair-only-when-authorless rule of editing.
      canFile:
        canDraft &&
        row.idea_id !== null &&
        row.number === null &&
        row.state === "open" &&
        row.lock_state === "draft" &&
        row.passed_first === null &&
        row.declared === 0 &&
        (row.proposer_fingerprint === print || auth.role === "chair"),
      canResolve: row.idea_id !== null && (row.proposer_fingerprint === print || auth.role === "chair"),
      ...(row.idea_id !== null && row.proposer_fingerprint === print && { mine: true as const }),
      canSuggest: canSuggest && !behind,
      ...earlierTexts(earlier),
      replies: internalReplies?.results as unknown as IdeaReply[],
      suggestions: (suggestions?.results as unknown as SuggestionRow[]).map((s) => ({
        ...viewSuggestion(s),
        ...(moved(s) && { moved: true as const }),
      })),
    };
    return json(result);
  } catch {
    return refuse(503, "unavailable");
  }
}

function writeSet(ctx: Ctx, may: keyof typeof MAY): string | Response {
  const set = ctx.body["set"];
  if (typeof set !== "string" || !SET_ID.test(set)) return bad();
  return mayDo(ctx.member, set, may) ? set : refuse(403, "forbidden");
}

async function setInfo(db: D1, set: string) {
  const row = await db.prepare("SELECT config_json FROM sets WHERE id = ?").bind(set).first<{ config_json: string }>();
  if (!row) return undefined;
  const config = JSON.parse(row.config_json) as { statuses: StatusConfig[]; cycle?: string };
  return { raw: row.config_json, cycle: config.cycle ?? "", status: deriveState([], config.statuses, "proposal").status };
}

const configGuard = (db: D1, set: string, raw: string) =>
  guard(db, "EXISTS (SELECT 1 FROM sets WHERE id = ? AND config_json = ?)", set, raw);
const docGuard = (db: D1, set: string, range: PassageRange) =>
  guard(db, "EXISTS (SELECT 1 FROM documents WHERE set_id = ? AND id = ? AND sha = ?)", set, range.docId, range.sha);

export const targetGuard = (db: D1, set: string, row: PassageTarget) =>
  guard(
    db,
    `EXISTS (SELECT 1 FROM proposals p WHERE p.set_id = ? AND p.id = ? AND p.current_rev = ? AND p.state = ? AND p.lock_state = ? AND p.proposer_fingerprint IS ? AND p.passed_first IS ?)`,
    set,
    row.id,
    row.current_rev,
    row.state,
    row.lock_state,
    row.proposer_fingerprint,
    row.passed_first,
  );

/** A committee-only write: unless `patch` says otherwise, it changes nothing the snapshot shows. */
export async function finishWrite(
  ctx: Ctx,
  set: string,
  may: keyof typeof MAY,
  statements: D1Statement[],
  data: Record<string, unknown>,
  patch: Patch = revisionOnly(ctx),
): Promise<Response> {
  const out = await commitStored(
    ctx,
    [roleGuard(ctx.db, ctx.member.fingerprint, set, MAY[may]), ...statements, bump(ctx.db, ctx.now), readVersion(ctx.db)],
    patch,
  );
  if (out.conflict)
    return (await roleStill(ctx.db, ctx.member.fingerprint, set, MAY[may])) ? refuse(409, "conflict") : refuse(403, "forbidden");
  return created({ ...data, dataVersion: out.results.at(-1)?.results?.[0]?.["dataVersion"] });
}

/** Open ideas one person may have on a document (SPEC §9): each one's wording is sent with every read of the list. */
const MAX_OPEN_IDEAS = 20;
/** With set, document and person: that person is below the limit there. */
const ROOM_FOR_IDEA = `(SELECT COUNT(*) FROM passage_ideas i JOIN proposals p ON p.set_id = i.set_id AND p.id = i.proposal_id WHERE i.set_id = ? AND i.doc_id = ? AND p.proposer_fingerprint = ? AND p.number IS NULL AND i.resolved_at IS NULL) < ${MAX_OPEN_IDEAS}`;

export async function captureIdea(ctx: Ctx): Promise<Response> {
  const { db, body, now, member } = ctx;
  const set = writeSet(ctx, "comment");
  if (set instanceof Response) return set;
  const { ideaId } = body;
  const title = oneLine(body["title"], 120);
  const question = body["question"] === undefined ? "" : text(body["question"], 20_000);
  const quote = body["quote"] === undefined ? null : (text(body["quote"], 5_000) ?? undefined);
  const anchor = parseRange(body["anchor"]);
  // Wording may stand in for the question: an alternate's or non-voting member's change is saved alone.
  const wording =
    body["draft"] === undefined
      ? undefined
      : isObj(body["draft"]) && Object.keys(body["draft"]).every((k) => k === "sections" || k === "changes")
        ? parseDraft({ ...body["draft"], title }, false)
        : undefined;
  if (
    typeof ideaId !== "string" ||
    !IDEA_ID.test(ideaId) ||
    !title ||
    question === undefined ||
    quote === undefined ||
    !anchor ||
    (body["draft"] !== undefined && !wording) ||
    (!question && !wording)
  )
    return bad();
  const previous = await targetOf(db, set, ideaId);
  const lookup = previous
    ? db.prepare("SELECT text FROM base_texts WHERE set_id = ? AND doc_id = ? AND sha = ?")
    : db.prepare("SELECT text FROM documents WHERE set_id = ? AND id = ? AND sha = ?");
  const source = await lookup.bind(set, anchor.docId, anchor.sha).first<{ text: string }>();
  if (!source) return refuse(409, "stale-base");
  const excerpt = excerptOf(source.text, anchor);
  // A quote stands for words in the passage; one from elsewhere would misquote it in the thread (SPEC §9).
  if (excerpt === undefined || (quote !== null && !quoteWithin(quote, excerpt))) return bad();
  if (previous) {
    const original = await db
      .prepare("SELECT * FROM proposal_revisions WHERE set_id = ? AND proposal_id = ? AND rev = 1")
      .bind(set, previous.id)
      .first<RevisionRow>();
    return previous.proposer_fingerprint === member.fingerprint &&
      original?.title === title &&
      previous.question === question &&
      previous.quote === quote &&
      JSON.stringify(anchorOf(previous)) === JSON.stringify(anchor) &&
      original &&
      sameWording(storedDraft(original), wording)
      ? created({ ideaId, revision: 1 })
      : refuse(409, "conflict");
  }
  const config = await setInfo(db, set);
  if (!config) return refuse(404, "not-found");
  const room = [set, anchor.docId, member.fingerprint];
  if (!(await holds(db, [ROOM_FOR_IDEA, room]))) return refuse(409, "too-many-ideas");
  const id = `~${ideaId}`;
  const bases = wording ? await chainBases(db, set, null, true) : undefined;
  const refusal = wording && bases ? (baseRefusal(wording.changes, bases) ?? growthRefusal(wording.changes, bases)) : null;
  if (refusal) return refusal;
  // Wording equal to the base would draw an Idea card that shows nothing.
  if (wording && bases && !changed(wording.changes, bases).length) return refuse(409, "needs-wording");
  const done = await finishWrite(
    ctx,
    set,
    "comment",
    [
      docGuard(db, set, anchor),
      configGuard(db, set, config.raw),
      guard(db, ROOM_FOR_IDEA, ...room),
      ...(wording && bases ? baseGuards(db, set, wording.changes, bases) : []),
      db
        .prepare(
          "INSERT INTO proposals (set_id, id, number, filed_rev, cycle, proposer_fingerprint, proposer_name, status_id, current_rev, created_at, updated_at) VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, 1, ?, ?)",
        )
        .bind(set, id, config.cycle, member.fingerprint, member.name, config.status, now, now),
      revisionRow(db, set, id, 1, "create", ctx, wording ?? { title, sections: [], blanks: {}, alternatives: [], changes: [] }, {
        origin: null,
        report: null,
      }),
      db
        .prepare(
          "INSERT INTO passage_ideas (idea_id, set_id, proposal_id, doc_id, base_sha, start_line, end_line, question, quote) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(ideaId, set, id, anchor.docId, anchor.sha, anchor.start, anchor.end, question, quote),
    ],
    { ideaId, revision: 1 },
  );
  const stored = "EXISTS (SELECT 1 FROM passage_ideas WHERE idea_id = ?)";
  if (done.status === 409 && !(await holds(db, [ROOM_FOR_IDEA, room])) && !(await holds(db, [stored, [ideaId]])))
    return refuse(409, "too-many-ideas");
  return done;
}

/** A text without the blank lines at its end, which no reader sees. */
const seenText = (text: string) =>
  splitlines(text)
    .join("\n")
    .replace(/(\n[ \t]*)+$/, "");
/** The changes that differ from the text they are written on, in more than blank lines at the end. */
const changed = (changes: Draft["changes"], bases: Awaited<ReturnType<typeof chainBases>>): Draft["changes"] =>
  changes.filter((c) => seenText(c.text) !== seenText(bases.text.get(c.docId) ?? ""));

/** A resent capture is the same request only when its wording is the stored first revision's. */
const sameWording = (stored: Draft, sent: Draft | undefined): boolean =>
  JSON.stringify([stored.sections, stored.changes]) === JSON.stringify([sent?.sections ?? [], sent?.changes ?? []]);

async function editableIdea(ctx: Ctx, ideaId: string, chairToo = false) {
  const set = writeSet(ctx, "propose");
  if (set instanceof Response) return set;
  const expectedRev = ctx.body["expectedRev"];
  if (!IDEA_ID.test(ideaId) || typeof expectedRev !== "number" || !Number.isSafeInteger(expectedRev) || expectedRev < 1) return bad();
  const row = await targetOf(ctx.db, set, ideaId);
  if (!row) return refuse(404, "not-found");
  const author = row.proposer_fingerprint === ctx.member.fingerprint;
  if (!author && !(chairToo && ctx.member.roles[set] === "chair")) return refuse(403, "forbidden");
  return { set, row, expectedRev, author };
}

export async function editIdea(ctx: Ctx, [ideaId]: string[]): Promise<Response> {
  const target = await editableIdea(ctx, ideaId!);
  if (target instanceof Response) return target;
  const { set, row, expectedRev } = target;
  if (row.number !== null) return refuse(409, "already-filed");
  if (row.rev !== expectedRev) return refuse(409, "stale-revision");
  const sent = parseDraft(ctx.body, true);
  if (!sent) return bad();
  const { db, now } = ctx;
  const bases = await chainBases(db, set, null, true);
  const refusal =
    baseRefusal(sent.changes, bases) ?? growthRefusal(sent.changes, bases) ?? (await alternativesRefusal(db, set, sent.alternatives));
  if (refusal) return refusal;
  const draft = { ...sent, changes: changed(sent.changes, bases) };
  // An idea holds a question or wording: one with neither says nothing, and a backup holding it would not restore.
  if (draft.changes.length === 0 && row.question === "") return refuse(409, "needs-wording");
  await retitle(db, set, draft, row, bases);
  const revision = row.rev + 1;
  return finishWrite(
    ctx,
    set,
    "propose",
    [
      targetGuard(db, set, row),
      ...baseGuards(db, set, draft.changes, bases),
      revisionRow(db, set, row.id, revision, "edit", ctx, draft, { origin: null, report: null }),
      db.prepare("UPDATE proposals SET current_rev = ?, updated_at = ? WHERE set_id = ? AND id = ?").bind(revision, now, set, row.id),
    ],
    { ideaId, revision },
  );
}

export async function fileIdea(ctx: Ctx, [ideaId]: string[]): Promise<Response> {
  const { db, now, member, body } = ctx;
  const visibility = body["expectedVisibility"];
  if (visibility !== "private" && visibility !== "public" && visibility !== "redacted") return bad();
  // Filing is the author's or the set's chair's (SPEC §9); the fields asked at filing replace the saved title and sections.
  const given =
    body["title"] === undefined && body["sections"] === undefined
      ? null
      : parseDraft({ title: body["title"], sections: body["sections"] ?? [], changes: [] }, true);
  // The adopted texts the form drew the wording on, by document: wording written on an earlier one is placed on these (SPEC §9).
  const placedOn = body["placedOn"] ?? {};
  if (!isObj(placedOn) || !Object.entries(placedOn).every(([doc, sha]) => SET_ID.test(doc) && typeof sha === "string" && HEX_SHA.test(sha)))
    return bad();
  if (given === undefined || (body["title"] === undefined) !== (body["sections"] === undefined)) return bad();
  for (let attempt = 0; attempt < 12; attempt++) {
    const target = await editableIdea(ctx, ideaId!, true);
    if (target instanceof Response) return target;
    const { set, row, expectedRev, author } = target;
    // A resend only when the filed revision is this caller's own with the same title and sections: the author and the chair can race, and the loser must not be told theirs landed.
    if (row.number !== null) {
      const filed = await db
        .prepare("SELECT * FROM proposal_revisions WHERE set_id = ? AND proposal_id = ? AND rev = ?")
        .bind(set, row.id, row.filed_rev)
        .first<RevisionRow & { editor_fingerprint: string | null }>();
      return row.filed_rev === expectedRev + 1 &&
        filed?.editor_fingerprint === member.fingerprint &&
        (!given || (filed.title === given.title && JSON.stringify(storedDraft(filed).sections) === JSON.stringify(given.sections)))
        ? created({ ideaId, id: row.id, number: row.number, revision: row.filed_rev })
        : refuse(409, "already-filed");
    }
    // Resolved is settled or taken back: Reopen comes first (SPEC §9).
    if (row.resolved_at !== null) return refuse(409, "idea-resolved");
    if (row.rev !== expectedRev) return refuse(409, "stale-revision");
    const draft = { ...storedDraft(row), ...(given && { title: given.title, sections: given.sections }) };
    const bases = await chainBases(db, set, null, true);
    // Only onto the text that was on screen: had it moved again since, the person has not seen what this would file.
    if (draft.changes.every((c) => bases.adopted.has(c.docId))) {
      const seen = draft.changes.every(
        (c) => (Object.hasOwn(placedOn, c.docId) ? placedOn[c.docId] : c.baseSha) === bases.expected.get(c.docId),
      );
      if (!seen) return refuse(409, "stale-base");
      const placed = await restage(db, set, draft.changes, bases, "stale-base");
      if (placed instanceof Response) return placed;
      if (placed.moved) draft.changes = changed(placed.changes, bases);
    }
    const refusal = baseRefusal(draft.changes, bases) ?? (await alternativesRefusal(db, set, draft.alternatives));
    if (refusal) return refusal;
    const changes = changed(draft.changes, bases);
    if (changes.length === 0) return refuse(409, "needs-wording");
    const config = await setInfo(db, set);
    if (!config) return refuse(404, "not-found");
    const current = await db.prepare("SELECT visibility FROM instance_settings WHERE id = 1").first<{ visibility: string }>();
    if (current?.visibility !== visibility) return refuse(409, "visibility-changed");
    const used = await db.prepare("SELECT id FROM proposals WHERE set_id = ? AND number IS NOT NULL").bind(set).all<{ id: string }>();
    const id = nextLetter(used.results.map((r) => r.id));
    const revision = row.rev + 1;
    // An alternate or non-voting member may leave an idea but cannot edit or file a proposal, so when the chair files it the chair owns the proposal.
    const ownerRole =
      author || row.proposer_fingerprint === null
        ? "member"
        : ((
            await db
              .prepare("SELECT role FROM member_roles WHERE fingerprint = ? AND set_id = ?")
              .bind(row.proposer_fingerprint, set)
              .first<{ role: string }>()
          )?.role ?? "");
    const owner = (MAY.propose as readonly string[]).includes(ownerRole)
      ? { print: row.proposer_fingerprint, name: row.proposer_name }
      : { print: member.fingerprint, name: member.name };
    // Credit a suggester who is not the proposer; the origin is public, so a redacted instance stores none.
    const origin = owner.print !== row.proposer_fingerprint && visibility !== "redacted" ? `${SUGGESTED_BY}${row.proposer_name}` : null;
    const out = await commitStored(
      ctx,
      [
        roleGuard(db, member.fingerprint, set, author ? MAY.propose : ["chair"]),
        targetGuard(db, set, row),
        configGuard(db, set, config.raw),
        guard(db, "EXISTS (SELECT 1 FROM instance_settings WHERE id = 1 AND visibility = ?)", visibility),
        guard(db, "EXISTS (SELECT 1 FROM passage_ideas WHERE idea_id = ? AND set_id = ? AND resolved_at IS NULL)", ideaId, set),
        ...baseGuards(db, set, draft.changes, bases),
        db
          .prepare(
            "UPDATE proposals SET id = ?, number = (SELECT COALESCE(MAX(number), 0) + 1 FROM proposals), filed_rev = ?, current_rev = ?, cycle = ?, status_id = ?, updated_at = ?, proposer_fingerprint = ?, proposer_name = ? WHERE set_id = ? AND id = ?",
          )
          .bind(id, revision, revision, config.cycle, config.status, now, owner.print, owner.name, set, row.id),
        revisionRow(db, set, id, revision, "file", ctx, draft, { origin, report: null }),
        bump(db, now),
        db.prepare("SELECT number FROM proposals WHERE set_id = ? AND id = ?").bind(set, id),
        readVersion(db),
      ],
      filingPatch(ctx, {
        set,
        id,
        parent: null,
        rev: revision,
        cycle: config.cycle,
        status: config.status,
        proposer: owner.name,
        origin,
        draft,
      }),
    );
    if (!out.conflict) {
      const number = out.results.at(-2)?.results?.[0]?.["number"];
      scheduleAutoReview(ctx, set, Number(number), revision);
      return created({ ideaId, id, number, revision, dataVersion: out.results.at(-1)?.results?.[0]?.["dataVersion"] });
    }
    if (!(await roleStill(db, member.fingerprint, set, author ? MAY.propose : ["chair"]))) return refuse(403, "forbidden");
  }
  return refuse(409, "conflict");
}

export async function replyToIdea(ctx: Ctx, [ideaId]: string[]): Promise<Response> {
  const { db, member, now, body } = ctx;
  const set = writeSet(ctx, "comment");
  if (set instanceof Response) return set;
  const replyId = body["replyId"];
  const message = text(body["body"], 20_000);
  if (!IDEA_ID.test(ideaId!) || typeof replyId !== "string" || !IDEA_ID.test(replyId) || !message) return bad();
  const target = await targetOf(db, set, ideaId!);
  if (!target) return refuse(404, "not-found");
  const existing = await db
    .prepare("SELECT body, author_fingerprint FROM comments WHERE set_id = ? AND proposal_id = ? AND reply_id = ?")
    .bind(set, target.id, replyId)
    .first<{ body: string; author_fingerprint: string }>();
  if (existing)
    return existing.body === message && existing.author_fingerprint === member.fingerprint ? created({ replyId }) : refuse(409, "conflict");
  return finishWrite(
    ctx,
    set,
    "comment",
    [
      guard(db, "EXISTS (SELECT 1 FROM passage_ideas WHERE idea_id = ? AND set_id = ? AND proposal_id = ?)", ideaId, set, target.id),
      db
        .prepare(
          "INSERT INTO comments (set_id, proposal_id, author_fingerprint, author_name, body, committee_only, reply_id, created_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)",
        )
        .bind(set, target.id, member.fingerprint, member.name, message, replyId, now),
    ],
    { replyId },
  );
}

export async function resolveIdea(ctx: Ctx, [ideaId]: string[]): Promise<Response> {
  const { db, member, now, body } = ctx;
  const set = writeSet(ctx, "comment");
  if (set instanceof Response) return set;
  const resolved = body["resolved"];
  if (!IDEA_ID.test(ideaId!) || typeof resolved !== "boolean") return bad();
  const target = await targetOf(db, set, ideaId!);
  if (!target) return refuse(404, "not-found");
  if (target.proposer_fingerprint !== member.fingerprint && member.roles[set] !== "chair") return refuse(403, "forbidden");
  if (resolved === (target.resolved_at !== null)) return created({ ideaId, resolved });
  // Reopening counts against its author's limit too, or resolving and reopening would pass it.
  const room =
    !resolved && target.number === null && target.proposer_fingerprint ? [set, target.doc_id, target.proposer_fingerprint] : null;
  if (room && !(await holds(db, [ROOM_FOR_IDEA, room]))) return refuse(409, "too-many-ideas");
  const authority =
    target.proposer_fingerprint === member.fingerprint ? targetGuard(db, set, target) : roleGuard(db, member.fingerprint, set, ["chair"]);
  const done = await finishWrite(
    ctx,
    set,
    "comment",
    [
      authority,
      guard(
        db,
        "EXISTS (SELECT 1 FROM passage_ideas WHERE idea_id = ? AND set_id = ? AND resolved_at IS ?)",
        ideaId,
        set,
        target.resolved_at,
      ),
      ...(room ? [guard(db, ROOM_FOR_IDEA, ...room)] : []),
      db
        .prepare("UPDATE passage_ideas SET resolved_at = ?, resolved_by = ? WHERE idea_id = ? AND set_id = ?")
        .bind(resolved ? now : null, resolved ? member.name : null, ideaId, set),
    ],
    { ideaId, resolved },
  );
  if (done.status !== 409) return done;
  // The same request sent twice at once: the other one did it.
  const after = await targetOf(db, set, ideaId!);
  if (after && resolved === (after.resolved_at !== null)) return created({ ideaId, resolved });
  return room && !(await holds(db, [ROOM_FOR_IDEA, room])) ? refuse(409, "too-many-ideas") : done;
}

export async function readSuggestionActivity(request: Request, deps: ReadDeps): Promise<Response> {
  const who = await deps.verify(request);
  if (who instanceof Response) return privately(who);
  const params = new URL(request.url).searchParams;
  const set = params.get("set");
  const numbers = (params.get("numbers") ?? "").split(",");
  if (!set || !SET_ID.test(set) || [...params].length !== 2 || numbers.length > 50 || !numbers.every((number) => NUMBER.test(number)))
    return bad();
  const fingerprint = await deps.fingerprint(who.email).catch(() => null);
  if (!fingerprint) return refuse(500, "not-configured");
  const db = deps.db;
  const permitted = "EXISTS (SELECT 1 FROM member_roles WHERE fingerprint = ?1 AND set_id = ?2)";
  const asked = numbers.map(() => "?").join(", ");
  const bound = [fingerprint, set, ...numbers.map(Number)];
  try {
    const [roles, activity, own, gone] = (await db.batch([
      db.prepare("SELECT role FROM member_roles WHERE fingerprint = ?1 AND set_id = ?2").bind(fingerprint, set),
      db
        .prepare(
          `SELECT p.number, p.proposer_fingerprint, ${PROPOSER_VOTES} AS proposer_votes, s.suggestion_id, s.author_name, (s.author_fingerprint = ?1) AS mine, s.doc_id, s.source_sha, s.start_line, s.end_line, s.start_column, s.end_column, s.excerpt, s.replacement, s.reviewed_at, s.applied_rev, s.offered_id, s.withdrawn, (SELECT r.reason FROM proposal_revisions r WHERE r.set_id = s.set_id AND r.proposal_id = s.proposal_id AND r.rev = s.applied_rev) AS applied_reason FROM passage_suggestions s
        JOIN proposals p ON p.set_id = s.set_id AND p.id = s.proposal_id
        WHERE s.set_id = ?2 AND ${permitted} AND p.number IN (${asked}) ORDER BY s.rowid`,
        )
        .bind(...bound),
      // The reader's own comments, by fingerprint: a name may be shared, changed or hidden (SPEC §20).
      db
        .prepare(
          `SELECT c.id FROM comments c JOIN proposals p ON p.set_id = c.set_id AND p.id = c.proposal_id
        WHERE c.set_id = ?2 AND ${permitted} AND c.author_fingerprint = ?1 AND c.committee_only = 0 AND p.number IN (${asked}) ORDER BY c.id`,
        )
        .bind(...bound),
      // For the set's chair, who answers for them: the open proposals nobody on the committee is the author of.
      db
        .prepare(
          `SELECT p.number FROM proposals p WHERE p.set_id = ?2 AND EXISTS (SELECT 1 FROM member_roles WHERE fingerprint = ?1 AND set_id = ?2 AND role = 'chair')
        AND p.state = 'open' AND NOT ${PROPOSER_VOTES} AND p.number IN (${asked}) ORDER BY p.number`,
        )
        .bind(...bound),
    ])) as { results: Record<string, unknown>[] }[];
    const role = roles?.results?.[0]?.["role"] as string | undefined;
    if (!role) return refuse(403, "forbidden");
    type Activity = Parameters<typeof dispositionOf>[0] &
      Proposer &
      Pick<SuggestionRow, "suggestion_id" | "author_name" | "offered_id" | "mine" | "excerpt" | "replacement"> &
      Parameters<typeof suggestionRangeOf>[0];
    const mayReview = role === "member" || role === "chair";
    return json({
      items: ((activity?.results ?? []) as unknown as Activity[]).map((row) => ({
        number: row.number,
        suggestionId: row.suggestion_id,
        // `open`: awaiting pickup, neither reviewed nor offered as an amendment (SPEC §9).
        open: row.reviewed_at === null && row.offered_id === null,
        ...(row.mine === 1 && { mine: true }),
        disposition: dispositionOf(row),
        ...(row.offered_id !== null && { offered: true }),
        // One's own words, to oneself only (SPEC §20).
        ...(row.mine === 1 &&
          row.offered_id === null &&
          dispositionOf(row) === "dismissed" && {
            words: { range: suggestionRangeOf(row), excerpt: row.excerpt, replacement: row.replacement },
          }),
        ...(mayReview && reviewsSuggestions(row, fingerprint, role) && { author: row.author_name }),
      })),
      ownComments: (own?.results ?? []).map((row) => row["id"]),
      ...(role === "chair" && { authorless: (gone?.results ?? []).map((row) => row["number"]) }),
    });
  } catch {
    return refuse(503, "unavailable");
  }
}
