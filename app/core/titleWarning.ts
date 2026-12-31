// What a title still says of wording that is gone (SPEC §9): worked out from two texts and the title, nothing stored. Pure.
import { editsOf } from "./merge/difflib";
import { splitlines } from "./merge/merge";
import { paragraphAt } from "./outline";

const WORD = /[\p{L}\p{N}]+(?:['’.,-][\p{L}\p{N}]+)*/gu;
/** Words that carry no meaning of their own: a title that keeps one says nothing about the wording. */
const SMALL = new Set(
  "a an and are as at be been but by for from had has have in into is it its nor of on or that the their them then they this to was were with".split(
    " ",
  ),
);
const wordsOf = (text: string): string[] => text.match(WORD) ?? [];

/** The lines `[start, end)` with the rest of the paragraphs they stand in. */
const around = (lines: string[], start: number, end: number): string => {
  const first = paragraphAt(lines, start) ?? paragraphAt(lines, start - 1);
  const last = paragraphAt(lines, end - 1) ?? first;
  return lines.slice(Math.min(start, first?.[0] ?? start), Math.max(end, last?.[1] ?? end)).join(" ");
};

/**
 * The words of `title` that a change of wording struck and that the passage it changed no longer has, in the title's order and spelling.
 * `docs` are the same documents before and after: two revisions of a proposal, or its wording and what is being typed over it.
 */
function staleWords(title: string, docs: ReadonlyArray<{ before: string; after: string }>): string[] {
  const struck = new Set<string>();
  const stands = new Set<string>();
  for (const { before, after } of docs) {
    const [was, now] = [splitlines(before), splitlines(after)];
    let shift = 0;
    for (const [start, end, added] of editsOf(was, now)) {
      for (const w of wordsOf(was.slice(start, end).join(" "))) struck.add(w.toLowerCase());
      for (const w of wordsOf(around(now, start + shift, start + shift + added.length))) stands.add(w.toLowerCase());
      shift += added.length - (end - start);
    }
  }
  const seen = new Set<string>();
  return wordsOf(title).filter((w) => {
    const key = w.toLowerCase();
    if (seen.has(key) || SMALL.has(key) || !struck.has(key) || stands.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** “The title still says “three”.”, or "" where it says nothing the wording has dropped. */
export function titleWarning(title: string, docs: ReadonlyArray<{ before: string; after: string }>): string {
  const words = staleWords(title, docs).map((w) => `“${w}”`);
  if (!words.length) return "";
  return `The title still says ${words.length === 1 ? words[0] : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`}.`;
}
