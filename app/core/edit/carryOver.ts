// Words typed in the editor, put on the text as it reads now (SPEC §9 "Update and keep my words"). Pure.
import { editsOf } from "../merge/difflib";
import { rebase } from "../merge/merge";
import { linesOfWording, wordingOf } from "./split";

/** A passage in the text it is written on: the wording `text` for its lines `[start, end)`. */
type Typed = { start: number; end: number; text: string };

/**
 * `typed`, over lines of `old`, as a passage of `now`. The passage grows to hold every change that crosses its edge. What changed beside the
 * typed words is taken in with them; where both changed the same words, the typed ones stay whole and `fits` is false. A place where words
 * are added, no lines of its own, stays one.
 */
export function carryOver(old: string[], now: string[], typed: Typed): Typed & { fits: boolean } {
  const drift = editsOf(old, now);
  const moved = (before: (a: number, b: number) => boolean): number =>
    drift.reduce((n, [a, b, added]) => (before(a, b) ? n + added.length - (b - a) : n), 0);
  if (typed.start === typed.end) {
    // A place between two lines replaces nothing. Where its own surroundings were rewritten it goes after the paragraph of the last line before it that stands.
    const over = drift.find(([a, b]) => a < typed.start && typed.start < b);
    let at = (over ? over[0] : typed.start) + moved((_, b) => b <= (over ? over[0] : typed.start));
    // Never inside a paragraph: its later sentences would come to stand under the new heading.
    if (over) while (now[at - 1]?.trim() && now[at]?.trim() && !/^#/.test(now[at]!)) at++;
    return { start: at, end: at, text: typed.text, fits: !over };
  }
  let [lo, hi] = [typed.start, typed.end];
  for (let grew = true; grew;) {
    const hit = drift.filter(([a, b]) => a < hi && b > lo);
    const [from, to] = [Math.min(lo, ...hit.map(([a]) => a)), Math.max(hi, ...hit.map(([, b]) => b))];
    grew = from < lo || to > hi;
    [lo, hi] = [from, to];
  }
  const start = lo + moved((_, b) => b <= lo);
  const end = hi + moved((a) => a < hi);
  const mine = [...old.slice(lo, typed.start), ...linesOfWording(typed.text), ...old.slice(typed.end, hi)];
  const placed = rebase(old.slice(lo, hi), now.slice(start, end), mine);
  const out = placed.text ?? mine;
  return { start, end, text: wordingOf(out, 0, out.length), fits: placed.text !== null };
}
