// The place a copied link to a heading names (SPEC §8 Addresses): its words, so the link opens the same section after an import has moved
// the lines, or is known not to find it. Read from the address, so it is only ever compared with the record, never shown. Pure.
import type { TextBlock } from "./outline";
import type { DocDef } from "./snapshot";
import { headingPrefix } from "./structuralNumbering";

/** What a place may hold: anything else in the address is no place. */
export const LINK_PLACE = /^[\p{L}\p{M}\p{N}.-]{1,250}$/u;

const slug = (text: string): string =>
  [...text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")].slice(0, 100).join("").replace(/^-|-$/g, "");

/** Heading line → its place: its name without the number, which an added section moves, under the name of the heading above it. */
function places(blocks: readonly TextBlock[], structure: DocDef["structure"]): Map<number, string> {
  const out = new Map<number, string>();
  let above = "";
  for (const b of blocks) {
    if (b.kind !== "heading") continue;
    const line = `${"#".repeat(b.level)} ${b.text}`;
    const name = slug(line.slice(headingPrefix(line, structure).length)) || slug(b.text);
    if (b.level === 2) above = name;
    out.set(b.line, b.level === 3 && above ? `${above}.${name}` : name);
  }
  return out;
}

export const linkPlace = (blocks: readonly TextBlock[], structure: DocDef["structure"], line: number): string | undefined =>
  places(blocks, structure).get(line) || undefined;

/** The heading a link opens: `line` where that still is the place named, else the one other heading it names; null when that is not told. */
export function lineOfLink(
  blocks: readonly TextBlock[],
  structure: DocDef["structure"],
  link: { line?: number | undefined; at: string },
): number | null {
  const named = [...places(blocks, structure)].filter(([, place]) => place === link.at).map(([line]) => line);
  if (link.line !== undefined && named.includes(link.line)) return link.line;
  return named.length === 1 ? named[0]! : null;
}
