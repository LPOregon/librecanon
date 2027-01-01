// POST /api/propose and POST /api/proposal/<number>/edit (SPEC.md §5, §9). Each is one transaction. What a writer relied on
// (the revision it saw, the text it was written on) is re-checked INSIDE that transaction by guards, so a write that lost a
// race fails whole and changes nothing; the checks made beforehand only choose which refusal to explain it with.
import { tooDeep } from "../core/markdown";
import { ended, MAX_AMENDMENT_DEPTH, PROPOSAL_LIMITS } from "../core/edit/draft";
import { deriveState, type StatusConfig } from "../core/deriveState";
import { FILING_KEY, PROPOSAL_ID, nextAmendment, nextLetter } from "../core/ids";
import { inputProblems } from "../core/merge/blank-lines";
import { splitlines } from "../core/merge/merge";
import type { D1, D1Statement } from "./d1";
import { sha256Hex } from "../core/hash";
import { CONSIDERING_BELOW } from "./lifecycle";
import { refuse } from "./read";
import { goesWithOneOf } from "./goesWith";
import { retitle } from "./rebase";
import { missingRequiredHeadings } from "../core/report";
import type { RevisionReason } from "../core/revisions";
import type { TemplateEntry } from "../core/snapshot";
import { declarationRows, reportAllowed, rulesGuard, targetGuard, targetRefusal } from "./reports";
import { prepareSuggestionOffer } from "./wordingSuggestions";
import { scheduleAutoReview } from "./review";
import { commitStored, filingPatch, noPatch, shownRefusal, wordingPatch } from "./stored";
import {
  HIDDEN,
  LINE_BREAKS,
  MAY,
  bump,
  byteLength,
  created,
  guard,
  holds,
  isDeclared,
  NOT_DECLARED,
  isObj,
  mayDo,
  readVersion,
  roleGuard,
  roleStill,
  sameWording,
  SET_ID,
  type Ctx,
} from "./writeKit";

const MAX_BLANKS = 10;
const MAX_LABEL = 200;
const MAX_CANDIDATES = 20;
const MAX_CANDIDATE = 100;
const MAX_ALTERNATIVES = 20;
const MAX_DOCS = 10;
export const MAX_TEXT = PROPOSAL_LIMITS.textBytes; // bytes of text over all documents of one revision: a D1 row holds at most 2 MB
const BLANK_NAME = /^[A-Za-z][A-Za-z0-9]{0,15}$/;
const SHA = /^[0-9a-f]{64}$/;
export { PROPOSAL_ID };
export const MAX_CHAIN = 10; // ancestors an amendment may have: generated ids grow with depth, and a parent chain is read in one query

export type Change = { docId: string; baseSha: string; text: string };
export type Draft = {
  title: string;
  sections: Array<{ heading: string; text: string }>;
  blanks: Record<string, { label: string; candidates: string[] }>;
  alternatives: string[];
  condition?: string;
  changes: Change[];
};

const noNul = (v: string) => !v.includes("\u0000");
/** One non-empty line. */
const line = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v.length >= 1 && v.length <= max && v.trim() !== "" && !/[\r\n]/.test(v) && noNul(v) && !HIDDEN.test(v)
    ? v
    : undefined;
const block = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v.trim() !== "" && v.length <= max && noNul(v) && !HIDDEN.test(v) && !tooDeep(v) ? v : undefined;

/** A proposal's blanks (SPEC §5): `{ name: { label, candidates } }`, or undefined when malformed. Shared with the seed importer. */
export function parseBlanks(v: unknown): Draft["blanks"] | undefined {
  if (!isObj(v)) return undefined;
  const entries = Object.entries(v);
  if (entries.length < 1 || entries.length > MAX_BLANKS) return undefined;
  const blanks: Draft["blanks"] = {};
  for (const [name, entry] of entries) {
    if (!BLANK_NAME.test(name) || !isObj(entry) || Object.keys(entry).length !== 2 || !Array.isArray(entry["candidates"])) return undefined;
    const label = line(entry["label"], MAX_LABEL);
    const candidates = entry["candidates"].map((c) => line(c, MAX_CANDIDATE));
    if (label === undefined || candidates.length < 1 || candidates.length > MAX_CANDIDATES || candidates.some((c) => c === undefined))
      return undefined;
    Object.defineProperty(blanks, name, { value: { label, candidates: candidates as string[] }, enumerable: true });
  }
  return blanks;
}

