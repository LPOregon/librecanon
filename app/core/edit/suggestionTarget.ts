import { splitlines } from "../merge/merge";
import type { SuggestionRange } from "../passageIdeas";
import { buildFileText } from "./draft";
import { spliceRange } from "./split";

export const MAX_SUGGESTION_CHARS = 20_000;
const lineBreak = /\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/g;

export function applySuggestion(source: string, range: SuggestionRange, replacement: string) {
  const lines = splitlines(source);
  const { start, end, startColumn, endColumn } = range;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > lines.length) return undefined;
  if (startColumn === undefined && endColumn === undefined) {
    return { excerpt: lines.slice(start, end).join("\n"), nextText: buildFileText(source, spliceRange(lines, start, end, replacement)) };
  }
  const valid = (line: string, column: number | undefined): column is number =>
    column !== undefined &&
    Number.isSafeInteger(column) &&
    column >= 0 &&
    column <= line.length &&
    !(column > 0 && /[\uD800-\uDBFF]/.test(line[column - 1] ?? "") && /[\uDC00-\uDFFF]/.test(line[column] ?? ""));
  if (!valid(lines[start]!, startColumn) || !valid(lines[end - 1]!, endColumn)) return undefined;
  const offsets = [0, ...Array.from(source.matchAll(lineBreak), (match) => match.index + match[0].length)];
  const from = offsets[start]! + startColumn;
  const to = offsets[end - 1]! + endColumn;
  if (from >= to) return undefined;
  return { excerpt: source.slice(from, to), nextText: source.slice(0, from) + replacement + source.slice(to) };
}

/** The whole lines a suggestion touches, before and after it, so its words are read in their sentence. Undefined when it no longer fits. */
export function suggestionLines(
  source: string,
  range: SuggestionRange,
  replacement: string,
): { before: string; after: string } | undefined {
  if (!applySuggestion(source, range, replacement)) return undefined;
  const lines = splitlines(source).slice(range.start, range.end);
  const head = range.startColumn === undefined ? "" : lines[0]!.slice(0, range.startColumn);
  const tail = range.endColumn === undefined ? "" : lines.at(-1)!.slice(range.endColumn);
  return { before: lines.join("\n"), after: head + replacement + tail };
}

/**
 * Whether a suggestion's words are now what the text says, so a declined one reads as taken: its author typed them in later.
 * A removal leaves nothing to find. shortcut: looks only at the place first suggested, so words moved by a later edit stay
 * declined; record it as taken on the server if that shows up.
 */
export function suggestionStands(source: string, range: SuggestionRange, excerpt: string, replacement: string): boolean {
  if (!replacement) return false;
  const here = splitlines(source)
    .slice(range.start)
    .join("\n")
    .slice(range.startColumn ?? 0);
  // Part of a line ends where its words do ("50" is not in "500" or "50,000"); whole lines must end at a line break.
  const starts = (words: string) =>
    range.startColumn === undefined
      ? here === words || here.startsWith(`${words}\n`)
      : here.startsWith(words) &&
        !(/[\p{L}\p{N}_]$/u.test(words) && /^(?:[\p{L}\p{N}_]|[.,]\p{N}|[-\u2010\u2011][\p{L}\p{N}])/u.test(here.slice(words.length)));
  return starts(replacement) && (replacement.startsWith(excerpt) || !here.startsWith(excerpt));
}

/**
 * A suggestion among its neighbouring lines, as they read and as they would, to be compared word by word. Once the text has moved on,
 * only the words it was written on and the words suggested.
 */
export function inContext(source: string, range: SuggestionRange, excerpt: string, replacement: string, current: boolean) {
  if (!current) return { old: excerpt, new: replacement };
  const lines = splitlines(source);
  const { start, end, startColumn, endColumn } = range;
  if (startColumn === undefined) {
    const around = (words: string) => [lines[start - 1], words || undefined, lines[end]].filter((line) => line !== undefined).join("\n");
    return { old: around(excerpt), new: around(replacement) };
  }
  const before = [lines[start - 1], lines[start]!.slice(0, startColumn)].join(" ").trimStart();
  const after = [lines[end - 1]!.slice(endColumn), lines[end]]
    .filter((line) => line !== undefined)
    .join(" ")
    .trimEnd();
  return { old: before + excerpt + after, new: before + replacement + after };
}
