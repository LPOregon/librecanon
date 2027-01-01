// Builds the Snapshot (SPEC.md §7) from D1. Every table is read in ONE db.batch, which D1 runs as a
// single transaction, so a concurrent write can never leave a proposal pointing at a revision the read missed.
import { rebaseProposal } from "../core/compute";
import { branding as parseBranding, organization as parseOrganization } from "../core/instanceSettings";
import { editsOf, type Edit } from "../core/merge/difflib";
import { splitlines } from "../core/merge/merge";
import { SNAPSHOT_FORMAT_V } from "../core/snapshot";
import { appliedRationales } from "../core/report";
import type {
  AcceptedRationale,
  ConsiderationEntry,
  Correction,
  PlacementEntry,
  SetSnapshot,
  SnapComment,
  SnapEdition,
  SnapProposal,
  Snapshot,
  StateEvent,
  StatusEntry,
  Visibility,
  Wording,
} from "../core/snapshot";
import type { D1 } from "./d1";
import { sha256Hex } from "../core/hash";

export type Row = Record<string, unknown>;
export type Change = { docId: string; baseSha: string; text: string };
/** A set's adopted texts by document id. */
export type Adopted = Map<string, { text: string; sha: string }>;
const s = (v: unknown): string => String(v);
const opt = <T>(v: unknown, f: (x: string) => T): T | undefined => (v === null || v === undefined ? undefined : f(s(v)));
const json = (v: unknown): unknown => JSON.parse(s(v));

/** (`readRevisions` in worker/read.ts lists these revisions and, on purpose, each Update as well.) Subqueries over `proposals p`: the revision whose wording readers see, and when it last changed (SPEC §7). A patch of the stored snapshot asks them again. */
export const WORDING_REV =
  "(SELECT MAX(wording.rev) FROM proposal_revisions wording LEFT JOIN proposal_revisions prior ON prior.set_id = wording.set_id AND prior.proposal_id = wording.proposal_id AND prior.rev = wording.rev - 1 WHERE wording.set_id = p.set_id AND wording.proposal_id = p.id AND (wording.rev = p.filed_rev OR (wording.rev > p.filed_rev AND wording.reason IN ('edit', 'fold', 'agree') AND (wording.changes_json <> prior.changes_json OR wording.blanks_json <> prior.blanks_json))))";
/** The newest revision that did more than relate competing versions or put the title right: every one after it reads the same (SPEC §5). */
const WORDING_FROM =
  "(SELECT MAX(r4.rev) FROM proposal_revisions r4 WHERE r4.set_id = p.set_id AND r4.proposal_id = p.id AND r4.rev <= p.current_rev AND r4.reason NOT IN ('relate', 'title', 'condition'))";
export const REVISED_AT =
  "(SELECT MAX(r2.created_at) FROM proposal_revisions r2 WHERE r2.set_id = p.set_id AND r2.proposal_id = p.id AND r2.rev >= p.filed_rev AND r2.reason IN ('edit', 'fold', 'agree'))";

/** When the wording last changed after filing: the time of `WORDING_REV`'s revision; null while that is the filed one (SPEC §7, §20). */
const REWORDED_AT = `(SELECT r5.created_at FROM proposal_revisions r5 WHERE r5.set_id = p.set_id AND r5.proposal_id = p.id AND r5.rev > p.filed_rev AND r5.rev = ${WORDING_REV})`;

/** When an Update last placed the wording on a newer text, unchanged since `WORDING_REV` (SPEC §5, §7); null when none has.
 *  `filed_rev` is implied by `WORDING_REV` today; it stays so that nothing from before filing can show if that ever changes (SPEC §20). */
const RESTATED_AT = `(SELECT MAX(r3.created_at) FROM proposal_revisions r3 WHERE r3.set_id = p.set_id AND r3.proposal_id = p.id AND r3.rev >= p.filed_rev AND r3.reason = 'rebase' AND r3.rev > COALESCE(${WORDING_REV}, p.current_rev))`;