/** The writer's draft, or undefined when any part is malformed. The author's id, status, lock and set are never taken from it. */
export function parseDraft(b: Record<string, unknown>, allowEmptyChanges = false): Draft | undefined {
  const title = line(b["title"], PROPOSAL_LIMITS.title);
  if (!title || !Array.isArray(b["sections"]) || b["sections"].length > PROPOSAL_LIMITS.sections) return undefined;
  const sections: Draft["sections"] = [];
  for (const s of b["sections"]) {
    if (!isObj(s) || Object.keys(s).length !== 2) return undefined;
    const heading = line(s["heading"], PROPOSAL_LIMITS.heading);
    const body = block(s["text"], PROPOSAL_LIMITS.section);
    if (heading === undefined || heading.startsWith("#") || body === undefined) return undefined;
    sections.push({ heading, text: body });
  }
  const blanks = b["blanks"] === undefined ? {} : parseBlanks(b["blanks"]);
  if (!blanks) return undefined;
  const alternatives = b["alternatives"] === undefined ? [] : parseAlternatives(b["alternatives"]);
  if (!alternatives) return undefined;
  const condition = b["condition"] === undefined ? undefined : line(b["condition"], PROPOSAL_LIMITS.condition);
  if (b["condition"] !== undefined && condition === undefined) return undefined;
  if (!Array.isArray(b["changes"]) || (!allowEmptyChanges && b["changes"].length < 1) || b["changes"].length > MAX_DOCS) return undefined;
  const changes: Change[] = [];
  let size = 0;
  for (const c of b["changes"]) {
    if (!isObj(c) || Object.keys(c).length !== 3) return undefined;
    const docId = c["doc"];
    const baseSha = c["baseSha"];
    const text = typeof c["text"] === "string" && c["text"].trim() ? ended(c["text"]) : c["text"];
    if (
      typeof docId !== "string" ||
      !SET_ID.test(docId) ||
      typeof baseSha !== "string" ||
      !SHA.test(baseSha) ||
      typeof text !== "string" ||
      text.trim() === "" ||
      LINE_BREAKS.test(text) ||
      HIDDEN.test(text) ||
      !noNul(text) ||
      tooDeep(text)
    )
      return undefined;
    // One sentence per line and the blank-line rules (SPEC §4): text that would break the merge is refused here.
    if (inputProblems(splitlines(text)).length) return undefined;
    size += byteLength(text);
    if (size > MAX_TEXT || changes.some((x) => x.docId === docId)) return undefined;
    changes.push({ docId, baseSha, text });
  }
  return { title, sections, blanks, alternatives, ...(condition !== undefined && { condition }), changes };
}

export type Bases = {
  expected: Map<string, string>;
  adopted: Set<string>;
  chain: Array<{ id: string; rev: number; state: string }>;
  fromAdopted: Map<string, string>;
  ancestorBases: Map<string, string>;
  /** Some ancestor was written on a base that has since moved: it is behind itself (SPEC §5). */
  behind: boolean;
  /** Newlines in each adopted text: what `lengthRefusal` measures a draft against. */
  lines: Map<string, number>;
  /** UTF-8 bytes in each adopted text: what `growthRefusal` measures an idea's wording against. */
  bytes: Map<string, number>;
  /** Each document's text as an amendment now has to be written on it; read only when asked for (`withText`). */
  text: Map<string, string>;
  /** The documents whose text, as an amendment now has to be written on it, ends in a blank line. */
  blankEnd: Set<string>;
};

/** A blank line, or more, at the end of a text. */
const BLANK_END = /\n\s*\n$/;

