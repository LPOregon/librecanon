// What the editor sends to `POST /api/propose` and `POST /api/proposal/<n>/edit` (SPEC §7, §10): each document's full text and the
// hash of the text it was written on. Pure, no Svelte. Everything here is derived from the snapshot the person was looking at, never
// from a fresh read at save time, so a change that landed meanwhile is a 409 and not a silent overwrite.
import { isDecided } from "../decision";
import { sha256Hex } from "../hash";
import type { Edit } from "../merge/difflib";
import { splitlines } from "../merge/merge";
import type { SetSnapshot, SnapProposal } from "../snapshot";
import { adoptedRange } from "./workbench";

export type DraftChange = { doc: string; baseSha: string; text: string };

export const PROPOSAL_LIMITS = { title: 120, condition: 200, sections: 10, heading: 80, section: 10_000, textBytes: 1_000_000 } as const;

/** The app supports two levels of amendment: the Worker refuses a third (`third-degree`) and the editor says why. `MAX_CHAIN` is only a data-size limit. */
export const MAX_AMENDMENT_DEPTH = 2;

/** True when amending a proposal at `parentDepth` would exceed the allowed depth. */
export const thirdDegreeWarning = (parentDepth: number, maxDepth: number = MAX_AMENDMENT_DEPTH): boolean => parentDepth + 1 > maxDepth;

/** Every stored text ends in a newline, as `applyEdits` ends the ones the page works out: the two are compared by hash (SPEC §4). */
export const ended = (text: string): string => (text.endsWith("\n") ? text : `${text}\n`);

/** `edits` (line edits against `base`) applied: the proposal's own text of the document, as `proposal_revisions.changes_json` holds it. */
export function applyEdits(base: string, edits: readonly Edit[]): string {
  const lines = splitlines(base);
  for (const [i1, i2, replacement] of [...edits].reverse()) lines.splice(i1, i2 - i1, ...replacement);
  return lines.join("\n") + "\n";
}

const adoptedOf = (set: SetSnapshot, doc: string) => set.documents.find((d) => d.id === doc)?.base;

/** A proposal's text of a document: the adopted text with its edits (an amendment's edits already carry its ancestors' changes, SPEC §6). */
export function effectiveText(set: SetSnapshot, p: SnapProposal, doc: string): string {
  const adopted = adoptedOf(set, doc);
  if (!adopted) throw new Error(`no such document: ${doc}`);
  return applyEdits(adopted.text, p.edits[doc] ?? []);
}

/** The text a proposal's change to `doc` is written on: its parent's text of it, else the adopted text. */
export function baseTextFor(set: SetSnapshot, p: SnapProposal, doc: string): string {
  const parent = p.parentId === undefined ? undefined : set.proposals.find((q) => q.id === p.parentId);
  if (p.parentId !== undefined && !parent) throw new Error(`parent #${p.parentId} is not in the snapshot`);
  return parent ? effectiveText(set, parent, doc) : (adoptedOf(set, doc)?.text ?? "");
}

/** The text a new change under `parent` (or on the adopted text, with no parent) is written on. */
export const newBaseText = (set: SetSnapshot, parent: SnapProposal | undefined, doc: string): string =>
  parent ? effectiveText(set, parent, doc) : (adoptedOf(set, doc)?.text ?? "");

/** Whose edits an edit of `p` is typed over: its own, or, for an amendment in conflict (which has none to show), its parent's. */
export const editedOn = (set: SetSnapshot, p: SnapProposal, doc: string): SnapProposal =>
  p.behind?.written?.[doc] ? (ownParent(set, p) ?? p) : p;

/**
 * Whether an edit can bring `p`, in conflict, up to date: every document it has no wording to show for (`edits` empty) must still be read by
 * `written`, or the save would leave that one out.
 */
export const retypable = (p: SnapProposal): boolean =>
  !!p.behind?.written && Object.entries(p.edits).every(([doc, edits]) => edits.length > 0 || !!p.behind!.written![doc]);

/** The revision a draft typed on `p` is kept and sent under: the oldest that reads as it does now, so relating competing versions, a new title from the
 *  chair and their change of the Depends on line leave it be (SPEC §5). */
