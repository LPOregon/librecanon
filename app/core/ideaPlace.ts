// Where wording suggested on the adopted text reads once that text has moved (SPEC §9): placed on today's by the rebase a proposal's
// Update uses, or shown against the text it was written on. Pure; the Worker places it again with the same rebase when it is filed.
import { rebaseProposal } from "./compute";
import { drawnBlocks, type DrawnBlock } from "./drawn";
import { wordingOf } from "./edit/split";
import { editsOf } from "./merge/difflib";
import { mergeEdits, splitlines, type Edit } from "./merge/merge";
import { blocksOf, paragraphAt, shownUnits, textBlocks, type TextBlock } from "./outline";
import { placedOnText, type IdeaDetail, type IdeaSummary } from "./passageIdeas";
import { bodyStart, groupHunks } from "./redline";

type Change = { docId: string; baseSha: string; text: string };
type Now = { sha: string; text: string };
/** Texts wording was written on that are no longer the adopted ones, by hash. */
export type EarlierTexts = Record<string, string>;
/**
 * `fits`: `text` is on today's text, which `base` is. `changed`: the passage was changed since, so `base` and `text` are as written.
 * `included`: today's text already says it. `unknown`: the text it was written on is not at hand.
 */
export type Placement = { docId: string } & ({ state: "fits" | "changed" | "included"; base: string; text: string } | { state: "unknown" });

export function placeChange({ docId, baseSha, text }: Change, now: Now | undefined, earlier: EarlierTexts = {}): Placement {
  if (now?.sha === baseSha) return { docId, state: "fits", base: now.text, text };
  const base = Object.hasOwn(earlier, baseSha) ? earlier[baseSha] : undefined;
  if (!now || base === undefined) return { docId, state: "unknown" };
  const placed = rebaseProposal(base, now.text, text);
  if (placed.result === "rebased") return { docId, state: "fits", base: now.text, text: placed.text! };
  return { docId, state: placed.result === "empty" ? "included" : "changed", base, text };
}

/** A draft as filing it now would store it: what fits on today's text, what that text already says left out, anything else as written. */
export const placedDraft = (
  draft: IdeaDetail["draft"],
  nowOf: (docId: string) => Now | undefined,
  earlier?: EarlierTexts,
): IdeaDetail["draft"] => ({
  ...draft,
  changes: draft.changes.flatMap((c) => {
    const placed = placeChange(c, nowOf(c.docId), earlier);
    if (placed.state === "included") return [];
    return [placed.state === "fits" ? { docId: c.docId, baseSha: nowOf(c.docId)!.sha, text: placed.text } : c];
  }),
});

/** A text's lines after its front matter: the `title:`, `source:` and `adopted:` lines are never drawn. */
export const body = (text: string): string[] => {
  const lines = splitlines(text);
  return lines.slice(bodyStart(lines));
};

export type Sketch = { base: string[]; parts: { edits: ReadonlyMap<string, Edit[]>; blocks: DrawnBlock[]; lo: number; hi: number }[] };
/** The passages `text` changes in `baseText`, each drawn whole, under the owner `id`. Lines are counted after the front matter. */
export function sketchOf(id: string, baseText: string, text: string): Sketch {
  const base = body(baseText);
  const own = editsOf(base, body(text));
  const edits = new Map([[id, own]]);
  const segments = mergeEdits(base, [[id, own]]).segments;
  const parts = shownUnits(textBlocks(base), groupHunks(segments)).map(({ lo, hi }) => ({
    edits,
    lo,
    hi,
    blocks: drawnBlocks(base, [lo, hi], segments, edits),
  }));
  return { base, parts };
}

/** Where lines [lo, hi) read in the text `edits` produce: a change on them is taken whole, one beside them is not. */
export function linesAfter(edits: readonly Edit[], [lo, hi]: readonly [number, number]): [number, number] {
  let [start, end, before, grown] = [lo, hi, 0, 0];
  for (const [a, b, lines] of edits) {
    const more = lines.length - (b - a);
    if (b <= lo) before += more;
    else if (a < hi) {
      start = Math.min(start, a);
      end = Math.max(end, b);
      grown += more;
    }
  }
  return [start + before, end + before + grown];
}