/** With `comments`: its words are served. A withdrawn one's only on a private instance (SPEC §20); the row and the backup keep them. */
export const SERVED = "(comments.withdrawn_at IS NULL OR EXISTS (SELECT 1 FROM instance_settings WHERE id = 1 AND visibility = 'private'))";
const QUERIES = [
  "SELECT visibility, easter_eggs, organization_json, branding_json, minority_report_json, data_version FROM instance_settings WHERE id = 1",
  "SELECT id, config_json FROM sets ORDER BY sort_order, id",
  "SELECT set_id, id, text, sha, previous_sha FROM documents ORDER BY set_id, sort_order, id",
  `SELECT p.set_id, p.id, p.number, p.cycle, p.parent_id, p.proposer_name, p.status_id, p.state, p.lock_state, p.current_rev, p.passed_first, p.group_id, p.updated_at, r.title, r.sections_json, r.blanks_json, r.alternatives_json, r.condition_text, r.origin_text, r.report_number, r.changes_json, ${WORDING_REV} AS wording_rev, ${WORDING_FROM} AS wording_from, ${REVISED_AT} AS revised_at, ${REWORDED_AT} AS reworded_at, ${RESTATED_AT} AS restated_at FROM proposals p JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev WHERE p.number IS NOT NULL ORDER BY p.number`,
  `SELECT id, set_id, proposal_id, author_name, CASE WHEN ${SERVED} THEN quote END AS quote, CASE WHEN ${SERVED} THEN body ELSE '' END AS body, reply_to, withdrawn_at, created_at FROM comments WHERE committee_only = 0 ORDER BY created_at, id`,
  "SELECT id, set_id, proposal_id, status_id, event_kind, recorder_name, recorded_date, created_at, note, ballot, tally_json, roll_json, without_objection, consensus, as_amended, reconsiders_event_id, bound_rev, from_rev, target_event_id, placement, carried, question, held_to, group_event_id FROM status_events ORDER BY id",
  "SELECT set_id, slug, title, designation, published_by_name, published_at FROM editions ORDER BY published_at, slug",
  // The texts a rebase needs as `old`: earlier adopted texts, and every revision of a proposal that has amendments.
  "SELECT b.set_id, b.doc_id, b.sha, b.text FROM base_texts b JOIN documents d ON d.set_id = b.set_id AND d.id = b.doc_id WHERE b.sha <> d.sha",
  "SELECT r.set_id, r.proposal_id, r.changes_json FROM proposal_revisions r JOIN proposals p ON p.set_id = r.set_id AND p.id = r.proposal_id AND r.rev >= p.filed_rev WHERE (r.set_id, r.proposal_id) IN (SELECT set_id, parent_id FROM proposals WHERE parent_id IS NOT NULL)",
  // Who signed a minority report in the app; the fingerprint is never selected (SPEC §5, §20).
  "SELECT set_id, proposal_id, name, note FROM minority_signers ORDER BY created_at, rowid",
  // Which proposals are declared minority reports, for what, by whom (SPEC §5); never the fingerprint.
  "SELECT set_id, proposal_id, for_id, declarer_name, created_at FROM minority_reports",
  // The revisions a decision or consideration bound (SPEC §5): their wording is served beside the entry.
  "SELECT r.set_id, r.proposal_id, r.rev, r.blanks_json, r.changes_json FROM proposal_revisions r JOIN proposals p ON p.set_id = r.set_id AND p.id = r.proposal_id AND r.rev >= p.filed_rev WHERE EXISTS (SELECT 1 FROM status_events e WHERE e.set_id = r.set_id AND e.proposal_id = r.proposal_id AND (e.bound_rev = r.rev OR e.from_rev = r.rev))",
  // The current acceptance per decision and heading only (SPEC §5): a replaced or pending one and whoever supplied any are committee-only (§20).
  "SELECT r.id, r.set_id, r.proposal_id, r.decision_id, r.bound_rev, r.heading, r.text, r.acceptor_name, r.accepted_at FROM report_rationales r WHERE r.accepted_at IS NOT NULL AND r.id = (SELECT MAX(x.id) FROM report_rationales x WHERE x.set_id = r.set_id AND x.proposal_id = r.proposal_id AND x.decision_id = r.decision_id AND x.heading = r.heading AND x.accepted_at IS NOT NULL) ORDER BY r.id",
] as const;

const group = <T extends Row>(rows: T[], key: (r: T) => string): Map<string, T[]> => {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const list = m.get(k);
    if (list) list.push(r);
    else m.set(k, [r]);
  }
  return m;
};

