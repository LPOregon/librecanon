// The lines of a PDF with what detection asks of each: is it in a heading's font, does it start a paragraph, does it end one.
import { countersIn, FONT_BREAK, grouped, type Line } from "./lines";
import { type Mark, markOf } from "./marks";

/** `opens`: its first words are in a heading's font or size. `whole`: all of it is. `fresh`: it does not go on with the line before. */
export type Row = Line & { mark: Mark | null; opens: boolean; whole: boolean; fresh: boolean };
/** What is usual on a page: the distance between two lines of a paragraph, and how far right the text goes. */
export type Measure = { leading: (page: number) => number; right: (page: number) => number };

const SENTENCE_END = /[.:;?!][)\]”"’']*$/;
const ITEM_END = /[;,] (?:and|or)$/;
/** The line ends a sentence, or an item of a list. */
export const ends = (text: string): boolean => SENTENCE_END.test(text) || ITEM_END.test(text);
/** "(a)", "a)", "1.", "6.4.1", "a.", "A.", "iv.", "•", and the bullets of Word's Symbol font, which have no letter of their own */
export const ITEM =
  /^(?:\([a-zA-Z0-9]{1,4}\)|[a-zA-Z0-9]{1,3}\)|\d{1,3}\.|\d{1,2}(?:\.\d{1,2})+\.?|[a-zA-Z]\.|[ivxlc]+\.|[IVXLC]+\.|[•●○▪◦‣✓–*\uE000-\uF8FF-])\s/;
const MARKER = /^(?:(\(?)(?:(\d+)[a-z]?|([a-zA-Z]+))([.)]+)|([•●○▪◦‣✓–*\uE000-\uF8FF-]))\s/;

/** `next` starts with the item marker that comes after the one `item` starts with: "(2)" after "(1)", "b." after "a.", a second bullet. */
export function nextItem(item: string, next: string): boolean {
  const [a, b] = [MARKER.exec(item), MARKER.exec(next)];
  if (!a || !b || a[1] !== b[1] || a[4] !== b[4] || a[5] !== b[5]) return false;
  if (a[5]) return true;
  // "(6a)" and "(6b)" after "(5)".
  if (a[2] && b[2]) return [0, 1].includes(Number(b[2]) - Number(a[2]));
  if (!a[3] || !b[3]) return false;
  const letters = a[3].length === 1 && b[3].length === 1 && b[3].charCodeAt(0) - a[3].charCodeAt(0) === 1;
  return letters || (countersIn(b[3])[0] ?? 0) - (countersIn(a[3])[0] ?? 0) === 1;
}
export const wordsIn = (text: string): string[] => text.split(" ").filter(Boolean);
export const inCapitals = (text: string): boolean => /\p{Lu}/u.test(text) && !/\p{Ll}/u.test(text);
/** A name, not the start of a sentence: no closing punctuation, and a last word with a capital or a number. */
export const nameLike = (text: string): boolean => text.length < 60 && !/[.:;,?!]$/.test(text) && /(?:^|\s)[\p{Lu}\d(]\S*$/u.test(text);

export const fontsOf = (l: Line): string[] => l.font.split(FONT_BREAK);
const look = (font: string, h: number): string => `${font} ${Math.round(h)}`;
/** The look of the line's text: what follows the bold "Section 1. Name." it starts with, or what it starts with where a word inside it is bold. */
const textLook = (l: Line): string => look(fontsOf(l).at(markOf(l.text) ? -1 : 0)!, l.h);

/** The most frequent of some whole numbers, the smaller where two are; 0 for none. */
function commonest(numbers: number[]): number {
  const counts = new Map<number, number>();
  for (const n of numbers) counts.set(n, (counts.get(n) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 0;
}

function byPage(lines: Line[], value: (l: Line, prev: Line | undefined) => number | null): Map<number, number[]> {
  const found = lines.flatMap((l, i): Array<[number, number]> => {
    const v = value(l, lines[i - 1]);
    return v === null ? [] : [[l.page, v]];
  });
  return new Map([...grouped(found, ([page]) => page)].map(([page, vs]) => [page, vs.map(([, v]) => v)]));
}

function leadings(lines: Line[]): Measure["leading"] {
  const gaps = byPage(lines, (l, prev) => {
    const gap = Math.round((prev?.y ?? 0) - l.y);
    return prev?.page === l.page && gap > 0 && gap < 4 * l.h ? gap : null;
  });
  const usual = commonest([...gaps.values()].flat());
  const leading = new Map(
    [...gaps].map(([page, here]) => {
      const own = commonest(here);
      // On a page of one-line items the gaps between them are the most frequent; the file's own leading still shows on it.
      const both = own > usual && here.filter((g) => Math.abs(g - usual) <= 1).length > 2;
      return [page, here.length < 8 || both ? usual : own];
    }),
  );
  return (page) => leading.get(page) ?? usual;
}

/** One line too long (a table) does not move the edge. */
function rightEdges(lines: Line[]): Measure["right"] {
  const edges = new Map(
    [...byPage(lines, (l) => l.x1)].map(([page, xs]) => [page, xs.sort((a, b) => a - b)[Math.floor((xs.length - 1) * 0.95)]!]),
  );
  return (page) => edges.get(page) ?? 0;
}

export const measure = (lines: Line[]): Measure => ({ leading: leadings(lines), right: rightEdges(lines) });

/** More space above than between the lines of a paragraph. */
export const gapAbove = (prev: Line, next: Line, m: Measure): boolean =>
  prev.page === next.page && prev.y - next.y > 1.35 * m.leading(next.page);

/** The next line's first word would still have fitted: the line was ended on purpose. */
export function short(prev: Line, next: Line, m: Measure): boolean {
  const letter = (prev.x1 - prev.x) / Math.max(1, prev.text.length);
  return prev.x1 + letter * (1 + wordsIn(next.text)[0]!.length) < m.right(prev.page) - 2;
}

/**
 * The fonts and sizes the text is set in: the most used, and any other that whole paragraphs are in (an appendix from another file).
 * A paragraph is three lines that run on: headings one below another do not.
 */
function bodyLooks(lines: Line[], m: Measure): Set<string> {
  const size = new Map<string, number>();
  const paragraphs = new Map<string, number>();
  let run = 0;
  for (const [i, l] of lines.entries()) {
    const key = textLook(l);
    size.set(key, (size.get(key) ?? 0) + l.text.length);
    const prev = lines[i - 1];
    const runsOn = prev && prev.page === l.page && textLook(prev) === key && !gapAbove(prev, l, m) && !short(prev, l, m);
    run = runsOn ? run + 1 : 1;
    if (run === 3) paragraphs.set(key, (paragraphs.get(key) ?? 0) + 1);
  }
  const most = [...size].sort((a, b) => b[1] - a[1]).slice(0, 1);
  return new Set([...most, ...[...paragraphs].filter(([, n]) => n >= 3)].map(([key]) => key));
}

export function rowsOf(lines: Line[], m: Measure): Row[] {
  const body = bodyLooks(lines, m);
  return lines.map((l, i) => {
    const styled = fontsOf(l).map((font) => !body.has(look(font, l.h)));
    const prev = lines[i - 1];
    const fresh = !prev || ends(prev.text) || gapAbove(prev, l, m) || (nameLike(prev.text) && short(prev, l, m));
    return { ...l, mark: markOf(l.text), opens: styled[0]!, whole: styled.every(Boolean), fresh };
  });
}