/** The hash each document's new text must have been written on: the nearest ancestor's own text, else the adopted text. */
export async function chainBases(db: D1, set: string, parentId: string | null, withText = false): Promise<Bases> {
  const [docsResult, chainResult] = (await db.batch([
    db
      .prepare(
        `SELECT id, sha, length(text) - length(replace(text, char(10), '')) AS lines, length(CAST(text AS BLOB)) AS bytes, substr(text, -200) AS tail${withText ? ", text" : ""} FROM documents WHERE set_id = ?`,
      )
      .bind(set),
    // The whole ancestor chain, nearest first, in one query.
    db
      .prepare(
        "WITH RECURSIVE a(id, parent_id, depth) AS (SELECT id, parent_id, 1 FROM proposals WHERE set_id = ?1 AND id = ?2 UNION ALL SELECT p.id, p.parent_id, a.depth + 1 FROM proposals p JOIN a ON p.id = a.parent_id WHERE p.set_id = ?1 AND a.depth < 100) " +
          "SELECT a.id, a.depth, p.current_rev, p.state, r.changes_json FROM a JOIN proposals p ON p.set_id = ?1 AND p.id = a.id JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev ORDER BY a.depth",
      )
      .bind(set, parentId),
  ])) as Array<{ results: Array<Record<string, unknown>> }>;
  const docs = (docsResult?.results ?? []).map((d) => ({ id: String(d["id"]), sha: String(d["sha"]), text: String(d["text"] ?? "") }));
  const fromAdopted = new Map(docs.map((d) => [d.id, d.sha]));
  const lines = new Map((docsResult?.results ?? []).map((d) => [String(d["id"]), Number(d["lines"])]));
  const bytes = new Map((docsResult?.results ?? []).map((d) => [String(d["id"]), Number(d["bytes"])]));
  const blankEnd = new Set((docsResult?.results ?? []).filter((d) => BLANK_END.test(String(d["tail"]))).map((d) => String(d["id"])));
  const rows = chainResult?.results ?? [];
  const chain: Bases["chain"] = rows.map((r) => ({ id: String(r["id"]), rev: Number(r["current_rev"]), state: String(r["state"]) }));
  const expected = new Map(fromAdopted);
  const covered = new Set<string>();
  const text = new Map(withText ? docs.map((d) => [d.id, d.text]) : []);
  let behind = false;
  // Root first, so the nearest ancestor's text wins, and each ancestor is compared with the text it should have been written on.
  for (const r of [...rows].reverse()) {
    for (const c of JSON.parse(String(r["changes_json"])) as Change[]) {
      if (expected.get(c.docId) !== c.baseSha) behind = true;
      expected.set(c.docId, await sha256Hex(c.text));
      covered.add(c.docId);
      if (BLANK_END.test(c.text)) blankEnd.add(c.docId);
      else blankEnd.delete(c.docId);
      if (withText) text.set(c.docId, c.text);
    }
  }
  return {
    expected,
    adopted: new Set(docs.map((d) => d.id)),
    chain,
    fromAdopted: new Map([...fromAdopted].filter(([doc]) => !covered.has(doc))),
    ancestorBases: new Map([...fromAdopted].filter(([doc]) => covered.has(doc))),
    behind,
    lines,
    bytes,
    text,
    blankEnd,
  };
}

/** Each text without the blank lines at its end (SPEC §4), unless the text it is written on ends in one or `held`, the revision it replaces, has it so. */
export const tidied = (changes: Change[], bases: Bases, held: Change[] = []): Change[] =>
  changes.map((c) =>
    bases.blankEnd.has(c.docId) || held.some((h) => h.docId === c.docId && h.text === c.text)
      ? c
      : { ...c, text: c.text.replace(BLANK_END, "\n") },
  );

/**
 * The refusal for wording with far more lines than the adopted text (SPEC §6), or null. Every read of the snapshot after a change diffs it
 * against that text, and the work grows with both line counts. A document that reads as in `held`, the revision it replaces, adds nothing.
 */
export const lengthRefusal = (changes: Change[], bases: Bases, held: Change[] = []): Response | null =>
  changes.some(
    (c) =>
      splitlines(c.text).length > 2 * (bases.lines.get(c.docId) ?? 0) + 200 && !held.some((h) => h.docId === c.docId && h.text === c.text),
  )
    ? refuse(413, "too-many-lines")
    : null;

/**
 * The refusal for an unfiled idea's wording much longer than the adopted text (SPEC §20), or null. The ideas list returns every open idea's
 * wording whole, and each person may hold 20 on a document.
 */
export const growthRefusal = (changes: Change[], bases: Bases): Response | null =>
  changes.some((c) => byteLength(c.text) > (bases.bytes.get(c.docId) ?? 0) + 100_000) ? refuse(413, "too-large") : null;

/** The refusal for a draft that is not written on the current base, or null. `kept`: it is wording already stored, so it may stay on an earlier text. */
export function staleRefusal(changes: Change[], bases: Bases, kept = false): Response | null {
  if (changes.some((c) => !bases.adopted.has(c.docId))) return refuse(400, "unknown-document");
  if (!kept && changes.some((c) => bases.expected.get(c.docId) !== c.baseSha)) return refuse(409, "stale-base");
  if (bases.chain.some((a) => a.state !== "open")) return refuse(409, "parent-closed");
  return null;
}

/** The same, and for wording over the limit. */
export const baseRefusal = (changes: Change[], bases: Bases, kept = false, held: Change[] = []): Response | null =>
  staleRefusal(changes, bases, kept) ?? lengthRefusal(changes, bases, held);

