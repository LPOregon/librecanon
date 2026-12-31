import { isShortItem, MD_BLOCK } from "./split";

// Characters a member cannot see or review: the soft hyphen, zero-width and word joiners, the invisible math operators, the deprecated format controls,
// the interlinear annotation marks, the Hangul and Khmer fillers, the byte-order mark, tag characters (so the England, Scotland and Wales flag emoji lose their tags), and bidi marks and controls (SPEC §9, §20).
export const INVISIBLE =
  /[\u00AD\u034F\u061C\u180E\u200B-\u200F\u2060-\u2064\u206A-\u206F\uFEFF\uFFF9-\uFFFB\u202A-\u202E\u2066-\u2069\u115F\u1160\u17B4\u17B5\u3164\uFFA0\u{E0000}-\u{E007F}]/gu;
// Spaces that look like a space but would read as a word change.
export const ODD_SPACE = /[\u00A0\u2007\u202F\t]/g;

/**
 * Pasted rule text as the wording field should hold it: each pasted line break is a paragraph break, except before a short
 * list item or a bulleted (Markdown block) line, which keeps its own line. Invisible characters are removed; every visible character stays exactly as pasted.
 * A space at either end of the paste stays, one of them: it parts the words from those they are pasted beside. A line break at either end adds nothing.
 */
export function pastedWording(text: string): string {
  const clean = text.replace(/\r\n?/g, "\n").replace(INVISIBLE, "").replace(ODD_SPACE, " ");
  // A paste within a line keeps its spaces: they separate it from the words on either side.
  if (!clean.includes("\n")) return clean;
  const lines = clean
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const body = lines.map((l, i) => (i === 0 ? l : (isShortItem(l) || MD_BLOCK.test(l) ? "\n" : "\n\n") + l)).join("");
  return body && `${/^ +\S/.test(clean) ? " " : ""}${body}${/\S +$/.test(clean) ? " " : ""}`;
}
