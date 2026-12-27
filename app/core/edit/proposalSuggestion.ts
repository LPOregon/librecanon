import { editsOf } from "../merge/difflib";
import { splitlines } from "../merge/merge";
import { textBlocks } from "../outline";
import type { PassageRecord } from "../passageIdeas";
import type { SetSnapshot, SnapProposal } from "../snapshot";
import { effectiveText, newBaseText, ownParent } from "./draft";
import { wordingOf } from "./split";
import { targetRange } from "./workbench";
import type { Seed } from "./selection";
import { MAX_SUGGESTION_CHARS } from "./suggestionTarget";

type PendingDraft = PassageRecord["pendingDraft"];

export function suggestionText(set: SetSnapshot, proposal: SnapProposal, docId: string, pendingDraft: PendingDraft): string {
  if (!pendingDraft) return effectiveText(set, proposal, docId);
  const saved = pendingDraft.changes.find((change) => change.docId === docId);
  return saved?.text ?? newBaseText(set, ownParent(set, proposal), docId);
}

/** Changed lines in the new text. Deletions shift later lines but leave no lines to select. */
function changedRanges(base: string, lines: string[]) {
  let shift = 0;
  return editsOf(splitlines(base), lines).flatMap(([from, to, replacement]) => {
    const start = from + shift;
    shift += replacement.length - (to - from);
    return replacement.length ? [{ start, end: start + replacement.length }] : [];
  });
}

export function suggestionSpan(set: SetSnapshot, proposal: SnapProposal, pendingDraft: PendingDraft): Seed | undefined {
  const parent = ownParent(set, proposal);
  if (proposal.parentId !== undefined && !parent) return;
  for (const { id: docId } of set.documents) {
    const lines = splitlines(suggestionText(set, proposal, docId, pendingDraft));
    const changes = changedRanges(newBaseText(set, parent, docId), lines);
    if (!changes.length) continue;
    // A changed paragraph before a changed heading: the page button offers the wording, not the heading's markup.
    const found = textBlocks(lines)
      .map((block) => {
        const start = block.kind === "para" ? block.start : block.line;
        return { para: block.kind === "para", start, end: start + (block.kind === "para" ? block.lines.length : 1) };
      })
      .filter(
        ({ start, end }) =>
          changes.some((range) => range.start < end && start < range.end) &&
          lines.slice(start, end).join("\n").length <= MAX_SUGGESTION_CHARS,
      );
    const first = found.find((block) => block.para) ?? found[0];
    if (first) return { docId, start: first.start, end: first.end };
  }
}

/** Find the changed line behind a redline selection. A phrase spanning inline markup falls back to the finder. */
export function changedPhrase(base: string, lines: string[], phrase: string) {
  if (!phrase) return;
  const hits: Array<{ start: number; end: number; startColumn: number; endColumn: number }> = [];
  for (const { start, end } of changedRanges(base, lines)) {
    for (let i = start; i < end; i++) {
      const column = lines[i]!.indexOf(phrase);
      if (column >= 0 && lines[i]!.indexOf(phrase, column + 1) < 0)
        hits.push({ start: i, end: i + 1, startColumn: column, endColumn: column + phrase.length });
    }
  }
  return hits.length === 1 ? hits[0] : undefined;
}

/**
 * The passages of the adopted text that `wording` takes words from, each with the lines of `wording` standing there now. A suggestion
 * replaces lines, so a passage struck whole borrows the block before it (after it, at the top).
 */
export function struckPassages(adopted: string, wording: string): Array<{ start: number; end: number; text: string }> {
  const base = splitlines(adopted);
  const lines = splitlines(wording);
  const edits = editsOf(base, lines);
  const blocks = textBlocks(base).map((b): [number, number] =>
    b.kind === "para" ? [b.start, b.start + b.lines.length] : [b.line, b.line + 1],
  );
  const out = new Map<string, { start: number; end: number; text: string }>();
  for (const [s, t] of edits) {
    let first = blocks.findIndex(([, to]) => to > s);
    let last = blocks.findLastIndex(([from]) => from < t);
    if (s === t || first < 0 || last < first) continue;
    const now = () => targetRange(edits, [blocks[first]![0], blocks[last]![1]]);
    let [start, end] = now();
    while (!lines.slice(start, end).join("").trim() && (first > 0 || last < blocks.length - 1)) {
      if (first > 0) first--;
      else last++;
      [start, end] = now();
    }
    out.set(`${start}:${end}`, { start, end, text: wordingOf(base, blocks[first]![0], blocks[last]![1]) });
  }
  return [...out.values()];
}