/** Guards for what the base check relied on: each ancestor still at the revision seen, each adopted document still at its hash. */
export function baseGuards(db: D1, set: string, changes: Change[], bases: Bases, requireCurrentAncestors = false): D1Statement[] {
  const adopted = new Map(requireCurrentAncestors ? bases.ancestorBases : undefined);
  for (const { docId } of changes) {
    const sha = bases.fromAdopted.get(docId);
    if (sha !== undefined) adopted.set(docId, sha);
  }
  return [
    ...bases.chain.map((a) =>
      guard(db, "EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND state = 'open' AND current_rev = ?)", set, a.id, a.rev),
    ),
    ...Array.from(adopted, ([doc, sha]) =>
      guard(db, "EXISTS (SELECT 1 FROM documents WHERE set_id = ? AND id = ? AND sha = ?)", set, doc, sha),
    ),
  ];
}

/** A list of proposal ids, each once; undefined when malformed. */
export const parseAlternatives = (v: unknown): string[] | undefined =>
  Array.isArray(v) && v.length <= MAX_ALTERNATIVES && v.every((a) => typeof a === "string" && PROPOSAL_ID.test(a))
    ? [...new Set(v as string[])]
    : undefined;

/**
 * `self` is the proposal they are declared on, `parent` what a new one amends: nothing above or below it is a competing version of it (SPEC §5).
 * `held` are those its current revision already names: v0.11.0 stored such pairs, and one that stays must not refuse every later save.
 */
export async function alternativesRefusal(
  db: D1,
  set: string,
  ids: string[],
  { self, parent, held = [] }: { self?: string; parent?: string; held?: string[] } = {},
): Promise<Response | null> {
  if (!ids.length) return null;
  if (self !== undefined && ids.includes(self)) return refuse(400, "unknown-alternative");
  const found = (
    await db
      .prepare(`SELECT id FROM proposals WHERE set_id = ? AND number IS NOT NULL AND id IN (${ids.map(() => "?").join(",")})`)
      .bind(set, ...ids)
      .all<{ id: string }>()
  ).results;
  if (found.length !== ids.length) return refuse(400, "unknown-alternative");
  const added = ids.filter((id) => !held.includes(id));
  if (!added.length) return null;
  const related = await db
    .prepare(
      `WITH RECURSIVE up(id) AS (SELECT ?2 UNION SELECT p.parent_id FROM proposals p JOIN up ON p.id = up.id WHERE p.set_id = ?1 AND p.parent_id IS NOT NULL),
      down(id) AS (SELECT ?3 UNION SELECT p.id FROM proposals p JOIN down ON p.parent_id = down.id WHERE p.set_id = ?1)
      SELECT 1 AS ok FROM json_each(?4) WHERE value IN (SELECT id FROM up) OR value IN (SELECT id FROM down)`,
    )
    .bind(set, parent ?? self ?? null, self ?? null, JSON.stringify(added))
    .first();
  return related ? refuse(409, "related-alternative") : null;
}

export const revisionRow = (
  db: D1,
  set: string,
  id: string,
  rev: number,
  reason: RevisionReason,
  ctx: Ctx,
  d: Draft,
  carried: { origin: string | null; report: string | null },
): D1Statement =>
  db
    .prepare(
      "INSERT INTO proposal_revisions (set_id, proposal_id, rev, editor_fingerprint, editor_name, reason, title, sections_json, blanks_json, alternatives_json, condition_text, origin_text, report_number, changes_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      set,
      id,
      rev,
      ctx.member.fingerprint,
      ctx.member.name,
      reason,
      d.title,
      JSON.stringify(d.sections),
      JSON.stringify(d.blanks),
      JSON.stringify(d.alternatives),
      d.condition ?? null,
      carried.origin,
      carried.report,
      JSON.stringify(d.changes),
      ctx.now,
    );

const bad = () => refuse(400, "bad-request");

/**
 * POST /api/propose {set, parent?, refiledFrom?, title, sections, blanks?, alternatives?, condition?, changes}: a member or the chair opens a proposal
 * or an amendment. `refiledFrom` names a passed-first proposal whose wording this re-files as a new first passage (SPEC §5): the Worker writes the
 * origin "Re-filed from #N (id)" itself, so no origin text is taken from the request.
 */