export function statusEntry(r: Row, wording: Wording | undefined, together?: StatusEntry["together"]): StatusEntry {
  return {
    id: s(r["id"]),
    status: s(r["status_id"]),
    ...(r["recorded_date"] != null && { date: s(r["recorded_date"]) }),
    by: s(r["recorder_name"]),
    ...(r["note"] != null && { note: s(r["note"]) }),
    ...(r["ballot"] != null && { ballot: s(r["ballot"]) }),
    ...(r["tally_json"] != null && { tally: json(r["tally_json"]) as StatusEntry["tally"] }),
    ...(r["roll_json"] != null && { roll: json(r["roll_json"]) as StatusEntry["roll"] }),
    ...(r["without_objection"] === 1 && { withoutObjection: true }),
    ...(r["consensus"] === 1 && { consensus: true }),
    ...(r["as_amended"] === 1 && { asAmended: true }),
    ...(r["reconsiders_event_id"] != null && { reconsiders: s(r["reconsiders_event_id"]) }),
    ...(r["bound_rev"] != null && { boundRev: Number(r["bound_rev"]) }),
    ...(together && { together }),
    ...(wording && { wording }),
  };
}

/** A correction row as the snapshot carries it: the count is the roll's own when there is a roll (the Worker stored it so). */
function correctionOf(r: Row): Correction {
  return {
    id: s(r["id"]),
    tally: json(r["tally_json"]) as Correction["tally"],
    ...(r["roll_json"] != null && { roll: json(r["roll_json"]) as Correction["roll"] }),
    reason: s(r["note"]),
    source: s(r["ballot"]),
    by: s(r["recorder_name"]),
    date: s(r["recorded_date"] ?? r["created_at"]),
    recordedAt: s(r["created_at"]),
  };
}

/** A placement vote: what was asked, the placement, whether it carried, the decision it concerned, and how it was decided. */
export function placementEntryOf(r: Row, corrections: Correction[] | undefined): PlacementEntry {
  return {
    id: s(r["id"]),
    decision: s(r["target_event_id"]),
    question: s(r["question"]),
    placement: s(r["placement"]) as PlacementEntry["placement"],
    carried: r["carried"] === 1,
    boundRev: Number(r["bound_rev"]),
    ...(r["recorded_date"] != null && { date: s(r["recorded_date"]) }),
    by: s(r["recorder_name"]),
    ...(r["note"] != null && { note: s(r["note"]) }),
    ...(r["ballot"] != null && { ballot: s(r["ballot"]) }),
    ...(r["tally_json"] != null && { tally: json(r["tally_json"]) as PlacementEntry["tally"] }),
    ...(r["roll_json"] != null && { roll: json(r["roll_json"]) as PlacementEntry["roll"] }),
    ...(r["without_objection"] === 1 && { withoutObjection: true }),
    ...(r["consensus"] === 1 && { consensus: true }),
    ...(corrections && { corrections }),
  };
}

const when = (r: Row): string => s(r["recorded_date"] ?? r["created_at"]);

export function considerationEntry(r: Row, wording: Wording | undefined, fromWording: Wording | undefined): ConsiderationEntry {
  const kind = r["event_kind"];
  const action = kind === "return_to_drafting" ? "release" : kind === "agree" ? "agree" : "begin";
  const authorization = action === "release" || r["note"] != null ? { authorization: s(r["note"]) } : {};
  const from = action === "agree" ? { fromRev: Number(r["from_rev"]), ...(fromWording && { fromWording }) } : {};
  return {
    id: s(r["id"]),
    action,
    boundRev: Number(r["bound_rev"]),
    ...(wording && { wording }),
    ...from,
    by: s(r["recorder_name"]),
    date: when(r),
    ...authorization,
  };
}

function stateEvent(r: Row): StateEvent {
  return {
    id: s(r["id"]),
    event: s(r["event_kind"]) as StateEvent["event"],
    by: s(r["recorder_name"]),
    date: when(r),
    ...(r["event_kind"] === "cycle-closed" && { recordedAt: s(r["created_at"]) }),
    ...(r["note"] != null && { note: s(r["note"]) }),
    ...(r["held_to"] != null && { to: s(r["held_to"]) }),
    ...(r["event_kind"] === "hold-undone" && { undoes: s(r["target_event_id"]) }),
    ...(r["event_kind"] === "outcome" && { closes: s(r["target_event_id"]) }),
  };
}

/** A declared minority report: what it answers, who declared it and when, and each signature in the order made (names are not unique). */
const minorityOf = (r: Row, signed: Row[]): NonNullable<SnapProposal["minorityReport"]> => ({
  for: s(r["for_id"]),
  ...opt(r["declarer_name"], (declaredBy) => ({ declaredBy })),
  declaredAt: s(r["created_at"]),
  signers: signed.map((x) => ({ name: s(x["name"]), ...opt(x["note"], (note) => ({ note })) })),
});

