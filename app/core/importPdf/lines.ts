// The positioned text of a PDF, put into lines, with what is printed on every page taken out (SPEC.md §15 "Set up from a PDF").
// The PDF's own order is kept: position only decides where a line ends. Nothing is dropped without being listed in `removed`.
import { markOf } from "./marks";

export type RawItem = { str: string; x: number; y: number; w: number; h: number; font: string };
/** `items`: in the PDF's own order. `unsure`: they are not what the page draws, so they are to be compared with it. */
export type RawPage = { width: number; height: number; items: RawItem[]; unsure?: boolean };
/** A stretch of all the file's characters that are not `\s`, in the PDF's order: [from, to). */
export type Span = [from: number, to: number];
export type Line = { page: number; text: string; x: number; x1: number; y: number; h: number; font: string; span: Span };
/** `pattern`: what the lines taken out together have in common, and what `readPages` takes to leave them in. */
type Removed = { page: number; text: string; why: "header or footer" | "line number"; pattern: string; span: Span };
/** `disordered`, `unsure`: page numbers, from 1. */
export type Read = { lines: Line[]; removed: Removed[]; disordered: number[]; unsure: number[] };

/** The characters a span counts: everything but white space, in UTF-16 units, so an offset can index the joined string. */
export const solid = (text: string): string => text.replace(/\s+/g, "");

/** The items by what `key` gives for each, in their order. */
export function grouped<T, K>(items: T[], key: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const held = groups.get(key(item));
    if (held) held.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

const NUMBER = /^\d+$/;
/** How far up or down an item may sit and still be on the line, in text heights: a raised "st" is, the next line is not. */
const SAME_LINE = 0.6;
/** An item may start this far left of the line's end (kerning); further left is another line, or another column. */
const OVERLAP = 3;
/** A gap this wide, in text heights, is a space the PDF did not write. */
const SPACE = 0.15;
/** Headers and footers stand in this share of the page's height, at the top and at the bottom. */
const BAND = 0.15;
/** In a file too short to see repetition, only a lone number this close to the edge is a page number. */
const SHORT_FILE_BAND = 0.1;
/** At least this far, in text heights, from a number in the margin to the text. */
const MARGIN_GAP = 0.8;
/** Fewer numbers than this, counting up beside the text, are not line numbering. */
const MIN_NUMBERED = 3;
/** Line numbering counts at least this share of the lines of its page; headers and the like have no number. */
const NUMBERED_SHARE = 0.7;
/** It is on at least this share of the pages: a column of row numbers in one table is not. */
const NUMBERED_PAGES = 0.5;
/** The `pattern` of every number beside a line. No printed line has it: theirs are in lower case. */
export const LINE_NUMBERS = "LINE NUMBERS";
/** The numbers in a header may go against the pages in this share of its steps: roman front matter, a second document that starts again. */
const AGAINST_PAGES = 0.2;

/** One line as it is read, with how many of its characters are in each font. */
type Open = Line & { fonts: Map<string, number> };

const openLine = (page: number, item: RawItem, at: number): Open => ({
  page,
  text: "",
  x: item.x,
  x1: item.x,
  y: item.y,
  h: item.h,
  font: item.font,
  span: [at, at],
  fonts: new Map(),
});

const beside = (line: Line, item: { x: number; y: number; h: number }): boolean =>
  Math.abs(item.y - line.y) < SAME_LINE * Math.max(item.h, line.h) && item.x >= line.x1 - OVERLAP;
/** A number with a wide gap after it may be printed in the margin, so it is a line of its own until that is known (`rejoined`). */
const continues = (line: Open, item: RawItem): boolean =>
  beside(line, item) && !(NUMBER.test(line.text.trim()) && item.x - line.x1 > MARGIN_GAP * item.h);

function add(line: Open, item: RawItem): void {
  const size = solid(item.str).length;
  if (item.x - line.x1 > SPACE * item.h) line.text += " ";
  line.text += item.str;
  line.x1 = item.x + item.w;
  line.h = Math.max(line.h, item.h);
  line.span[1] += size;
  line.fonts.set(item.font, (line.fonts.get(item.font) ?? 0) + size);
}

/** Stands between the names of a line's fonts. A font's own name may have spaces. */
export const FONT_BREAK = "\n";
/**
 * `font` names every font of the line, in the order they are first used: one, or bold and then regular where a heading and its body
 * share the line. Detection needs to tell those two apart.
 */
const closed = ({ fonts, ...line }: Open): Line => ({
  ...line,
  text: line.text.replace(/\s+/g, " ").trim(),
  font: [...fonts.keys()].join(FONT_BREAK),
});

/** Every page's items as lines, in the PDF's order. Their spans follow one another with nothing between them. */
function linesOf(pages: RawPage[]): Line[] {
  const lines: Line[] = [];
  let at = 0;
  for (const [i, page] of pages.entries()) {
    let line: Open | null = null;
    for (const item of page.items) {
      const size = solid(item.str).length;
      // White space has no place of its own worth trusting: some PDFs put it at the start of the next line.
      if (!size) {
        if (line && item.str) line.text += " ";
        continue;
      }
      if (!line || !continues(line, item)) {
        if (line) lines.push(closed(line));
        line = openLine(i + 1, item, at);
      }
      add(line, item);
      at += size;
    }
    if (line) lines.push(closed(line));
  }
  return lines;
}

/** Where most of a page's text starts. */
function bodyMargin(lines: Line[]): number {
  const starts = new Map<number, number>();
  for (const l of lines) if (!NUMBER.test(l.text)) starts.set(Math.round(l.x), (starts.get(Math.round(l.x)) ?? 0) + 1);
  return Math.max(
    0,
    ...[...starts]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 1)
      .map(([x]) => x),
  );
}

