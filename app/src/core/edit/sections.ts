// The places a person can start a change from without selecting text: the headings of a document (SPEC §9 Start a proposal). Pure.
import { HEADING } from "../outline";
import { bodyStart } from "../redline";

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
  for (let i = place.line + 1; i < lines.length; i++) if (HEADING.test(lines[i]!)) { end = i; break; }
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