/** The same, widened to whole paragraphs of `after`; null when nothing of them is left. */
export function passageAfter(edits: readonly Edit[], after: string[], range: readonly [number, number]): [number, number] | null {
  const [start, end] = linesAfter(edits, range);
  if (!after.slice(start, end).some((l) => l.trim())) return null;
  return [paragraphAt(after, start)?.[0] ?? start, paragraphAt(after, end - 1)?.[1] ?? end];
}

/** Today's text where wording that no longer fits was written: each passage as it reads now; an empty one has left the text. */
export function todaysPassages(placed: Placement, now: string): { base: string[]; passages: DrawnBlock[][] } {
  const base = body(now);
  if (placed.state === "unknown") return { base, passages: [] };
  const from = sketchOf("~", placed.base, placed.text);
  const edits = editsOf(from.base, base);
  return {
    base,
    passages: from.parts.map(({ lo, hi }) => {
      const at = passageAfter(edits, base, [lo, hi]);
      return at ? drawnBlocks(base, at, mergeEdits(base, []).segments, new Map()) : [];
    }),
  };
}

/**
 * Today's paragraph (its lines in the whole text) and the words suggested for it, to be suggested again; null when that paragraph has left
 * the text or the suggestion was not on a paragraph.
 */
export function suggestedAgain(placed: Placement, now: string): { start: number; end: number; words: string } | null {
  if (placed.state !== "changed") return null;
  const [base, written] = [body(placed.base), body(placed.text)];
  const all = splitlines(now);
  const offset = bodyStart(all);
  const today = all.slice(offset);
  const [moved, own] = [editsOf(base, today), editsOf(base, written)];
  const isPara = (b: TextBlock) => b.kind === "para";
  for (const { lo, hi } of sketchOf("~", placed.base, placed.text).parts) {
    const at = passageAfter(moved, today, [lo, hi]);
    const words = passageAfter(own, written, [lo, hi]);
    if (!at || !words) continue;
    const [para, said] = [blocksOf(today, ...at).find(isPara), blocksOf(written, ...words).find(isPara)];
    if (para?.kind !== "para" || said?.kind !== "para") continue;
    return {
      start: para.start + offset,
      end: para.start + para.lines.length + offset,
      words: wordingOf(written, said.start, said.start + said.lines.length),
    };
  }
  return null;
}

/**
 * An idea of the list where it stands in today's text: its passage's lines now, and its wording for this document placed. One whose wording
 * was on a passage since changed stands at that passage; one whose passage has left the text keeps its old anchor.
 */
export function placeIdea(idea: IdeaSummary, docId: string, now: Now, earlier?: EarlierTexts): { idea: IdeaSummary; placed?: Placement } {
  const at = placedOnText(idea, docId, now.sha, now.text);
  const change = idea.changes?.find((c) => c.docId === docId);
  if (!change) return { idea: at };
  const placed = placeChange(change, now, earlier);
  const shown: IdeaSummary =
    placed.state === "fits"
      ? { ...at, changes: idea.changes!.map((c) => (c === change ? { docId, baseSha: now.sha, text: placed.text } : c)) }
      : at;
  if (shown.anchor.sha === now.sha || shown.anchor.docId !== docId || placed.state === "unknown") return { idea: shown, placed };
  const from = sketchOf("~", placed.base, placed.text);
  const today = body(now.text);
  const offset = bodyStart(splitlines(now.text));
  const edits = editsOf(from.base, today);
  for (const { lo, hi } of from.parts) {
    const lines = passageAfter(edits, today, [lo, hi]);
    if (!lines) continue;
    const { earlierExcerpt: _, ...rest } = shown;
    return { idea: { ...rest, anchor: { docId, sha: now.sha, start: lines[0] + offset, end: lines[1] + offset } }, placed };
  }
  return { idea: shown, placed };
}