export async function propose(ctx: Ctx): Promise<Response> {
  const { db, member, body, now } = ctx;
  const set = body["set"];
  const parentNumber = body["parent"];
  const refiledFrom = body["refiledFrom"];
  const filingKey = body["filingKey"];
  const parentRev = body["parentRev"];
  // A report on this decision that asks for no change (SPEC §5): the one filing with no wording, declared in the same transaction.
  const minorityFor = body["minorityFor"];
  const draft = parseDraft(body, minorityFor !== undefined);
  if (
    minorityFor !== undefined &&
    (typeof minorityFor !== "string" ||
      !PROPOSAL_ID.test(minorityFor) ||
      draft?.changes.length !== 0 ||
      ["parent", "refiledFrom", "suggestionOffer", "blanks", "alternatives", "condition"].some((k) => body[k] !== undefined))
  )
    return bad();
  if (
    typeof set !== "string" ||
    !SET_ID.test(set) ||
    !draft ||
    (parentNumber !== undefined && (!Number.isSafeInteger(parentNumber) || (parentNumber as number) < 1))
  )
    return bad();
  if (
    refiledFrom !== undefined &&
    (!Number.isSafeInteger(refiledFrom) ||
      (refiledFrom as number) < 1 ||
      parentNumber !== undefined ||
      body["suggestionOffer"] !== undefined)
  )
    return bad();
  if (!mayDo(member, set, "propose")) return refuse(403, "forbidden");
  if (
    (filingKey !== undefined &&
      (typeof filingKey !== "string" ||
        !FILING_KEY.test(filingKey) ||
        refiledFrom !== undefined ||
        body["suggestionOffer"] !== undefined)) ||
    (filingKey !== undefined && parentNumber !== undefined
      ? typeof parentRev !== "number" || !Number.isSafeInteger(parentRev) || parentRev < 1
      : parentRev !== undefined)
  )
    return bad();
  const keyHash = typeof filingKey === "string" ? await sha256Hex(filingKey) : null;
  // Who could read the site when it was sent is no part of what was filed: the browser hashes the body without it.
  const { expectedVisibility: _shown, ...said } = body;
  const bodyHash = keyHash === null ? null : await sha256Hex(JSON.stringify(said));

  // Each round of simultaneous proposers lets one take the next letter; the rest look again. A committee is small.
  for (let attempt = 0; attempt < 12; attempt++) {
    if (keyHash !== null) {
      const previous = await db
        .prepare(
          "SELECT p.id, p.number, p.filing_body_hash AS bodyHash, i.data_version AS dataVersion FROM proposals p CROSS JOIN instance_settings i WHERE i.id = 1 AND p.set_id = ? AND p.proposer_fingerprint = ? AND p.filing_key_hash = ?",
        )
        .bind(set, member.fingerprint, keyHash)
        .first<{ id: string; number: number; bodyHash: string; dataVersion: number }>();
      if (previous) {
        if (!(await roleStill(db, member.fingerprint, set, MAY.propose))) return refuse(403, "forbidden");
        if (previous.bodyHash !== bodyHash) return refuse(409, "filing-key-used");
        return created({ id: previous.id, number: previous.number, revision: 1, dataVersion: previous.dataVersion });
      }
    }
    const offer = await prepareSuggestionOffer(ctx, set, parentNumber, draft);
    if (offer instanceof Response) return offer;
    const setRow = await db.prepare("SELECT config_json FROM sets WHERE id = ?").bind(set).first<{ config_json: string }>();
    if (!setRow) return refuse(404, "not-found");
    const parent =
      parentNumber === undefined
        ? null
        : await db
            .prepare("SELECT id, state, passed_first FROM proposals WHERE set_id = ? AND number = ?")
            .bind(set, parentNumber)
            .first<{ id: string; state: string; passed_first: string | null }>();
    if (parentNumber !== undefined && !parent) return refuse(404, "not-found");
    // Wording a convention passed once is ratified as it is: an amendment would make it a new first passage (SPEC §5, R13).
    if (parent && parent.passed_first !== null) return refuse(409, "passed-first");
    // Nor does the committee reword what a minority report's signers signed (SPEC §5).
    if (parent && (await isDeclared(db, set, parent.id))) return refuse(409, "minority-report");
    const source =
      refiledFrom === undefined
        ? null
        : await db
            .prepare("SELECT id, passed_first FROM proposals WHERE set_id = ? AND number = ?")
            .bind(set, refiledFrom)
            .first<{ id: string; passed_first: string | null }>();
    if (refiledFrom !== undefined && !source) return refuse(404, "not-found");
    if (source && source.passed_first === null) return bad(); // only a passed-first proposal is re-filed
    let answers: { forId: string; instanceJson: string } | null = null;
    if (typeof minorityFor === "string") {
      const template = (JSON.parse(setRow.config_json) as { template?: TemplateEntry[] }).template ?? [];
      if (missingRequiredHeadings(template, draft.sections).length) return bad();
      const [target, rules] = (await db.batch([
        db
          .prepare(
            "SELECT p.parent_id, p.state, p.lock_state, EXISTS (SELECT 1 FROM minority_reports m WHERE m.set_id = p.set_id AND m.proposal_id = p.id) AS declared FROM proposals p WHERE p.set_id = ? AND p.id = ?",
          )
          .bind(set, minorityFor),
        db.prepare("SELECT minority_report_json FROM instance_settings WHERE id = 1"),
      ])) as Array<{ results?: Array<Record<string, unknown>> }>;
      const instanceJson = String(rules?.results?.[0]?.["minority_report_json"]);
      const refused = targetRefusal(target?.results?.[0], reportAllowed(setRow.config_json, instanceJson));
      if (refused) return refused;
      answers = { forId: minorityFor, instanceJson };
    }
    const bases = await chainBases(db, set, parent?.id ?? null);
    if (!offer) draft.changes = tidied(draft.changes, bases); // an offer's wording is the suggestion's own, already checked against it
    // The app supports two levels of amendment (a product limit). The chain holds the parent and its ancestors, so a new amendment's degree is its length.
    // MAX_CHAIN stays as a data-size backstop behind it.
    const refusal =
      (bases.chain.length > MAX_AMENDMENT_DEPTH ? refuse(400, "third-degree") : null) ??
      (bases.chain.length >= MAX_CHAIN ? refuse(400, "too-deep") : null) ??
      (parent && parent.state !== "open" ? refuse(409, "parent-closed") : null) ??
      // Competing versions related to the parent since leave its wording as it was (SPEC §5).
      (parent && parentRev !== undefined && !(await sameWording(db, set, parent.id, parentRev as number, bases.chain[0]?.rev ?? 0))
        ? refuse(409, "stale-revision")
        : null) ??
      (parentRev !== undefined && bases.behind ? refuse(409, "stale-base") : null) ??
      (offer ? lengthRefusal(draft.changes, bases) : baseRefusal(draft.changes, bases)) ??
      (await alternativesRefusal(db, set, draft.alternatives, { parent: parent?.id }));
    if (refusal) return refusal;

    const used = (
      await db.prepare("SELECT id FROM proposals WHERE set_id = ? AND number IS NOT NULL").bind(set).all<{ id: string }>()
    ).results.map((r) => r.id);
    const id = parent ? nextAmendment(parent.id, used) : nextLetter(used);
    let status: string;
    let cycle: string;
    try {
      const config = JSON.parse(setRow.config_json) as { statuses: StatusConfig[]; cycle?: unknown };
      status = deriveState([], config.statuses, parent ? "amendment" : "proposal").status;
      cycle = String(config.cycle ?? "");
    } catch {
      return refuse(500, "bad-config"); // a set with no default status for this kind cannot take a new item
    }
    const origin = source ? `Re-filed from #${refiledFrom as number} (${source.id})` : (offer?.credit ?? null);
    const statements = [
      roleGuard(db, member.fingerprint, set, MAY.propose),
      guard(
        db,
        "EXISTS (SELECT 1 FROM sets WHERE id = ? AND json_extract(config_json, '$.cycle') IS json_extract(?, '$.cycle') AND json_extract(config_json, '$.statuses') IS json_extract(?, '$.statuses'))",
        set,
        setRow.config_json,
        setRow.config_json,
      ), // the cycle and default status it is filed under: a term close lands first, or this looks again
      ...(offer?.guards ?? []),
      ...(offer ? [] : baseGuards(db, set, draft.changes, bases, parentRev !== undefined)),
      ...(parent
        ? [
            guard(
              db,
              `EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND passed_first IS NULL AND ${NOT_DECLARED})`,
              set,
              parent.id,
            ),
          ]
        : []),
      ...(source
        ? [guard(db, "EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND passed_first IS NOT NULL)", set, source.id)]
        : []),
      db
        .prepare(
          "INSERT INTO proposals (set_id, id, number, cycle, parent_id, proposer_fingerprint, proposer_name, status_id, state, lock_state, current_rev, created_at, updated_at, filing_key_hash, filing_body_hash) VALUES (?, ?, (SELECT COALESCE(MAX(number), 0) + 1 FROM proposals), ?, ?, ?, ?, ?, 'open', 'draft', 1, ?, ?, ?, ?)",
        )
        .bind(set, id, cycle, parent?.id ?? null, member.fingerprint, member.name, status, now, now, keyHash, bodyHash),
      revisionRow(db, set, id, 1, "create", ctx, draft, { origin, report: null }),
      ...(answers
        ? [
            targetGuard(db, set, answers.forId),
            rulesGuard(db, set, setRow.config_json, answers.instanceJson),
            ...declarationRows(db, set, id, answers.forId, member, null, now),
          ]
        : []),
      ...(offer ? [offer.link(id)] : []),
      bump(db, now),
      db.prepare("SELECT number FROM proposals WHERE set_id = ? AND id = ?").bind(set, id),
      readVersion(db),
    ];
    // The stored snapshot's patch has no words for a declaration, so a report goes without one, as declaring does.
    const done = await commitStored(
      ctx,
      statements,
      answers
        ? noPatch
        : filingPatch(ctx, { set, id, parent: parent?.id ?? null, rev: 1, cycle, status, proposer: member.name, origin, draft }),
    );
    if (done.conflict) {
      // Removed or demoted during the request: refused. Otherwise someone else took the letter or number, or the base moved: look again.
      if (!(await roleStill(db, member.fingerprint, set, MAY.propose))) return refuse(403, "forbidden");
      const moved = await shownRefusal(ctx);
      if (moved) return moved;
      continue;
    }
    const n = done.results.length;
    const number = done.results[n - 2]?.results?.[0]?.["number"];
    if (draft.changes.length) scheduleAutoReview(ctx, set, Number(number), 1); // a report that asks for no change has no wording to review
    return created({ id, number, revision: 1, dataVersion: done.results[n - 1]?.results?.[0]?.["dataVersion"] });
  }
  return refuse(409, "conflict");
}