/** A settings object (organization, branding) as the settings endpoint's own validator reads it: one that does not pass is not served, however it got into the column. Undefined when empty. */
const known = <T extends object>(raw: unknown, check: (v: unknown) => T | undefined): T | undefined => {
  const v = check(json(raw));
  return v && Object.keys(v).length ? v : undefined;
};

/** What a proposal reads once its ancestors and it apply: each document's text, the documents in conflict, and what each rebase found. */
export type Effective = {
  texts: Map<string, string>;
  conflicted: Set<string>;
  results: Array<"rebased" | "conflict" | "empty">;
  /** This amendment's own text of each document in conflict, with the text it was written on. */
  written: Map<string, { base: string; text: string }>;
};
type Based = { docId: string; baseSha: string };
type Rebasing<C extends Based> = {
  /** The change's own text; `base` is the text it was written on. */
  own(c: C, base: string): string | Promise<string>;
  /** The text `c.baseSha` names, once the base has moved on; undefined when it cannot be found. */
  old(c: C): Promise<string | undefined>;
  rebase(
    c: C,
    old: string,
    base: string,
  ): { result: Effective["results"][number]; text: string | null } | Promise<{ result: Effective["results"][number]; text: string | null }>;
};

/**
 * `changes` applied over what the parent reads (`above`; absent for a top-level proposal): its own text, or, when the base it was
 * written on has moved on (SPEC §5, behind), that text rebased onto the parent's effective text (SPEC §6, Inputs).
 */
export async function layered<C extends Based>(
  above: Effective | undefined,
  adopted: Adopted,
  changes: C[],
  how: Rebasing<C>,
): Promise<Effective> {
  const texts = new Map(above?.texts);
  // An amendment whose parent is behind is behind too, with the parent's worst result: its parent's conflict is
  // its own, and a parent whose changes are all in the adopted text leaves the amendment rebased, not empty.
  const conflicted = new Set(above?.conflicted);
  const results: Effective["results"] = (above?.results ?? []).map((r) => (r === "empty" ? "rebased" : r));
  const written: Effective["written"] = new Map();
  // One in conflict, or an amendment already in its parent, is read against what it was written on (SPEC §5).
  const keep = async (c: C, old: string | undefined): Promise<void> => {
    if (old !== undefined) written.set(c.docId, { base: old, text: await how.own(c, old) });
  };
  for (const c of changes) {
    if (conflicted.has(c.docId)) {
      await keep(c, await how.old(c));
      continue;
    }
    const inherited = above?.texts.get(c.docId);
    const base = inherited ?? adopted.get(c.docId)?.text ?? "";
    if ((inherited !== undefined ? await sha256Hex(inherited) : adopted.get(c.docId)?.sha) === c.baseSha) {
      texts.set(c.docId, await how.own(c, base));
      continue;
    }
    const old = await how.old(c);
    const rebased = old === undefined ? undefined : await how.rebase(c, old, base);
    results.push(rebased?.result ?? "conflict");
    if (!rebased || rebased.result === "conflict") conflicted.add(c.docId);
    if (!rebased || rebased.result !== "rebased") await keep(c, old);
    texts.set(c.docId, rebased?.text ?? base);
  }
  return { texts, conflicted, results, written };
}

export const diffTexts = (base: string, text: string): Edit[] => editsOf(splitlines(base), splitlines(text));

/** Every edit is against the adopted text, ancestors' changes included (SPEC §6, §7): that is what Combine merges. */
export const editsAgainst = (eff: Effective, adopted: Adopted, diff = diffTexts): SnapProposal["edits"] =>
  // fromEntries, not assignment: a document id of "__proto__" must stay an ordinary key.
  Object.fromEntries(
    [...eff.texts].map(([docId, text]) => [docId, eff.conflicted.has(docId) ? [] : diff(adopted.get(docId)?.text ?? "", text)]),
  );

