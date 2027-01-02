// Finds the documents, headings and paragraphs in the lines of a PDF (SPEC.md §15 "Set up from a PDF").
// Every character of every line ends up in exactly one block, in the PDF's order. What is uncertain becomes a note for the person
// who checks, never a silent choice.
import { type Contents, contentsOf } from "./contents";
import { type Doc, docsOf, type Heading, type Level, MAJOR } from "./headings";
import { disorderedPages, grouped, LINE_NUMBERS, type Line, type Read, solid, type Span } from "./lines";
import { isAddendum, numbered } from "./marks";
import { ends, gapAbove, ITEM, type Measure, measure, nextItem, type Row, rowsOf, short } from "./rows";

export type Role = "title" | "level1" | "level2" | "text";
export type Hyphen = { at: number; before: string; after: string; choice: "join" | "keep" | null }; // at: the hyphen's own offset
/**
 * `spans`: in order; several where a footer or a margin number was removed from inside it. A heading that shares a line with its body
 * ends at an offset inside that line. `text` has every character of the spans: a hyphen at a line's end is in it, with no space after
 * it, whatever its choice. `breaks`: the offsets where a source line ended inside the block.
 */
export type Block = {
  /** The offset of its first character, which stays when lines are put back and the file is read again. */
  id: number;
  page: number;
  role: Role;
  text: string;
  spans: Span[];
  breaks: number[];
  out: "contents" | "cover" | null;
  hyphens: Hyphen[];
};
export type Part = {
  blocks: Block[];
  notes: string[];
  words: { level1: string; level2: string } | null;
  numbering: "roman" | "arabic" | "decimal";
};

// ---- Titles and the cover