/** The wording of a revision as comparable text: each document's text by id, and the blanks, both in a fixed order. */
export const wordingKey = (changes: Array<{ docId: string; text: string }>, blanks: Record<string, unknown>): string =>
  JSON.stringify([
    changes.map((c) => [c.docId, c.text]).sort(([a], [b]) => String(a).localeCompare(String(b))),
    Object.keys(blanks)
      .sort()
      .map((k) => [k, blanks[k]]),
  ]);

/** The changes without a document sent as its base has it, which says nothing. */
async function sayingSomething(changes: Change[]): Promise<Change[]> {
  const same = await Promise.all(changes.map(async (c) => (await sha256Hex(c.text)) === c.baseSha));
  return changes.filter((_, i) => !same[i]);
}

/** `wordingKey` of what `sayingSomething` leaves, without a blank no text uses. */
function heldWording(held: Change[], blanks: Record<string, unknown>): string {
  return wordingKey(held, Object.fromEntries(Object.entries(blanks).filter(([name]) => held.some((c) => c.text.includes(`[[${name}]]`)))));
}

/**
 * POST /api/proposal/<number>/edit {set, expectedRev, ...draft}: the author appends a revision to an unlocked draft. One that leaves the
 * wording as it is keeps the stored changes, and is saved although the adopted text has moved (SPEC §9). `changes` left out says that no
 * wording was touched: the stored ones stand, and the blanks in them unless `blanks` is sent.
 */
