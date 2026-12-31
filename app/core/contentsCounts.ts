// What Contents says beside an article with proposed changes (SPEC §8). Pure.
import { isDecided } from "./decision";
import { articleCounts, drawnProposals, openCounts } from "./edit/inline";
import { heldNow } from "./proposalView";
import type { SetSnapshot } from "./snapshot";

/**
 * Article heading line → how many proposals are open there. Where none is, but the text still marks a change, what became of those: the
 * words then go only when the mark does.
 */
export function countWords(set: SetSnapshot, docId: string): Map<number, string> {
  const drawn = drawnProposals(set, docId);
  const decided = articleCounts(
    set,
    docId,
    drawn.filter((p) => isDecided(set, p)),
  );
  const held = articleCounts(
    set,
    docId,
    drawn.filter((p) => !isDecided(set, p) && heldNow(set, p)),
  );
  const out = new Map<number, string>();
  for (const [line, n] of held) out.set(line, `${n} held over`);
  for (const [line, n] of decided) out.set(line, [`${n} decided`, out.get(line)].filter(Boolean).join(", "));
  for (const [line, n] of openCounts(set, docId)) out.set(line, `${n} open`);
  return out;
}