// shortcut: each such amendment repeats the parent's old text whole, and a top-level proposal in conflict a whole adopted document; hash it into `baseTexts` when the body nears D1's 2 MB row.
export const behindOf = (parentId: unknown, { results, written }: Effective): SnapProposal["behind"] => {
  const result = results.includes("conflict") ? "conflict" : results.includes("rebased") ? "rebased" : results[0];
  // Every kept document, one the parent already holds included: an update is refused unless each it shows no edits for is here.
  // One already in the adopted text is finished business: no edit opens on it.
  const none = result === "rebased" || (result === "empty" && parentId == null);
  const read = none ? [] : [...written].map(([docId, w]) => [docId, { base: w.base, edits: diffTexts(w.base, w.text) }]);
  const key = result === "empty" ? "included" : "written";
  return (
    result && { onto: parentId == null ? "adopted" : s(parentId), result, ...(read.length > 0 && { [key]: Object.fromEntries(read) }) }
  );
};

/**
 * The wording revision `boundRev` had (SPEC §5): "current" when `current` (the revision readers see of a top-level proposal that is not behind);
 * otherwise the edits it carried against the base it was written on, whose text goes to `keep` unless it is a current document. Never the current wording.
 */
export async function revisionWording(
  rev: { boundRev: number; changes: Change[]; blanks: Wording["blanks"] },
  current: boolean,
  adopted: Adopted,
  textOf: (c: Change) => Promise<string | undefined>,
  keep: (sha: string, text: string) => void,
  diff: (c: Change, base: string) => Edit[] = (c, base) => diffTexts(base, c.text),
): Promise<Wording> {
  const { boundRev, changes, blanks } = rev;
  const baseShas = Object.fromEntries(changes.map((c) => [c.docId, c.baseSha]));
  if (current) return { boundRev, baseShas, blanks, edits: "current" };
  const out: Array<[string, { baseSha: string; edits: Edit[] }]> = [];
  for (const c of changes) {
    const held = adopted.get(c.docId);
    const base = held?.sha === c.baseSha ? held.text : await textOf(c);
    if (base === undefined) return { boundRev, baseShas, blanks, edits: null };
    if (held?.sha !== c.baseSha) keep(c.baseSha, base);
    out.push([c.docId, { baseSha: c.baseSha, edits: diff(c, base) }]);
  }
  return { boundRev, baseShas, blanks, edits: Object.fromEntries(out) };
}

// `commentPatch` (stored.ts) builds the same object in SQL: keep the two alike.
const commentOf = (c: Row): SnapComment => ({
  id: Number(c["id"]),
  by: s(c["author_name"]),
  createdAt: s(c["created_at"]),
  ...(c["quote"] != null && { quote: s(c["quote"]) }),
  body: s(c["body"]),
  ...(c["reply_to"] != null && { replyTo: Number(c["reply_to"]) }),
  ...(c["withdrawn_at"] != null && { withdrawnAt: s(c["withdrawn_at"]) }),
});

type EntryParts = {
  depth: number;
  edits: SnapProposal["edits"];
  behind?: SnapProposal["behind"];
  events?: Row[];
  wordings?: Map<Row, Wording | undefined>;
  fromWordings?: Map<Row, Wording | undefined>;
  /** For an event recorded with others: its group, and the other proposals in the order recorded. */
  together?: (event: Row) => StatusEntry["together"];
  /** The ids of what it goes with, in number order (SPEC §5). */
  goesWith?: string[];
  rationales?: Row[];
  minority?: SnapProposal["minorityReport"];
  comments?: Row[];
};