export async function edit(ctx: Ctx, [numberText]: string[]): Promise<Response> {
  const { db, member, body, now } = ctx;
  const set = body["set"];
  const expectedRev = body["expectedRev"];
  const untouched = body["changes"] === undefined;
  const draft = parseDraft(untouched ? { ...body, changes: [] } : body, untouched);
  if (typeof set !== "string" || !SET_ID.test(set) || !draft || !Number.isSafeInteger(expectedRev) || (expectedRev as number) < 1)
    return bad();
  if (!mayDo(member, set, "propose")) return refuse(403, "forbidden");

  type Row = {
    id: string;
    parent_id: string | null;
    proposer_fingerprint: string | null;
    state: string;
    lock_state: string;
    current_rev: number;
    passed_first: string | null;
    title: string;
    origin_text: string | null;
    report_number: string | null;
    changes_json: string;
    blanks_json: string;
    alternatives_json: string;
  };
  const check = async (): Promise<Response | { row: Row; bases: Bases; rewords: boolean; keeps: boolean; next: Draft }> => {
    const row = await db
      .prepare(
        "SELECT p.id, p.parent_id, p.proposer_fingerprint, p.state, p.lock_state, p.current_rev, p.passed_first, r.title, r.origin_text, r.report_number, r.changes_json, r.blanks_json, r.alternatives_json FROM proposals p JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev WHERE p.set_id = ? AND p.number = ?",
      )
      .bind(set, Number(numberText))
      .first<Row>();
    if (!row) return refuse(404, "not-found"); // the role is for the set named, so the proposal must be in it
    if (row.proposer_fingerprint !== member.fingerprint) return refuse(403, "forbidden");
    if (row.state !== "open") return refuse(409, "closed");
    if (await isDeclared(db, set, row.id)) return refuse(409, "minority-report");
    if (row.passed_first !== null) return refuse(409, "passed-first");
    if (row.lock_state !== "draft") return refuse(409, "locked");
    if (row.current_rev !== expectedRev) return refuse(409, "stale-revision");
    const held = JSON.parse(row.changes_json) as Change[];
    const bases = await chainBases(db, set, row.parent_id);
    const changes = untouched ? held : tidied(draft.changes, bases, held);
    const [sent, stored] = [await sayingSomething(changes), await sayingSomething(held)];
    const blanks = untouched && body["blanks"] === undefined ? (JSON.parse(row.blanks_json) as Draft["blanks"]) : draft.blanks;
    // The amendment is written on this wording; the title and explanation stay the author's (SPEC §5).
    const rewords = heldWording(sent, blanks) !== heldWording(stored, JSON.parse(row.blanks_json));
    // The same words written on a newer text are the author's answer to it, not the wording kept.
    const keeps = !rewords && sent.every((c) => stored.some((h) => h.docId === c.docId && h.baseSha === c.baseSha));
    if (rewords && (await db.prepare(CONSIDERING_BELOW).bind(set, row.id).first())) return refuse(409, "amendment-pending");
    const refusal =
      baseRefusal(changes, bases, keeps, held) ??
      (await alternativesRefusal(db, set, draft.alternatives, { self: row.id, held: JSON.parse(row.alternatives_json) as string[] })) ??
      // Nor one it goes with (SPEC §5): the chair or the author takes it out of the group first.
      ((await holds(db, goesWithOneOf(set, row.id, draft.alternatives))) ? refuse(409, "goes-with") : null);
    return refusal ?? { row, bases, rewords, keeps, next: { ...draft, blanks, changes: keeps ? held : changes } };
  };

  const first = await check();
  if (first instanceof Response) return first;
  const { row, bases, rewords, keeps, next } = first;
  await retitle(db, set, next, row, bases);
  const rev = row.current_rev + 1;
  const [tied, tiedParams] = goesWithOneOf(set, row.id, next.alternatives);
  const roles = MAY.propose;
  const done = await commitStored(
    ctx,
    [
      roleGuard(db, member.fingerprint, set, roles),
      guard(
        db,
        `EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND current_rev = ? AND lock_state = 'draft' AND state = 'open' AND passed_first IS NULL AND proposer_fingerprint IS ? AND ${NOT_DECLARED})`,
        set,
        row.id,
        row.current_rev,
        row.proposer_fingerprint,
      ), // the author the right was judged on
      guard(db, `NOT ${tied}`, ...tiedParams),
      ...(rewords ? [guard(db, `NOT EXISTS (${CONSIDERING_BELOW})`, set, row.id)] : []),
      ...(keeps
        ? bases.chain.map((a) => guard(db, "EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND state = 'open')", set, a.id))
        : baseGuards(db, set, next.changes, bases)),
      revisionRow(db, set, row.id, rev, "edit", ctx, next, { origin: row.origin_text, report: row.report_number }),
      db.prepare("UPDATE proposals SET current_rev = ?, updated_at = ? WHERE set_id = ? AND id = ?").bind(rev, now, set, row.id),
      bump(db, now),
      readVersion(db),
    ],
    wordingPatch(ctx, set, row.id, next),
  );
  if (done.conflict) {
    // Lost a race: say why, from what is there now.
    if (!(await roleStill(db, member.fingerprint, set, roles))) return refuse(403, "forbidden");
    const again = (await shownRefusal(ctx)) ?? (await check());
    return again instanceof Response ? again : refuse(409, "conflict");
  }
  scheduleAutoReview(ctx, set, Number(numberText), rev);
  return created({
    id: row.id,
    number: Number(numberText),
    revision: rev,
    dataVersion: done.results[done.results.length - 1]?.results?.[0]?.["dataVersion"],
  });
}
