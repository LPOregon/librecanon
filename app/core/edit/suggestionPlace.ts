import { editsOf } from "../merge/difflib";
import { splitlines } from "../merge/merge";
import type { SuggestionRange } from "../passageIdeas";

type Bounds = Omit<SuggestionRange, "docId" | "sha">;
type At = [line: number, column: number];
const upTo = (a: At, b: At): boolean => a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]);
/** How many lines from the near end belong to the same paragraph. */
const paragraph = (lines: string[]): number => {
  const blank = lines.findIndex((line) => !line.trim());
  return blank < 0 ? lines.length : blank;
};

/** The passage without the white space at either end: a selection often takes the space or the line end beside the words. */
function withoutSpace(lines: string[], at: Bounds): Bounds {
  let { start, end, startColumn, endColumn } = at;
  while (start < end - 1 && !lines[start]?.slice(startColumn ?? 0).trim()) [start, startColumn] = [start + 1, undefined];
  while (end - 1 > start && !lines[end - 1]?.slice(0, endColumn).trim()) [end, endColumn] = [end - 1, undefined];
  if (startColumn !== undefined) startColumn += /^\s*/.exec(lines[start]?.slice(startColumn, endColumn) ?? "")![0].length;
  if (endColumn !== undefined) endColumn = Math.max(startColumn ?? 0, lines[end - 1]?.slice(0, endColumn).trimEnd().length ?? endColumn);
  return { start, end, ...(startColumn !== undefined && { startColumn }), ...(endColumn !== undefined && { endColumn }) };
}

/**
 * Whether `picked`, a passage of the text as it is `now`, is where a suggestion was made: `made` is its passage in `source`, the text it was
 * written on (SPEC §9, When the source moves). The place follows the text: lines rewritten there count, and lines added to its paragraph at
 * either end. A passage whose lines were moved whole is found where they are now.
 */
export function inPlace(source: string, now: string, made: Bounds, picked: Bounds): boolean {
  const was = splitlines(source);
  const is = splitlines(now);
  const chosen = withoutSpace(is, picked);
  const last = made.end - 1;
  const first: At = [made.start, made.startColumn ?? 0];
  const whole = made.endColumn === undefined || made.endColumn === was[last]?.length;
  const end: At = [last, whole ? Infinity : made.endColumn!];
  const within = (from: At, to: At) =>
    upTo(from, [chosen.start, chosen.startColumn ?? 0]) && upTo([chosen.end - 1, chosen.endColumn ?? Infinity], to);

  let from = first;
  let to = end;
  let shift = 0;
  for (const [i1, i2, lines] of editsOf(was, is)) {
    const at = i1 + shift;
    shift += lines.length - (i2 - i1);
    const added = i1 === i2;
    if (i2 <= made.start)
      from = [made.start + shift - (added && i2 === made.start && first[1] === 0 ? paragraph([...lines].reverse()) : 0), first[1]];
    else if (i1 <= made.start) from = [at, 0];
    if (i2 <= last) to = [last + shift, end[1]];
    else if (i1 <= last) to = [at + lines.length - 1, Infinity];
    else if (added && i1 === made.end && whole) to = [to[0] + paragraph(lines), Infinity];
  }
  if (within(from, to)) return true;

  const words = was.slice(made.start, made.end);
  const standsAt = (line: number) => line >= 0 && words.every((word, i) => is[line + i] === word);
  for (let line = from[0]; line <= to[0]; line++) if (standsAt(line)) return false; // still in its place, so that is the only one
  for (let line = chosen.start - words.length + 1; line <= chosen.start; line++)
    if (standsAt(line) && within([line, first[1]], [line + words.length - 1, end[1]])) return true;
  return false;
}
