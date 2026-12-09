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
