import { isShortItem } from "./split";

// Characters a member cannot see or review: the soft hyphen, zero-width and word joiners, the byte-order mark, and bidi marks and controls (SPEC §9, §20).
export const INVISIBLE = /[\u00AD\u061C\u200B-\u200F\u2060\uFEFF\u202A-\u202E\u2066-\u2069]/g;
// Spaces that look like a space but would read as a word change.
export const ODD_SPACE = /[\u00A0\u2007\u202F\t]/g;

/**
 * Pasted rule text as the wording field should hold it (#25): each pasted line break is a paragraph break, except before a short
 * list item, which keeps its own line. Invisible characters are removed; every visible character stays exactly as pasted.
 */
export function pastedWording(text: string): string {
  const clean = text.replace(/\r\n?/g, "\n").replace(INVISIBLE, "").replace(ODD_SPACE, " ");
  // A paste within a line keeps its spaces: they separate it from the words on either side.
  if (!clean.includes("\n")) return clean;
  const lines = clean.split("\n").map((l) => l.trim()).filter(Boolean);
  return lines.map((l, i) => (i === 0 ? l : (isShortItem(l) ? "\n" : "\n\n") + l)).join("");
}