/**
 * The numbers printed beside the lines of a page: left of its text, counting up by one or by five from top to bottom. They number the
 * page and not a table on it, so that the rows of a table keep theirs.
 */
function lineNumbers(page: Line[]): Line[] {
  const margin = bodyMargin(page);
  const isInMargin = (l: Line) => NUMBER.test(l.text) && l.x1 <= margin;
  const inMargin = page.filter(isInMargin).sort((a, b) => b.y - a.y);
  const found: Line[] = [];
  let counted = 0;
  let run: Line[] = [];
  let step = 0;
  const close = () => {
    if (run.length < MIN_NUMBERED) return;
    found.push(...run);
    counted += run.length * step;
  };
  for (const l of inMargin) {
    const next = run.length ? Number(l.text) - Number(run.at(-1)!.text) : 0;
    if ((next === 1 || next === 5) && (run.length < 2 || next === step)) run.push(l);
    else {
      close();
      run = [l];
    }
    step = next;
  }
  close();
  const rows = new Set(page.filter((l) => !isInMargin(l)).map((l) => Math.round(l.y)));
  return counted >= NUMBERED_SHARE * rows.size ? found : [];
}

/** Every line again, with a number that turned out not to be in the margin back at the start of its line. */
function rejoined(lines: Line[], numbers: Set<Line>): Line[] {
  const out: Line[] = [];
  for (const l of lines) {
    const prev = out.at(-1);
    if (prev && NUMBER.test(prev.text) && !numbers.has(prev) && prev.page === l.page && beside(prev, l)) {
      const fonts = new Set([...prev.font.split(FONT_BREAK), ...l.font.split(FONT_BREAK)]);
      out[out.length - 1] = {
        ...prev,
        text: `${prev.text} ${l.text}`,
        x1: l.x1,
        h: Math.max(prev.h, l.h),
        font: [...fonts].join(FONT_BREAK),
        span: [prev.span[0], l.span[1]],
      };
    } else out.push(l);
  }
  return out;
}