export const wordedAt = (p: Pick<SnapProposal, "revision" | "wordingFrom">): number => p.wordingFrom ?? p.revision;
/** `p` reads as it did at `rev`: only competing versions, its title or its Depends on line were changed since, by the chair. */
export const stillWorded = (p: Pick<SnapProposal, "revision" | "wordingFrom"> | undefined, rev: number): boolean =>
  p !== undefined && rev >= wordedAt(p) && rev <= p.revision;

/** Said when a save was refused only for that: it goes through once more. */
export const relatedMeanwhile = (id: string): string =>
  `#${id} was changed meanwhile, but not its wording. Your words are kept: send them again.`;

type Kept = Pick<SnapProposal, "state" | "wordingRevision" | "condition" | "body">;
/**
 * Whether nobody has written in `now` since it was `then`: it was placed on a newer text, related to others or given a title by the chair,
 * and no more. The chair's change of the Depends on line counts as writing: a typed one is then held against it. A title, reason or Depends on line typed meanwhile still belongs on it (SPEC §9 Behind?).
 */
export const onlyPlaced = (then: Kept, now: Kept | undefined): boolean =>
  now !== undefined &&
  now.state === "open" &&
  now.wordingRevision === then.wordingRevision &&
  (now.condition ?? "") === (then.condition ?? "") &&
  JSON.stringify(now.body) === JSON.stringify(then.body);

/** The text the editor works on: the edited proposal's own text, else the amended proposal's, else the adopted text. */
export const workingText = (set: SetSnapshot, parent: SnapProposal | undefined, proposal: SnapProposal | undefined, doc: string): string =>
  proposal ? effectiveText(set, editedOn(set, proposal, doc), doc) : newBaseText(set, parent, doc);

/**
 * The `changes` of an edit: every document the proposal itself changes, each with the hash of the text it was written on. `edited`
 * replaces those documents' texts; the others are re-sent as they are, because an edit replaces the whole revision. A document an
 * amendment only inherits from its parent (its edits carry the parent's changes, SPEC §6) is not re-sent: it would make the
 * amendment change a document it never touched, and behind whenever the parent later changed it.
 */
export async function editChanges(
  set: SetSnapshot,
  p: SnapProposal,
  edited: ReadonlyArray<{ doc: string; text: string }>,
): Promise<DraftChange[]> {
  const mine = new Map(edited.map((e) => [e.doc, e.text]));
  const docs = [...new Set([...Object.keys(p.edits), ...mine.keys()])].filter(
    (d) => mine.has(d) || ((p.edits[d] ?? []).length > 0 && effectiveText(set, p, d) !== baseTextFor(set, p, d)),
  );
  return Promise.all(
    docs.map(async (doc) => ({
      doc,
      baseSha: await sha256Hex(baseTextFor(set, p, doc)),
      text: mine.get(doc) ?? effectiveText(set, p, doc),
    })),
  );
}

/** The `changes` of a new proposal or amendment: every edited document, each with the hash of the text it was written on. */
export async function newChanges(
  set: SetSnapshot,
  parent: SnapProposal | undefined,
  edited: ReadonlyArray<{ doc: string; text: string }>,
  writtenOn?: (doc: string) => string,
): Promise<DraftChange[]> {
  // `writtenOn` is the text the person actually edited (captured when the passage opened): a parent revised since must be refused, not overwritten.
  return Promise.all(
    edited.map(async (e) => ({
      doc: e.doc,
      baseSha: await sha256Hex(writtenOn ? writtenOn(e.doc) : newBaseText(set, parent, e.doc)),
      text: e.text,
    })),
  );
}

/** Rebuild the document text from edited lines, keeping the source's trailing newline. */
export const buildFileText = (sourceText: string, lines: string[]): string => lines.join("\n") + (sourceText.endsWith("\n") ? "\n" : "");

/**
 * The proposal that stops a change being written now: an amendment's parent that is itself behind. Its snapshot text is the rebased
 * one, but the Worker hashes what is stored, so a change written on it is always refused (`stale-base`); the parent's author or the
 * chair brings it current first (SPEC §5). `under` is the parent being amended, or, when editing, the edited proposal's own parent.
 */
