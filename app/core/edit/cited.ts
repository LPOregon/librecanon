// Which changes belong to one passage of the editor, as edits of the adopted text: what its "Cited in" line asks about, and where a line
// that cites it is in the text the draft is written on (SPEC §9 In this proposal). Pure.
import { ownEdits } from "../citations";
import type { Edit } from "../merge/merge";
import { targetRange } from "./workbench";

/** A passage's lines in the text it is written on, and the adopted lines struck where it stands (`struckRange`). */
export type Place = { range: readonly [number, number]; struck: readonly [number, number] | null };

/**
 * The edits one passage makes. `edits` are those of the text with this passage's words alone in it, so whatever the target
 * (`targetEdits`) does not do itself was typed here, wherever the diff placed it. Of the target's own changes, still there, the passage
 * has those whose lines it holds, the strikes at `struck`, and one at its very edge that no other place (`others`) has: a section struck
 * right after a changed paragraph opens with it. Known limit: typing beside another change can make the diff cut the two as one, or the
 * ones after it anew, and the passage then has the neighbour's change too.
 */
export function passageEdits(o: {
  base: readonly string[];
  edits: readonly Edit[];
  targetEdits: readonly Edit[];
  place: Place;
  /** The other open passages of the document, and the ones whose change was removed. */
  others: readonly Place[];
}): Edit[] {
  const { base, edits, targetEdits, place, others } = o;
  let shift = 0;
  const elsewhere = [...targetEdits]
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .filter(([i, j, lines]) => {
      const from = i + shift;
      shift += lines.length - (j - i);
      const has = ({ range: [start, end], struck }: Place) =>
        (from < end && start < from + lines.length) || (!!struck && i < struck[1] && struck[0] < j);
      const [start, end] = place.range;
      const atEdge = lines.length === 0 && start <= from && from <= end;
      return !has(place) && !(atEdge && !others.some(has));
    });
  return ownEdits(base, edits, elsewhere);
}

/** The line of the edited text that an adopted line is now: an insertion right before it is not it. */
export function lineNow(edits: readonly Edit[], line: number): number {
  if (edits.some(([i, j]) => i <= line && line < j)) return targetRange(edits, [line, line + 1])[0];
  return edits.reduce((at, [i, j, lines]) => (j <= line ? at + lines.length - (j - i) : at), line);
}