/** One proposal of the snapshot from its row (joined to its current revision) and what was worked out about it. */
export function proposalEntry(p: Row, parts: EntryParts): SnapProposal {
  const state = s(p["state"]);
  const entries = parts.events ?? [];
  const correctionsOf = group(
    entries.filter((e) => e["event_kind"] === "correction"),
    (e) => s(e["target_event_id"]),
  );
  const corrected = (e: Row) => {
    const list = correctionsOf.get(s(e["id"]));
    return list ? { corrections: list.map(correctionOf) } : {};
  };
  const placements = entries.filter((e) => e["event_kind"] === "placement");
  return {
    id: s(p["id"]),
    title: s(p["title"]),
    number: Number(p["number"]),
    state: state === "withdrawn" ? "withdrawn" : state === "open" ? "open" : "closed",
    ...(state === "folded" && { folded: true }),
    author: s(p["proposer_name"]),
    cycle: s(p["cycle"]),
    status: s(p["status_id"]),
    statusHistory: entries
      .filter((e) => e["event_kind"] === "status")
      .map((e) => ({ ...statusEntry(e, parts.wordings?.get(e), parts.together?.(e)), ...corrected(e) })),
    considerationHistory: entries
      .filter((e) => ["consider", "return_to_drafting", "agree"].includes(s(e["event_kind"])))
      .map((e) => considerationEntry(e, parts.wordings?.get(e), parts.fromWordings?.get(e))),
    stateHistory: entries
      .filter((e) =>
        ["withdraw", "restore", "fold", "cycle-closed", "held-over", "hold-undone", "assigned", "outcome", "goes-with"].includes(
          s(e["event_kind"]),
        ),
      )
      .map(stateEvent),
    ...(placements.length > 0 && {
      placementHistory: placements.map((e) => placementEntryOf(e, correctionsOf.get(s(e["id"]))?.map(correctionOf))),
    }),
    ...(parts.rationales && {
      rationales: parts.rationales.map((r): AcceptedRationale => ({
        id: s(r["id"]),
        heading: s(r["heading"]),
        text: s(r["text"]),
        decision: s(r["decision_id"]),
        revision: Number(r["bound_rev"]),
        acceptedBy: s(r["acceptor_name"]),
        acceptedAt: s(r["accepted_at"]),
      })),
    }),
    ...opt(p["report_number"], (reportNumber) => ({ reportNumber })),
    ...opt(p["origin_text"], (origin) => ({ origin })),
    ...opt(p["passed_first"], (passedFirst) => ({ passedFirst })),
    ...(parts.minority && { minorityReport: parts.minority }),
    revision: Number(p["current_rev"]),
    ...(Number(p["wording_from"] ?? p["current_rev"]) < Number(p["current_rev"]) && { wordingFrom: Number(p["wording_from"]) }),
    wordingRevision: Number(p["wording_rev"] ?? p["current_rev"]),
    ...opt(p["revised_at"], (revisedAt) => ({ revisedAt })),
    ...opt(p["reworded_at"], (rewordedAt) => ({ rewordedAt })),
    ...opt(p["restated_at"], (restatedAt) => ({ restatedAt })),
    ...opt(p["parent_id"], (parentId) => ({ parentId })),
    depth: parts.depth,
    alternatives: json(p["alternatives_json"]) as string[],
    ...opt(p["condition_text"], (condition) => ({ condition })),
    ...(parts.goesWith?.length && { goesWith: parts.goesWith }),
    locked: p["lock_state"] !== "draft",
    blanks: json(p["blanks_json"]) as SnapProposal["blanks"],
    body: (json(p["sections_json"]) as Array<{ heading: string; text: string }>).map(({ heading, text }) => ({
      heading,
      text,
    })) as SnapProposal["body"],
    edits: parts.edits,
    ...(parts.behind && { behind: parts.behind }),
    comments: (parts.comments ?? []).map(commentOf),
    updatedAt: s(p["updated_at"]),
  };
}

