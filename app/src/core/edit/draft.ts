// What the editor sends to `POST /api/propose` and `POST /api/proposal/<n>/edit` (SPEC §7, §10): each document's full text and the
// hash of the text it was written on. Pure, no Svelte. Everything here is derived from the snapshot the person was looking at, never
// from a fresh read at save time, so a change that landed meanwhile is a 409 and not a silent overwrite.
import { sha256Hex } from "../hash";
import type { Edit } from "../merge/difflib";
import { splitlines } from "../merge/merge";
import type { SetSnapshot, SnapProposal } from "../snapshot";

export type DraftChange = { doc: string; baseSha: string; text: string };

/** The editor warns before a third level of amendments; the Worker's own limit is looser (`MAX_CHAIN`, `too-deep`). */
export const MAX_AMENDMENT_DEPTH = 2;

/** True when amending a proposal at `parentDepth` would exceed the allowed depth. */
export const thirdDegreeWarning = (parentDepth: number, maxDepth: number = MAX_AMENDMENT_DEPTH): boolean => parentDepth + 1 > maxDepth;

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
export const newBaseText = (set: SetSnapshot, parent: SnapProposal | undefined, doc: string): string => (parent ? effectiveText(set, parent, doc) : (adoptedOf(set, doc)?.text ?? ""));

/**
 * The `changes` of an edit: every document the proposal itself changes, each with the hash of the text it was written on. `edited`
 * replaces one document's text; the others are re-sent as they are, because an edit replaces the whole revision. A document an
 * amendment only inherits from its parent (its edits carry the parent's changes, SPEC §6) is not re-sent: it would make the
 * amendment change a document it never touched, and behind whenever the parent later changed it.
 */
export async function editChanges(set: SetSnapshot, p: SnapProposal, edited: { doc: string; text: string }): Promise<DraftChange[]> {
  const docs = [...new Set([...Object.keys(p.edits), edited.doc])].filter((d) => d === edited.doc || (p.edits[d] ?? []).length > 0 && effectiveText(set, p, d) !== baseTextFor(set, p, d));
  return Promise.all(docs.map(async (doc) => ({ doc, baseSha: await sha256Hex(baseTextFor(set, p, doc)), text: doc === edited.doc ? edited.text : effectiveText(set, p, doc) })));
}

/** The `changes` of a new proposal or amendment: the one edited document, with the hash of the text it was written on. */
export async function newChanges(set: SetSnapshot, parent: SnapProposal | undefined, edited: { doc: string; text: string }): Promise<DraftChange[]> {
  return [{ doc: edited.doc, baseSha: await sha256Hex(newBaseText(set, parent, edited.doc)), text: edited.text }];
}

/** Throw when the edit changed nothing. */
export function rejectNoOp(before: string[], after: string[]): void {
  if (before.length === after.length && before.every((l, i) => l === after[i])) throw new Error("No-op: the text is unchanged.");
}

/** Rebuild the document text from edited lines, keeping the source's trailing newline. */
export const buildFileText = (sourceText: string, lines: string[]): string => lines.join("\n") + (sourceText.endsWith("\n") ? "\n" : "");

/**
 * The proposal that stops a change being written now: an amendment's parent that is itself behind. Its snapshot text is the rebased
 * one, but the Worker hashes what is stored, so a change written on it is always refused (`stale-base`); the parent's author or the
 * chair brings it current first (SPEC §5). `under` is the parent being amended, or, when editing, the edited proposal's own parent.
 */
export function blockingParent(set: SetSnapshot, under: SnapProposal | undefined): SnapProposal | undefined {
  return under?.behind ? under : undefined;
}
export const ownParent = (set: SetSnapshot, p: SnapProposal): SnapProposal | undefined => (p.parentId === undefined ? undefined : set.proposals.find((q) => q.id === p.parentId));

/** A short stable tag of a quoted passage, so a saved draft belongs to the passage it was written for. */
export function quoteTag(quote: string): string {
  let h = 5381;
  for (let i = 0; i < quote.length; i++) h = ((h * 33) ^ quote.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