/** "As amended July 13, 2019" stands under a title and is not part of it. */
const DATED = /^\(?(?:as |last )?(?:adopted|amended|revised|modified|approved|passed|ratified|effective|updated|corrected)\b/i;
const PREAMBLE = /^(?:the )?preamble[.:]?$/i;
const mayTitle = (r: Row): boolean =>
  r.whole &&
  /^[“"]?[\p{Lu}\d]/u.test(r.text) &&
  !/\.$/.test(r.text) &&
  r.text.length < 100 &&
  !DATED.test(r.text) &&
  !PREAMBLE.test(r.text);
const TITLE_LINES = 3;

/** The lines at the top of rows `from` to `to` that make a title. `h`: the size of the level 1 headings. */
function titleAt(rows: Row[], from: number, to: number, h: number): number[] {
  const at: number[] = [];
  for (let i = from; i < to && at.length < TITLE_LINES && mayTitle(rows[i]!); i++) at.push(i);
  // "Purpose Statement" under the title heads the text below it.
  if (at.length > 1 && headsText(rows, at.at(-1)!, to, h)) at.pop();
  return at;
}

/** The line is no larger than a heading, and ordinary text follows. */
function headsText(rows: Row[], at: number, to: number, h: number): boolean {
  const next = rows[at + 1];
  return next !== undefined && at + 1 < to && !next.whole && !DATED.test(next.text) && rows[at]!.h <= h + 0.75;
}

/** Where a later document starts: at the styled lines directly before its first heading, or else at the line that heads that page. */
function startOf(rows: Row[], first: number, after: number): number {
  let start = first;
  const leads = (r: Row) => mayTitle(r) || (r.whole && DATED.test(r.text));
  while (start > after && first - start <= TITLE_LINES && leads(rows[start - 1]!)) start--;
  if (start < first) return start;
  let top = first;
  while (top > 0 && rows[top - 1]!.page === rows[first]!.page) top--;
  return top >= after && mayTitle(rows[top]!) && rows[top]!.h >= rows[first]!.h ? top : first;
}

/** Ordinary text over a full line: a preamble or a note, which a cover does not have. */
function isProse(rows: Row[], at: number): boolean {
  const r = rows[at]!;
  const next = rows[at + 1];
  if (r.whole || r.text.length < 60) return false;
  return /[.!?]$/.test(r.text) || (next !== undefined && !next.whole && next.page === r.page && /\p{Ll}/u.test(next.text));
}

/** The lines before the contents list up to the first ordinary text: what stands after a preamble is not a cover. */
function coverEnd(rows: Row[], list: number): number {
  for (let i = 0; i < list; i++) if (isProse(rows, i)) return i;
  return list;
}

// ---- Blocks

/** A stretch of one line. `opens`: it starts a block; else it goes on with the one before where that fits. */
type Piece = { row: Row; text: string; span: Span; role: Role; out: Block["out"]; opens: boolean };

/** Characters `from` to `to` of a row, or nothing where they are only white space. */
function piece(row: Row, [from, to]: [number, number], is: Omit<Piece, "row" | "text" | "span">): Piece[] {
  const start = row.span[0] + solid(row.text.slice(0, from)).length;
  const text = row.text.slice(from, to).trim();
  return text ? [{ row, text, span: [start, start + solid(text).length], ...is }] : [];
}

/** A paragraph ends between these two lines. */
function parted(prev: Row, next: Row, m: Measure): boolean {
  const ended = ends(prev.text);
  if (prev.page !== next.page) return ended;
  if (gapAbove(prev, next, m)) return true;
  if (ITEM.test(next.text) && (ended || Math.abs(next.x - prev.x) > 2)) return true;
  const stopped = short(prev, next, m);
  return (ended && stopped) || (prev.whole !== next.whole && (ended || stopped));
}

const WORD = /[\p{L}\p{N}]+(?:[-‐][\p{L}\p{N}]+)*/gu;
const BROKEN = /([\p{L}\p{N}]+(?:[-‐][\p{L}\p{N}]+)*)[-‐]$/u;
// "pre- and post-election" is no broken word.
const REST_OF_WORD = /^(?!(?:and|or|to|nor)\s)[\p{L}\p{N}]+(?:[-‐][\p{L}\p{N}]+)*/u;
/** "and/" and "or", "2027–" and "2028", the parts of a web address: a line may end there, and no space does. */
const TIGHT_END = /(?:[^\s/—–]|:\/)[/—–]$/;
const LONGEST_WORD = 100;
const oneHyphen = (word: string): string => word.toLowerCase().replace(/‐/g, "-");

/** Every word of the file that no line end breaks, to settle the ones that are broken. */
const vocabulary = (lines: Line[]): Set<string> => new Set(lines.flatMap((l) => oneHyphen(l.text).match(WORD) ?? []));

function hyphenOf(prev: Piece, next: Piece, known: Set<string>): Hyphen | null {
  const [, before] = BROKEN.exec(prev.text.slice(-LONGEST_WORD)) ?? [];
  const after = REST_OF_WORD.exec(next.text)?.[0];
  if (!before || !after) return null;
  const joined = known.has(oneHyphen(before + after));
  const kept = known.has(oneHyphen(`${before}-${after}`));
  // "2027-2028", "503-555-1234": a number is not broken at its end.
  const numbers = /\d$/.test(before) && /^\d/.test(after);
  const choice = numbers || (kept && !joined) ? "keep" : joined && !kept ? "join" : null;
  return { at: prev.span[1] - 1, before, after, choice };
}

/**
 * The next item of a list whose items end in no punctuation: its marker stands under the last one's, after a line that was ended on
 * purpose, or where the item's other lines hang to the right of its marker.
 */
function listGoesOn(item: Piece[], next: Piece, m: Measure): boolean {
  const first = item[0]!;
  const hangs = item.length > 1 && item[1]!.row.x > first.row.x + 2;
  return Math.abs(next.row.x - first.row.x) <= 2 && (hangs || short(item.at(-1)!.row, next.row, m)) && nextItem(first.text, next.text);
}

function blocksOf(pieces: Piece[], known: Set<string>, m: Measure): Block[] {
  const blocks: Block[] = [];
  let lines: Piece[] = []; // of the last block
  for (const [i, p] of pieces.entries()) {
    const prev = pieces[i - 1];
    const block = blocks.at(-1);
    const { role, out } = p;
    const parts = role === "text" && prev && (parted(prev.row, p.row, m) || listGoesOn(lines, p, m));
    if (!block || !prev || p.opens || role !== prev.role || out !== prev.out || parts) {
      lines = [p];
      blocks.push({ id: p.span[0], page: p.row.page, role, text: p.text, spans: [[...p.span]], breaks: [], out, hyphens: [] });
      continue;
    }
    lines.push(p);
    const hyphen = hyphenOf(prev, p, known);
    if (hyphen) block.hyphens.push(hyphen);
    block.text += (hyphen || TIGHT_END.test(prev.text) ? "" : " ") + p.text;
    block.breaks.push(prev.span[1]);
    const span = block.spans.at(-1)!;
    if (span[1] === p.span[0]) span[1] = p.span[1];
    else block.spans.push([...p.span]);
  }
  return blocks;
}

// ---- The whole

const capitalised = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();

/** The words the headings count with. "Sec." is "Section", and so is a bare "19.", which has none of its own, as texts/lprc has it. */
function wordsOf(doc: Doc): Part["words"] {
  const first = (level: Level) => {
    const mark = doc.headings.find((h) => h.level === level && !isAddendum(h.mark.kind))?.mark;
    return mark?.word && mark.kind !== "section" ? capitalised(mark.word) : "Section";
  };
  return { level1: first("level1"), level2: first("level2") };
}

function numberingOf(doc: Doc): Part["numbering"] {
  if (doc.kind === "number") return "decimal";
  const own = doc.headings.filter((h) => h.level === "level1" && h.mark.kind === doc.kind);
  return own.filter((h) => h.num.style === "roman").length * 2 > own.length ? "roman" : "arabic";
}

/** Where the headings would start if there were no contents list: a list of other words can only stand before that. */
function firstHeading(rows: Row[]): number {
  const at = rows.findIndex(({ mark, text, opens }) => {
    if (!mark || !numbered(mark, 1) || /(?:\.\s?){4,}/.test(text)) return false;
    return MAJOR.includes(mark.kind) || (mark.kind === "number" && opens);
  });
  return at < 0 ? rows.length : at;
}

const listed = (lists: Contents[], line: number): boolean => lists.some((c) => line >= c.from && line < c.to);

/** What each kept row is: the title, the cover, the start of a document. */
function layOut(rows: Row[], docs: Doc[], list: number): { titles: Set<number>; cover: number; starts: number[] } {
  const firsts = docs.map((doc) => doc.headings[0]!.at);
  const first = firsts[0] ?? rows.length;
  const size = rows[first]?.h ?? 0;
  const below = titleAt(rows, list, first, size);
  const above = titleAt(rows, 0, list, size);
  // Between the list and the first heading, unless all that stands there is a mission statement and its heading.
  const own = below.length > 1 || (below.length === 1 && !(above.length && headsText(rows, below[0]!, first, size)));
  const titles = new Set(own ? below : above);
  const starts = firsts.map((at, i) => (i ? startOf(rows, at, docs[i - 1]!.headings.at(-1)!.last + 1) : 0));
  for (const [i, start] of starts.entries()) if (i) for (const at of titleAt(rows, start, firsts[i]!, rows[firsts[i]!]!.h)) titles.add(at);
  return { titles, cover: coverEnd(rows, list), starts };
}

export function detect(read: Read): Part[] {
  const { lines } = read;
  if (!lines.length) return [];
  const m = measure(lines);
  const all = rowsOf(lines, m);
  const lists = contentsOf(lines, firstHeading(all));
  // The list is taken out before the headings are looked for: its entries look like them.
  const kept = lines.flatMap((_, i) => (listed(lists, i) ? [] : [i]));
  const rows = rowsOf(
    kept.map((i) => lines[i]!),
    m,
  );
  const docs = docsOf(rows, m);
  const { titles, cover, starts } = layOut(rows, docs, lists.length ? kept.filter((i) => i < lists[0]!.from).length : 0);
  const headingOf = new Map<number, Heading>();
  for (const h of docs.flatMap((doc) => doc.headings)) for (let i = h.at; i <= h.last; i++) headingOf.set(i, h);
  const opening = new Set(starts);

  const pieceOfRow = (row: Row, i: number): Piece[] => {
    const full: [number, number] = [0, row.text.length];
    if (titles.has(i)) return piece(row, full, { role: "title", out: null, opens: !titles.has(i - 1) });
    if (i < cover) return piece(row, full, { role: "text", out: "cover", opens: true });
    const heading = headingOf.get(i);
    if (!heading) return piece(row, full, { role: "text", out: null, opens: opening.has(i) });
    const end = i === heading.last ? heading.end : row.text.length;
    return [
      ...piece(row, [0, end], { role: heading.level, out: null, opens: i === heading.at }),
      ...piece(row, [end, row.text.length], { role: "text", out: null, opens: true }),
    ];
  };
  // In the PDF's order, the lines of the list in their places.
  const rowAt = new Map(kept.map((line, i) => [line, i]));
  const pieces = all.flatMap((row, line) => {
    const i = rowAt.get(line);
    if (i === undefined) return piece(row, [0, row.text.length], { role: "text", out: "contents", opens: true });
    return pieceOfRow(rows[i]!, i);
  });

  const blocks = blocksOf(pieces, vocabulary(lines), m);
  if (!docs.length) return [{ blocks, notes: [], words: null, numbering: "arabic" }];
  const own: Block[][] = docs.map(() => []);
  let d = 0;
  for (const block of blocks) {
    while (d + 1 < docs.length && block.spans[0]![0] >= rows[starts[d + 1]!]!.span[0]) d++;
    own[d]!.push(block);
  }
  return docs.map((doc, i) => ({
    blocks: own[i]!,
    notes: doc.notes,
    words: wordsOf(doc),
    numbering: numberingOf(doc),
  }));
}

/** A line taken for an entry of the contents list, or for a cover line, that is a sentence: it may belong to the text. */
export const isSentence = (text: string): boolean =>
  /[.!?]["”]?$/.test(text) && !/(?:\.\s?){4,}/.test(text) && (text.match(/\p{L}+/gu) ?? []).length > 3;

/** The block each page starts in or goes on with, for showing the page. */
export function blockOfPage(read: Read, parts: Part[], page: number): number | undefined {
  const lines = read.lines.filter((l) => l.page === page);
  const on = (b: Block) => b.spans.some(([from, to]) => lines.some((l) => from < l.span[1] && to > l.span[0]));
  return parts.flatMap((p) => p.blocks).find((b) => !b.out && on(b))?.id;
}

/** The pages to compare with the PDF, for their order or because what was read is not what they draw: the order of a contents list or a cover, which are left out, is not. */
export function pagesToCheck(read: Read, parts: Part[]): number[] {
  const kept = parts.flatMap((p) => p.blocks.filter((b) => !b.out).flatMap((b) => b.spans));
  // Both are in order, so one walk over them is enough.
  let k = 0;
  const lines = read.lines.filter(({ span }) => {
    while (k < kept.length && kept[k]![1] <= span[0]) k++;
    return k < kept.length && kept[k]![0] < span[1];
  });
  const unsure = read.unsure.filter((page) => lines.some((l) => l.page === page));
  return [...new Set([...unsure, ...disorderedPages(lines)])].sort((a, b) => a - b);
}

/** Lines printed on the pages and taken out, by what they have in common. `check`: some of them read like the text's own. */
export type Printed = { pattern: string; example: string; last: string; lineNumbers: boolean; pages: number[]; check: boolean };

const MOST_WORDS = 8;
const likeText = (text: string): boolean => ends(text) || ITEM.test(text) || (text.match(/\p{L}+/gu) ?? []).length > MOST_WORDS;

export function printedOn(read: Read): Printed[] {
  return [...grouped(read.removed, (r) => r.pattern)].map(([pattern, lines]) => ({
    pattern,
    example: lines[0]!.text,
    last: lines.at(-1)!.text,
    lineNumbers: pattern === LINE_NUMBERS,
    pages: [...new Set(lines.map((l) => l.page))],
    check: lines.some((l) => likeText(l.text)),
  }));
}
