import { editionCompositeLines } from "./editionOutput";
import { plainBlanks } from "./redline";
import type { SnapProposal } from "./snapshot";

/** The blank definitions that `ids`, the selected proposals, declare for one document. */
// Merged lines do not say whose blank they carry, so a name two proposals share reads as the first selected one's label.
export const blankDefs = (proposals: SnapProposal[], ids: string[], doc: string): NonNullable<SnapProposal["blanks"]> =>
  Object.assign({}, ...[...ids].reverse().map((id) => proposals.find((p) => p.id === id && p.edits[doc])?.blanks));

/** Combined wording as plain text: headings as lines of their own with space around them, no front matter or "#" marks, and a blank still open named in words. */
export function plainText(title: string, merged: string[], defs: NonNullable<SnapProposal["blanks"]>): string {
  const lines = editionCompositeLines(merged.join("\n"))
    .map((line) => (line.level ? `\n${line.text}\n` : line.text))
    .join("\n");
  const body = plainBlanks(lines, () => undefined, defs)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return `${title}\n\n${body}`;
}