/** A header or footer with what changes from page to page taken out. */
const COUNTER = /\d+|\b[ivxlc]+\b/gi;
const pattern = (text: string): string => text.replace(COUNTER, "#").toLowerCase();
const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };
/** The numbers in the text, roman ones too. */
export const countersIn = (text: string): number[] =>
  (text.match(COUNTER) ?? []).map((counter) => {
    if (NUMBER.test(counter)) return Number(counter);
    const digits = [...counter.toLowerCase()].map((c) => ROMAN[c]!);
    return digits.reduce((sum, d, i) => sum + (d < (digits[i + 1] ?? 0) ? -d : d), 0);
  });

/** Every number in the line is the same on each page or counts with the pages. Those of a fee table or a list do neither. */
function followsPages(same: Line[]): boolean {
  const inOrder = same.toSorted((a, b) => a.page - b.page).map((l) => ({ page: l.page, counters: countersIn(l.text) }));
  const steps = inOrder.slice(1).map((l, i) => ({ l, before: inOrder[i]! }));
  return inOrder[0]!.counters.every((_, k) => {
    const against = steps.filter(({ l, before }) => {
      const step = l.counters[k]! - before.counters[k]!;
      return step !== 0 && step !== l.page - before.page;
    });
    return against.length <= Math.max(1, steps.length * AGAINST_PAGES);
  });
}

const atTop = (l: Line, page: RawPage): boolean => l.y > page.height / 2;
const inBand = (l: Line, page: RawPage, share: number): boolean => l.y > page.height * (1 - share) || l.y < page.height * share;

/** "ARTICLE IV" at the top of its own page, in a file that starts a page for each article, is no header: its number never repeats. */
const areHeadings = (same: Line[]): boolean =>
  same.every((l) => markOf(l.text)?.word) && new Set(same.map((l) => markOf(l.text)!.label)).size === same.length;

/** The lines that stand at the same height with the same words on enough of the pages. */
function repeated(banded: Line[], pages: RawPage[]): Line[] {
  const enough = Math.max(3, pages.length * 0.4);
  return [...grouped(banded, (l) => pattern(l.text)).values()].flatMap((same) => {
    if (areHeadings(same)) return [];
    const atHeight = grouped(same, (l) => Math.round(l.y));
    const near = (y: number) => [-2, -1, 0, 1, 2].flatMap((d) => [...new Set(atHeight.get(y + d)?.map((l) => l.page))]);
    const usual = new Set([...atHeight.keys()].filter((y) => new Set(near(y)).size >= enough));
    const found = same.filter((l) => usual.has(Math.round(l.y)));
    // A page may have its header a little lower than the rest. In another size or font the same words are a title.
    const has = new Set(found.map((l) => l.page));
    const look = (l: Line) => `${l.font} ${Math.round(l.h)} ${atTop(l, pages[l.page - 1]!)}`;
    const looks = new Set(found.map(look));
    const moved = /\p{L}/u.test(pattern(same[0]!.text)) ? same.filter((l) => !has.has(l.page) && looks.has(look(l))) : [];
    const all = [...found, ...moved];
    // A page has its header once. Lines that come twice at one end of a page are the text's own.
    const ends = grouped(all, (l) => `${l.page} ${atTop(l, pages[l.page - 1]!)}`);
    return all.length && ends.size === all.length && followsPages(all) ? all : [];
  });
}

/** Without the lines that have a line of the text between them and the edge of the page. */
function outermost(printed: Set<Line>, lines: Line[], pages: RawPage[]): Line[] {
  const highest = new Map<number, number>();
  const lowest = new Map<number, number>();
  for (const l of lines) {
    if (printed.has(l)) continue;
    highest.set(l.page, Math.max(l.y, highest.get(l.page) ?? -Infinity));
    lowest.set(l.page, Math.min(l.y, lowest.get(l.page) ?? Infinity));
  }
  return [...printed].filter((l) =>
    atTop(l, pages[l.page - 1]!)
      ? (highest.get(l.page) ?? -Infinity) <= l.y + SAME_LINE * l.h
      : (lowest.get(l.page) ?? Infinity) >= l.y - SAME_LINE * l.h,
  );
}