export function blockingParent(under: SnapProposal | undefined): SnapProposal | undefined {
  return under?.behind ? under : undefined;
}
export const ownParent = (set: SetSnapshot, p: SnapProposal): SnapProposal | undefined =>
  p.parentId === undefined ? undefined : set.proposals.find((q) => q.id === p.parentId);

/** Whether everything `p` amends is still open; under a folded, withdrawn or closed one its record stays as it is (SPEC §5). */
export const openAbove = (set: SetSnapshot, p: SnapProposal): boolean => {
  const parent = ownParent(set, p);
  return !parent || (parent.state === "open" && openAbove(set, parent));
};

/**
 * An amendment that no longer fits its proposal as that now reads, so the Worker would refuse to fold it (SPEC §5). While the proposal
 * is itself behind, the Worker's answer can differ from this, so nothing is taken back then.
 */
export const misfit = (set: SetSnapshot, p: SnapProposal): boolean => {
  const parent = ownParent(set, p);
  return p.behind?.result === "conflict" && !!parent && !parent.behind && !isDecided(set, parent) && !parent.minorityReport;
};

/**
 * Why `p` offers no Edit or Amend, in the proposal page's words, or "" (SPEC §5). A conflict is said by its badge: no update to wait for.
 * `who.redacted` shows no names, so anyone who may propose reads as the author; the Worker checks by fingerprint.
 */
export function waitsFor(set: SetSnapshot, p: SnapProposal, who: { name?: string; mayPropose: boolean; redacted: boolean }): string {
  if (p.state !== "open" || !who.mayPropose || p.minorityReport || p.passedFirst !== undefined) return "";
  const parent = ownParent(set, p);
  const under = blockingParent(parent) ?? blockingParent(p);
  if (under?.behind?.result !== "rebased") return "";
  const edits = !!parent?.behind && (who.redacted || who.name === p.author);
  // Where depth forbids an amendment there is none to wait for.
  if (!edits && thirdDegreeWarning(p.depth)) return "";
  // Nobody can update a proposal that is no longer open (the Worker answers `parent-closed`), so no update is promised.
  if (under.state !== "open" || !openAbove(set, under)) {
    const gone = under.state !== "open" ? "is" : "what it amends is";
    return `#${under.id} is on an earlier text and ${gone} no longer open, so this cannot be ${edits ? "edited" : "amended"}.`;
  }
  return `#${under.id} is on an earlier text. Its author, the chair or an admin must update it before it can be ${edits ? "edited" : "amended"}.`;
}

/** Every unsent-wording key starts here; sign-out clears them by this prefix (SPEC §20). */
const DRAFT_PREFIX = "librecanon/draft/";
/** Where one passage's unsent wording is kept: per signed-in person (`owner`: the next sign-in on this browser never restores it), set, document, thing edited, mode, line range and the text it was written on (SPEC §20). */
export const draftKey = (k: {
  owner: string;
  set: string;
  doc: string;
  target: string;
  mode: "new" | "amend" | "edit" | "agree" | "suggest" | "idea";
  start: number;
  end: number;
  baseSha: string;
}): string => `${DRAFT_PREFIX}${k.owner}/${k.set}/${k.doc}/${k.target}/${k.mode}/${k.start}-${k.end}/${k.baseSha}`;
/** The line ranges of the drafts kept beside the one under `key`: same person, document, target, mode and text. */
export function draftRanges(keys: Iterable<string>, key: string): Array<[number, number]> {
  const cut = (k: string) => /^(.*\/)(\d+)-(\d+)(\/[^/]*(?:\/article)?)$/.exec(k);
  const own = cut(key);
  return [...keys].flatMap((k): Array<[number, number]> => {
    const m = k === key ? null : cut(k);
    return m && own && m[1] === own[1] && m[4] === own[4] ? [[Number(m[2]), Number(m[3])]] : [];
  });
}
/** The owned-draft prefix of one person, or null when it cannot be told (signed out, or a key from before owner keying). */
export const ownedDraftPrefix = (owner: string | undefined): string | null =>
  owner !== undefined && /^[a-f0-9]{64}$/.test(owner) ? `${DRAFT_PREFIX}${owner}/` : null;
