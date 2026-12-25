// What a selection or a proposal's change means as source-line ranges (SPEC §9 Highlight to edit). Pure; no Svelte, no DOM.
import { paragraphAt } from "../outline";
import type { Edit } from "../merge/difflib";
import { splitlines } from "../merge/merge";
import type { SetSnapshot, SnapProposal } from "../snapshot";
import { effectiveText } from "./draft";

type Highlight = { text: string; block?: { text: string; start: number } };

/** Where the highlighted words sit in `wording`, when that is one place only. */
export function highlightIn(wording: string, highlight: Highlight | undefined): [number, number] | null {
  if (typeof highlight?.text !== "string" || !highlight.text.trim()) return null;
  const { text, block } = highlight;
  // The rendered paragraph gives the selected occurrence even when its wording repeats within the field.
  if (
    typeof block?.text === "string" &&
    Number.isSafeInteger(block.start) &&
    block.start >= 0 &&
    block.text.startsWith(text, block.start)
  ) {
    const at = wording.indexOf(block.text);
    if (at >= 0 && wording.indexOf(block.text, at + 1) < 0) return [at + block.start, at + block.start + text.length];
  }
  const found = wording.indexOf(text);
  return found >= 0 && wording.indexOf(text, found + 1) < 0 ? [found, found + text.length] : null;
}

/** A passage the editor opens on: 0-based source lines `[start, end)`. A section or article is inserted at `start`. */
export type Seed = {
  docId: string;
  start: number;
  end: number;
  baseSha?: string;
  section?: boolean | "article";
  highlight?: Highlight;
  /** The whole section, heading included, struck: the wording starts empty. */ strike?: true;
};

/** What the rendered document says a selection touched: whole paragraphs of the comparison text, and changed hunks with their owners. */
export type Hit = {
  paras: Array<[number, number]>;
  hunks: Array<{ start: number; end: number; owners: string[]; parentRelative?: boolean }>;
};

/** What the popover reports about a selection: the passage it quotes, the document it is in, and what it touched. */
export type SelectionHit = Hit & { quote: string; docId?: string; highlight?: Highlight };

/**
 * True when an edit changes lines the selection `[s, t)` covers; an insertion counts only strictly inside it, so a proposal that adds a
 * sentence next to the selected paragraph is not offered as one to comment on.
 */
export const overlaps = (e: Edit, s: number, t: number): boolean => (e[0] === e[1] ? s < e[0] && e[0] < t : e[0] < t && e[1] > s);

/** True when `e` is part of the changed hunk `h` that was drawn; unlike `overlaps` an insertion at the hunk's edge is its own. */
export const touchesHunk = (e: Edit, h: { start: number; end: number }): boolean =>
  e[0] === e[1] ? h.start <= e[0] && e[0] <= h.end : e[0] < h.end && e[1] > h.start;

/** The comparison-text range a selection covers: its first paragraph's start to its last paragraph's end, blank lines between included. */
export function selectedParagraphRange(hit: Hit): [number, number] | null {
  if (hit.paras.length === 0) return null;
  return [Math.min(...hit.paras.map((p) => p[0])), Math.max(...hit.paras.map((p) => p[1]))];
}

/** Map a passage in the edited text back to a contiguous, unchanged passage in the adopted text. */
export function unchangedSourceRange([start, end]: [number, number], edits: readonly Edit[]): [number, number] | null {
  let shift = 0;
  for (const [from, to, replacement] of edits) {
    const editedStart = from + shift;
    if (editedStart >= end) break;
    if (editedStart + replacement.length > start) return null;
    shift += replacement.length - (to - from);
  }
  return [start - shift, end - shift];
}

/** Open proposals that change lines `[s, t)` of `docId`, in the order given. */
export const proposalsTouching = (set: SetSnapshot, docId: string, s: number, t: number): SnapProposal[] =>
  set.proposals.filter((p) => p.state === "open" && (p.edits[docId] ?? []).some((e) => overlaps(e, s, t)));

/** Merge ranges that overlap or touch. */
export function mergeRanges(ranges: ReadonlyArray<readonly [number, number]>): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const [a, b] of [...ranges].sort((x, y) => x[0] - y[0] || x[1] - y[1])) {
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/**
 * Where a proposal's edits sit in its own text of the document: each kept edit's lines after the earlier edits moved things. A pure
 * deletion has no lines left, so it opens on the paragraph around the cut; an edit that keeps no paragraph stays an insertion point.
 */
export function changedSeeds(
  set: SetSnapshot,
  p: SnapProposal,
  docId: string,
  keep: (e: Edit) => boolean = () => true,
  edits: readonly Edit[] = p.edits[docId] ?? [],
): Seed[] {
  const lines = splitlines(effectiveText(set, p, docId));
  const sha = set.documents.find((d) => d.id === docId)?.base.sha;
  let shift = 0;
  const ranges: Array<[number, number]> = [];
  for (const e of [...edits].sort((x, y) => x[0] - y[0])) {
    const start = e[0] + shift;
    const end = start + e[2].length;
    shift += e[2].length - (e[1] - e[0]);
    if (!keep(e)) continue;
    const around = end > start ? null : (paragraphAt(lines, start) ?? (start > 0 ? paragraphAt(lines, start - 1) : null));
    ranges.push(around ?? [start, end]);
  }
  // Sentences of one paragraph read as one wording in the editor: two passages there would each be filled with the whole paragraph.
  const merged = mergeRanges(ranges).reduce<Array<[number, number]>>((out, r) => {
    const last = out.at(-1);
    const para = last && paragraphAt(lines, last[1] - 1);
    if (last && para && r[0] < para[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([...r]);
    return out;
  }, []);
  return merged.map(([start, end]) => ({ docId, start, end, ...(sha && { baseSha: sha }) }));
}
