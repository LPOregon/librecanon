// Apart from core/passageIdeas.ts, which the route reads: this one needs the texts.
import { articlesTouched, shortCite, subUnitOf } from "./compute";
import { effectiveText } from "./edit/draft";
import { sha256Hex } from "./hash";
import { splitlines } from "./merge/merge";
import type { SetSnapshot, SnapProposal } from "./snapshot";

/**
 * What a folded proposal note says of the reader's waiting suggestion: it may be on another document than the note stands by.
 * Its line is one of the text it was written on (`sha`), so the place is named only while the proposal's wording is still that text.
 */
export async function suggestionWaits(
  set: SetSnapshot,
  p: SnapProposal,
  { docId, sha, start }: { docId: string; sha: string; start: number },
): Promise<string> {
  const def = set.config.documents.find((d) => d.id === docId);
  const text = effectiveText(set, p, docId);
  const [at] =
    (await sha256Hex(text)) === sha ? articlesTouched(splitlines(text), [[start, start + 1, []]], subUnitOf(def?.structure)) : [];
  return `Your suggested wording on ${(at && shortCite(at)) || (def?.title ?? docId)} is waiting.`;
}