/** A key from before owner keying, which names no person and is cleared with whoever signs out next. */
const legacyDraft = (k: string): boolean => {
  const rest = k.slice(DRAFT_PREFIX.length);
  const slash = rest.indexOf("/");
  return slash === -1 || !/^[a-f0-9]{64}$/.test(rest.slice(0, slash));
};
/** True when sign-out clears this draft key: the person's own, or an unattributed one from before owner keying. Another person's drafts stay for their return. */
export const signoutClears = (k: string, mine: string | null): boolean =>
  k.startsWith(DRAFT_PREFIX) && (mine === null ? legacyDraft(k) : k.startsWith(mine) || legacyDraft(k));

/** How many drafts of this set hold unsent wording of this person's in this browser: one per document, target, mode and line range, whatever text it was written on (counted by key; the text is never read). */
export function unsentDrafts(keys: Iterable<string>, owner: string | undefined, set: string): number {
  const mine = ownedDraftPrefix(owner);
  if (mine === null) return 0;
  const seen = new Set<string>();
  for (const k of keys) if (k.startsWith(`${mine}${set}/`)) seen.add(k.slice(0, k.lastIndexOf("/")));
  return seen.size;
}

/** Where the first of the person's unsent drafts was typed, in adopted lines (and the proposal it was typed on); null when none is on a passage of the set. */
export function unsentDraftAt(
  set: SetSnapshot,
  keys: string[],
  owner: string | undefined,
): { doc: string; line: number; start: number; end: number; target?: string } | null {
  const mine = owner ? `${ownedDraftPrefix(owner)}${set.id}/` : "";
  const found: NonNullable<ReturnType<typeof unsentDraftAt>>[] = [];
  for (const key of mine ? keys.filter((k) => k.startsWith(mine)) : []) {
    const [doc, target, , span] = key.slice(mine.length).split("/") as [string, string, string, string];
    const [start, end] = span.split("-").map(Number) as [number, number];
    // A draft on a proposal is keyed by that proposal's lines.
    const on = set.proposals.find((p) => p.id === target.replace(/-r\d+$/, ""));
    if (target !== "adopted" && !on) continue;
    const [from, to] = on ? adoptedRange(on.edits[doc] ?? [], [start, end]) : [start, end];
    found.push({ doc, line: from, start: from, end: to, ...(on && { target: on.id }) });
  }
  const order = (doc: string) => set.documents.findIndex((d) => d.id === doc);
  return found.sort((a, b) => order(a.doc) - order(b.doc) || a.line - b.line)[0] ?? null;
}

/** This person's stored drafts of this set that nothing reopens (the text or the proposal's wording changed, or the proposal closed to them), so their words are shown to copy. */
export function staleDrafts(
  set: Pick<SetSnapshot, "id" | "documents" | "proposals">,
  keys: Iterable<string>,
  owner: string | undefined,
): Array<{ key: string; doc: string; target: string | null }> {
  const mine = ownedDraftPrefix(owner);
  if (mine === null) return [];
  const prefix = `${mine}${set.id}/`;
  return [...keys].flatMap((key) => {
    if (!key.startsWith(prefix)) return [];
    const [doc = "", target = "", mode, , sha] = key.slice(prefix.length).split("/");
    // A comment's wording (`~id`) is not a proposal: it is opened from the comment.
    if (target.startsWith("~")) return [];
    const on = target === "adopted" ? null : target.replace(/-r\d+$/, "");
    // A proposal can close to edits at the same revision. Anyone may still preview wording until a convention has passed it.
    const takes = (p: SnapProposal) =>
      // A suggestion is for wording still being drafted.
      (mode !== "suggest" || (!p.locked && p.passedFirst === undefined && !p.minorityReport)) &&
      (mode !== "amend" || (p.passedFirst === undefined && !p.minorityReport)) &&
      (p.passedFirst === undefined ? mode !== "edit" || (!p.locked && !p.minorityReport) : mode !== "edit" && mode !== "agree");
    const current =
      set.documents.find((d) => d.id === doc)?.base.sha === sha &&
      (on === null || set.proposals.some((p) => p.state === "open" && `${p.id}-r${wordedAt(p)}` === target && takes(p)));
    return current ? [] : [{ key, doc, target: on }];
  });
}