/** Headers and footers, page numbers among them. */
function furniture(lines: Line[], pages: RawPage[]): Line[] {
  if (pages.length < 3) return lines.filter((l) => NUMBER.test(l.text) && inBand(l, pages[l.page - 1]!, SHORT_FILE_BAND));
  const banded = lines.filter((l) => inBand(l, pages[l.page - 1]!, BAND));
  const found = repeated(banded, pages);
  // Appendix pages often carry the number at another height. It is the page's number all the same when it counts on from the others.
  const ahead = (l: Line) => Number(l.text) - l.page;
  const numbers = found.filter((l) => NUMBER.test(l.text));
  const counted = new Set(numbers.map(ahead));
  const has = new Set(numbers.map((l) => l.page));
  const moved = banded.filter((l) => NUMBER.test(l.text) && !has.has(l.page) && counted.has(ahead(l)));
  // A page has one number. Where two lines could be it, neither is taken.
  const only = [...grouped(moved, (l) => l.page).values()].flatMap((lines) => (lines.length === 1 ? lines : []));
  const printed = new Set([...found, ...only]);
  return outermost(printed, lines, pages);
}

/** The pages where the PDF's order jumps back, up or to the left of its own line: a table, columns, or text drawn out of order. */
export function disorderedPages(lines: Line[]): number[] {
  const jumps = lines.filter((l, i) => {
    const before = lines[i - 1];
    if (before?.page !== l.page) return false;
    const up = l.y - before.y;
    return up > SAME_LINE * l.h || (Math.abs(up) <= SAME_LINE * l.h && l.x < before.x1 - OVERLAP);
  });
  return [...new Set(jumps.map((l) => l.page))];
}

/** `keep`: the patterns the admin put back. Their lines are read as the text's own, where the PDF has them. */
export function readPages(pages: RawPage[], keep: readonly string[] = []): Read {
  const split = linesOf(pages);
  const numbered = [...grouped(split, (l) => l.page).values()].map(lineNumbers).filter((found) => found.length);
  const isNumbered = numbered.length >= pages.length * NUMBERED_PAGES && !keep.includes(LINE_NUMBERS);
  const numbers = new Set(isNumbered ? numbered.flat() : []);
  const all = rejoined(split, numbers);
  const text = all.filter((l) => !numbers.has(l));
  const printed = new Set(furniture(text, pages).filter((l) => !keep.includes(pattern(l.text))));
  const removed = all.flatMap((l): Removed[] => {
    const { page, text, span } = l;
    if (numbers.has(l)) return [{ page, text, why: "line number", pattern: LINE_NUMBERS, span }];
    return printed.has(l) ? [{ page, text, why: "header or footer", pattern: pattern(text), span }] : [];
  });
  const lines = text.filter((l) => !printed.has(l));
  return { lines, removed, disordered: disorderedPages(lines), unsure: pages.flatMap((p, i) => (p.unsure ? [i + 1] : [])) };
}

/** More than this share of private-use or replacement characters is a font the PDF did not say how to read. */
const UNREADABLE = 0.01;

/** Why the file cannot be used, or null. */
export function unreadable(pages: RawPage[]): string | null {
  const text = solid(pages.flatMap((p) => p.items.map((i) => i.str)).join(""));
  if (!text) return "This PDF has no text in it: it is probably a scan. Use one exported from Word or Google Docs.";
  const wrong = text.match(/[\uE000-\uF8FF\uFFFD]/g)?.length ?? 0;
  if (wrong > text.length * UNREADABLE)
    return "The letters in this PDF cannot be read, because of how its fonts were saved. Export it again, or use another copy.";
  return null;
}