export async function assembleSnapshot(db: D1, opts: { now?: () => string } = {}): Promise<Snapshot> {
  const out = (await db.batch(QUERIES.map((q) => db.prepare(q)))) as Array<{ results: Row[] }>;
  const [
    settings,
    sets,
    documents,
    proposals,
    comments,
    events,
    editions,
    oldBases,
    parentRevisions,
    signers,
    reports,
    boundRows,
    rationales,
  ] = out.map((o) => o.results) as [Row[], Row[], Row[], Row[], Row[], Row[], Row[], Row[], Row[], Row[], Row[], Row[], Row[]];
  const cfg = settings[0];
  if (!cfg) throw new Error("instance_settings row is missing"); // the schema inserts it; without it nothing can be trusted

  const organization = known(cfg["organization_json"], parseOrganization);
  const branding = known(cfg["branding_json"], parseBranding);
  const docsBySet = group(documents, (r) => s(r["set_id"]));
  const proposalsBySet = group(proposals, (r) => s(r["set_id"]));
  const commentsBy = group(comments, (r) => `${s(r["set_id"])}/${s(r["proposal_id"])}`);
  const eventsBy = group(events, (r) => `${s(r["set_id"])}/${s(r["proposal_id"])}`);
  // One result for several: the later events name the first, which is found by being named.
  const firsts = new Set(events.flatMap((e) => (e["group_event_id"] != null ? [s(e["group_event_id"])] : [])));
  const groupOf = (e: Row): string | undefined =>
    e["group_event_id"] != null ? s(e["group_event_id"]) : firsts.has(s(e["id"])) ? s(e["id"]) : undefined;
  const groupsBy = group(firsts.size ? events.filter((e) => groupOf(e) !== undefined) : [], (e) => groupOf(e)!);
  const rationalesBy = group(rationales, (r) => `${s(r["set_id"])}/${s(r["proposal_id"])}`);
  const signersBy = group(signers, (r) => `${s(r["set_id"])}/${s(r["proposal_id"])}`);
  const reportBy = new Map(reports.map((r) => [`${s(r["set_id"])}/${s(r["proposal_id"])}`, r]));
  const editionsBySet = group(editions, (r) => s(r["set_id"]));
  const byId = new Map(proposals.map((p) => [`${s(p["set_id"])}/${s(p["id"])}`, p]));

  // Parse each stored list of changes once, and hash each text once: a stack of amendments asks again and again.
  const parsed = new WeakMap<Row, Change[]>();
  const changesOf = (row: Row): Change[] => parsed.get(row) ?? (parsed.set(row, json(row["changes_json"]) as Change[]), parsed.get(row)!);
  const hashes = new WeakMap<Change, Promise<string>>();
  const hashOf = (c: Change): Promise<string> => hashes.get(c) ?? (hashes.set(c, sha256Hex(c.text)), hashes.get(c)!);
  const oldAdopted = new Map(oldBases.map((r) => [`${s(r["set_id"])}/${s(r["doc_id"])}/${s(r["sha"])}`, s(r["text"])]));
  const boundBy = new Map(boundRows.map((r) => [`${s(r["set_id"])}/${s(r["proposal_id"])}/${s(r["rev"])}`, r]));
  const parentRevs = group(parentRevisions, (r) => `${s(r["set_id"])}/${s(r["proposal_id"])}`);

  /** The text with hash `sha`, if it was ever this proposal's base: a revision of an ancestor, or an adopted text, the current one included. */
  const textAt = async (setId: string, parentId: unknown, docId: string, sha: string): Promise<string | undefined> => {
    for (let id = parentId, n = 0; id != null && n < 100; n++) {
      for (const rev of parentRevs.get(`${setId}/${s(id)}`) ?? []) {
        for (const c of changesOf(rev)) if (c.docId === docId && (await hashOf(c)) === sha) return c.text;
      }
      id = byId.get(`${setId}/${s(id)}`)?.["parent_id"];
    }
    const current = docsBySet.get(setId)?.find((d) => s(d["id"]) === docId && s(d["sha"]) === sha);
    return oldAdopted.get(`${setId}/${docId}/${sha}`) ?? (current ? s(current["text"]) : undefined);
  };
  // In number order, as `proposals` is read.
  const groups = new Map<string, string[]>();
  for (const p of proposals) {
    if (p["group_id"] == null) continue;
    const key = `${s(p["set_id"])}/${s(p["group_id"])}`;
    groups.set(key, [...(groups.get(key) ?? []), s(p["id"])]);
  }
  const depthOf = (setId: string, p: Row): number => {
    let d = 0;
    for (let id = p["parent_id"]; id != null && d < 100; d++) id = byId.get(`${setId}/${s(id)}`)?.["parent_id"];
    return d;
  };

  const setSnapshots: SetSnapshot[] = await Promise.all(
    sets.map(async (setRow) => {
      const setId = s(setRow["id"]);
      const docs = docsBySet.get(setId) ?? [];
      const adopted = new Map(docs.map((d) => [s(d["id"]), { text: s(d["text"]), sha: s(d["sha"]) }]));
      const effectives = new Map<string, Promise<Effective>>();
      /** What each document reads once this proposal and its ancestors are applied. */
      const effective = (p: Row, seen: string[] = []): Promise<Effective> => {
        const id = s(p["id"]);
        let got = effectives.get(id);
        if (!got) {
          got = (async (): Promise<Effective> => {
            const parent =
              p["parent_id"] != null && !seen.includes(s(p["parent_id"])) ? byId.get(`${setId}/${s(p["parent_id"])}`) : undefined;
            return layered(parent ? await effective(parent, [...seen, id]) : undefined, adopted, changesOf(p), {
              own: (c) => c.text,
              old: (c) => textAt(setId, p["parent_id"], c.docId, c.baseSha),
              rebase: (c, old, base) => rebaseProposal(old, base, c.text),
            });
          })();
          effectives.set(id, got);
        }
        return got;
      };
      const baseTexts = new Map<string, string>();
      const memo = new Map<string, Promise<Wording | undefined>>();
      const wordingOf = (p: Row, boundRev: number, behind: boolean): Promise<Wording | undefined> => {
        const k = `${s(p["id"])}/${boundRev}`;
        return memo.get(k) ?? (memo.set(k, resolveWording(p, boundRev, behind)), memo.get(k)!);
      };
      const resolveWording = async (p: Row, boundRev: number, behind: boolean): Promise<Wording | undefined> => {
        const row = boundBy.get(`${setId}/${s(p["id"])}/${boundRev}`);
        if (!row) return undefined;
        // An amendment's current edits are its effective text (its parent's changes included, SPEC §7), not what its decision bound: always explicit.
        return revisionWording(
          { boundRev, changes: changesOf(row), blanks: json(row["blanks_json"]) as Wording["blanks"] },
          p["parent_id"] == null && boundRev === Number(p["current_rev"]) && !behind,
          adopted,
          (c) => textAt(setId, p["parent_id"], c.docId, c.baseSha),
          (sha, text) => void baseTexts.set(sha, text),
        );
      };
      const proposalSnapshots = await Promise.all(
        (proposalsBySet.get(setId) ?? []).map(async (p): Promise<SnapProposal> => {
          const key = `${setId}/${s(p["id"])}`;
          const eff = await effective(p);
          const behind = behindOf(p["parent_id"], eff);
          const events = eventsBy.get(key) ?? [];
          const wordings = new Map<Row, Wording | undefined>();
          const fromWordings = new Map<Row, Wording | undefined>();
          for (const e of events) {
            if (e["event_kind"] === "placement") continue; // its wording is the decision's: never resolved twice
            if (e["bound_rev"] != null) wordings.set(e, await wordingOf(p, Number(e["bound_rev"]), behind !== undefined));
            if (e["from_rev"] != null) fromWordings.set(e, await wordingOf(p, Number(e["from_rev"]), behind !== undefined));
          }
          return proposalEntry(p, {
            depth: depthOf(setId, p),
            edits: editsAgainst(eff, adopted),
            behind,
            events,
            wordings,
            fromWordings,
            together: (e) => {
              const first = groupOf(e);
              if (first === undefined) return undefined;
              const others = groupsBy.get(first)!.filter((x) => x !== e);
              return { group: first, with: others.map((x) => s(x["proposal_id"])) };
            },
            goesWith: p["group_id"] == null ? [] : groups.get(`${setId}/${s(p["group_id"])}`)!.filter((id) => id !== s(p["id"])),
            rationales: rationalesBy.get(key),
            minority: reportBy.has(key) ? minorityOf(reportBy.get(key)!, signersBy.get(key) ?? []) : undefined,
            comments: commentsBy.get(key),
          });
        }),
      );
      const config = json(setRow["config_json"]) as SetSnapshot["config"];
      // Only the acceptances the Report uses reach the public record (SPEC §5, §20): none for a reconsidered decision, a heading no
      // longer designated, or a declared minority report. The committee read keeps the whole history.
      for (const p of proposalSnapshots) {
        if (!p.rationales) continue;
        const applied = appliedRationales({ config } as SetSnapshot, p);
        if (applied.length) p.rationales = applied;
        else delete p.rationales;
      }
      return {
        id: setId,
        config,
        documents: docs.map((d) => ({
          id: s(d["id"]),
          base: { sha: s(d["sha"]), text: s(d["text"]) },
          ...(d["previous_sha"] != null && { changed: true as const }),
        })),
        ...(baseTexts.size > 0 && { baseTexts: Object.fromEntries(baseTexts) }),
        proposals: proposalSnapshots,
        editions: (editionsBySet.get(setId) ?? []).map((e): SnapEdition => ({
          slug: s(e["slug"]),
          name: s(e["title"]),
          designation: s(e["designation"]) as SnapEdition["designation"],
          date: s(e["published_at"]),
          publishedBy: s(e["published_by_name"]),
        })),
      };
    }),
  );

  return {
    v: SNAPSHOT_FORMAT_V,
    revision: Number(cfg["data_version"]),
    generatedAt: (opts.now ?? (() => new Date().toISOString()))(),
    visibility: s(cfg["visibility"]) as Visibility,
    minorityReport: json(cfg["minority_report_json"]) as Snapshot["minorityReport"],
    easterEggs: cfg["easter_eggs"] === 1,
    ...(organization && { organization }),
    ...(branding && { branding }),
    sets: setSnapshots,
  };
}
