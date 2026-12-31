// The places a person can start a change from without selecting text: the headings of a document (SPEC §9 Start a proposal). Pure.
import { HEADING } from "../outline";
import { bodyStart } from "../redline";
import type { DocDef } from "../snapshot";

export type Place = { line: number; level: 2 | 3; text: string };

/** Every `## ` / `### ` heading after the front matter, in order. */
export function placesOf(lines: readonly string[]): Place[] {
  const out: Place[] = [];
  for (let i = bodyStart([...lines]); i < lines.length; i++) {
    const m = HEADING.exec(lines[i]!);
    if (m) out.push({ line: i, level: m[1]!.length === 2 ? 2 : 3, text: m[2]! });
  }
  return out;
}

/** Group headings in document order, including sections before the first article. */
export function articleGroupsOf(places: readonly Place[]): Map<Place | undefined, Place[]> {
  const groups = new Map<Place | undefined, Place[]>();
  let article: Place | undefined;
  for (const place of places) {
    if (place.level === 2) article = place;
    const headings = groups.get(article) ?? [];
    headings.push(place);
    groups.set(article, headings);
  }
  return groups;
}

/** The wording under a heading, up to the next heading of any level, without the blank lines around it; null when it has none. */
export function bodyRange(lines: readonly string[], place: Place): [number, number] | null {
  let end = lines.length;
  for (let i = place.line + 1; i < lines.length; i++)
    if (HEADING.test(lines[i]!)) {
      end = i;
      break;
    }
  let a = place.line + 1;
  let b = end;
  while (a < b && lines[a]!.trim() === "") a++;
  while (b > a && lines[b - 1]!.trim() === "") b--;
  return a < b ? [a, b] : null;
}

/** Where a new section goes to follow `place` whole (its own sections included); the end of the document when `place` is null. */
export function afterLine(lines: readonly string[], place: Place | null): number {
  if (!place) return lines.length;
  for (let i = place.line + 1; i < lines.length; i++) {
    const m = HEADING.exec(lines[i]!);
    if (m && m[1]!.length <= place.level) return i;
  }
  return lines.length;
}

/**
 * The document's own words for its two heading levels, lower case: `top` for a `## ` heading, `sub` for a `### ` one.
 * From `structure.level1` / `level2` (Article / Section, Section / Plank, ...); documents without one read article / section.
 */
export function unitWords(structure?: DocDef["structure"]): { top: string; sub: string } {
  const st = typeof structure === "object" ? structure : undefined;
  return { top: (st?.level1 ?? "article").toLowerCase(), sub: (st?.level2 ?? "section").toLowerCase() };
}

/** `unitWords` for the documents of a set taken together: a word they disagree on reads as the generic article / section. */
export function setUnitWords(docs: readonly Pick<DocDef, "structure">[]): { top: string; sub: string } {
  const all = docs.map((d) => unitWords(d.structure));
  const pick = (k: "top" | "sub", generic: string) => (all.length > 0 && all.every((w) => w[k] === all[0]![k]) ? all[0]![k] : generic);
  return { top: pick("top", "article"), sub: pick("sub", "section") };
}

/** The plural of a document's own heading word: "policy" gives "policies", "class" gives "classes". */
export const pluralWord = (word: string): string =>
  /[^aeiou]y$/i.test(word) ? `${word.slice(0, -1)}ies` : /(?:s|x|z|ch|sh)$/i.test(word) ? `${word}es` : `${word}s`;

export const capitalize = (w: string): string => w.charAt(0).toUpperCase() + w.slice(1);

/** A heading and everything under it: up to the next heading of the same or a higher rank, so its own subheadings go with it. */
export function strikeRange(lines: readonly string[], line: number): [number, number] {
  const rank = /^#+/.exec(lines[line] ?? "")?.[0]?.length ?? 6;
  const next = lines.findIndex((l, i) => i > line && (/^(#{1,6})\s/.exec(l)?.[1]?.length ?? 7) <= rank);
  return [line, next === -1 ? lines.length : next];
}
