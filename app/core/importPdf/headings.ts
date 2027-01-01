// Which numbered lines are headings, and where each ends. A heading is one because its number goes on from the one before it;
// its font only helps where the numbers are not enough.
import { sectionTitle } from "../admin";
import { isAddendum, type Kind, type Mark, named, type Num, numbered } from "./marks";
import { fontsOf, gapAbove, inCapitals, ITEM, type Measure, nameLike, type Row, short, wordsIn } from "./rows";

export type Level = "level1" | "level2";
/** It starts at row `at` and ends in row `last`, before character `end` of that row's text. */
export type Heading = { at: number; level: Level; mark: Mark; num: Num; last: number; end: number };
/** One document of the file: the word its top level counts with, and its headings in order. */
export type Doc = { kind: Kind; headings: Heading[]; notes: string[] };

/** A document may start at one of these in the middle of a file. */
export const MAJOR: Kind[] = ["article", "rule", "bylaw", "chapter"];
const TOP: Kind[] = [...MAJOR, "title", "part", "section"];
const sameSize = (a: number, b: number): boolean => Math.abs(a - b) < 0.75;

// ---- Where a heading ends

/** The whole line is the heading: nothing of the text shares it. */
function fillsLine(rows: Row[], at: number, name: string, m: Measure): boolean {
  const r = rows[at]!;
  const next = rows[at + 1];
  // A whole sentence in bold is the section's text.
  if (r.whole) return wordsIn(name).length <= 12 || !/\.$/.test(name);
  const bare = name.replace(/[.:]$/, "");
  const [title, body] = sectionTitle(bare);
  const ended = !next || next.page !== r.page || next.mark !== null || next.whole || gapAbove(r, next, m) || ITEM.test(next.text);
  if (title !== null && body === "") return ended || !/^\p{Ll}/u.test(next.text);
  if (!ended) return false;
  return inCapitals(bare) || (wordsIn(bare).length <= 12 && !/[.:;,]$/.test(name) && /^\p{Lu}/u.test(name));
}

/** How much of what follows the number is the heading's name, where the text goes on in the same line; 0 for none. */
function nameLength(r: Row, rest: string): number {
  const [title, body] = sectionTitle(rest);
  if (title !== null && body !== "") return rest.length - body.length;
  // "Government Pensions: The Legislature shall…", but not "The officers are: the chair…"
  const toColon = /^[^.:]{1,80}:(?:\s+|$)/.exec(rest)?.[0] ?? "";
  const words = wordsIn(toColon);
  return words.length <= 6 && (r.opens || /^[\p{Lu}(“"]/u.test(words.at(-1) ?? "")) ? toColon.length : 0;
}

/** `next` is the rest of a heading too long for its line. */
function wraps(prev: Row, next: Row | undefined): boolean {
  if (!next || next.mark || ITEM.test(next.text) || next.text.startsWith("(") || /[.:]$/.test(prev.text)) return false;
  if (fontsOf(prev).at(-1) !== fontsOf(next)[0] || !sameSize(prev.h, next.h)) return false;
  const down = prev.y - next.y;
  if (prev.page === next.page && (down <= 0 || down > 1.6 * prev.h)) return false;
  return prev.whole ? next.whole : inCapitals(prev.text.slice(prev.mark?.end ?? 0)) && inCapitals(next.text);
}

/** "ARTICLE ONE" with its name in the line below. */
function namedBelow(rows: Row[], at: number, m: Measure): boolean {
  const r = rows[at]!;
  const next = rows[at + 1];
  if (!next || next.page !== r.page || next.mark || ITEM.test(next.text)) return false;
  if (r.y - next.y > 2.5 * r.h || wordsIn(next.text).length > 15) return false;
  if (next.whole) return !/\.$/.test(next.text);
  const after = rows[at + 2];
  const [title, body] = sectionTitle(next.text);
  const isName = inCapitals(next.text) || (title !== null && body === "");
  return isName && (!after || after.mark !== null || gapAbove(next, after, m) || short(next, after, m));
}

const MOST_LINES = 4;

function headingAt(rows: Row[], at: number, level: Level, num: Num, m: Measure): Heading {
  const r = rows[at]!;
  const mark = r.mark!;
  const rest = r.text.slice(mark.end);
  let last = at;
  if (rest === "") {
    if (!namedBelow(rows, at, m)) return { at, level, mark, num, last, end: r.text.length };
    last++;
  } else if (!fillsLine(rows, at, rest, m)) return { at, level, mark, num, last, end: mark.end + nameLength(r, rest) };
  while (last - at + 1 < MOST_LINES && wraps(rows[last]!, rows[last + 1])) last++;
  return { at, level, mark, num, last, end: rows[last]!.text.length };
}

// ---- Runs

/** A line that may be a heading of this kind: its font says so, or it starts a paragraph. */
function may(r: Row, kind: Kind, level: Level = "level1"): boolean {
  if (r.mark?.kind !== kind) return false;
  const decimal = r.mark.nums[0]!.style === "decimal";
  if (kind === "decimal") return r.opens;
  if (kind === "number" || kind === "letter") return r.opens;
  // "Section 2.10" is never the top level.
  return (r.opens || r.fresh) && !(level === "level1" && decimal);
}

function nextMay(rows: Row[], at: number, to: number, kind: Kind, level: Level): Row | undefined {
  for (let i = at + 1; i < to; i++) if (may(rows[i]!, kind, level)) return rows[i];
  return undefined;
}

/** The number in the style the run is in, where it can be read two ways. */
const inStyle = (mark: Mark, style: Num["style"] | undefined): Num => mark.nums.find((num) => num.style === style) ?? mark.nums[0]!;

const strayNote = (r: Row): string => `“${named(r.mark!)}” on page ${r.page} was read as text.`;

function gapNote(r: Row, last: Num, num: Num): string {
  const mark = r.mark!;
  if (num.n === last.n) return `“${named(mark)}” on page ${r.page} has the same number as the heading before it.`;
  const bare = (n: number) => named({ ...mark, word: "" }, { ...num, n }).replace(/\.$/, "");
  const place = last.n ? `between ${bare(last.n)} and ${bare(num.n)}` : `before ${bare(num.n)}`;
  const first = named(mark, { ...num, n: last.n + 1 });
  const more = num.n - last.n - 2;
  return more ? `${first} and the ${more} after it are missing ${place}.` : `${first} is missing ${place}.`;
}

/** A number out of turn is a heading all the same when it is styled like one and the run goes on from it; the gap is a note. */
function outOfTurn(rows: Row[], at: number, to: number, last: Num, level: Level): { num: Num; note: string } | null {
  const r = rows[at]!;
  const num = inStyle(r.mark!, last.style);
  const next = nextMay(rows, at, to, r.mark!.kind, level);
  if (!r.opens || num.n < last.n || !next || !numbered(next.mark!, num.n + 1)) return null;
  return { num, note: gapNote(r, last, num) };
}

// ---- Level 1

/** The longest run of styled "N." from 1 in one size, in the largest size that has one. `h`: only in this size. */
function bareRun(rows: Row[], from: number, h?: number): number[] {
  const bySize = new Map<number, number[]>();
  for (let i = from; i < rows.length; i++) {
    const r = rows[i]!;
    if (!may(r, "number") || (h !== undefined && !sameSize(r.h, h))) continue;
    const run = bySize.get(Math.round(r.h)) ?? [];
    if (r.mark!.nums[0]!.n === run.length + 1) run.push(i);
    bySize.set(Math.round(r.h), run);
  }
  return [...bySize].filter(([, run]) => run.length > 1).sort((a, b) => b[0] - a[0])[0]?.[1] ?? [];
}

/** The word the file's top level counts with, or null when nothing in it counts up from 1. */
function topKind(rows: Row[]): Kind | null {
  const counts = (kind: Kind) =>
    rows.some((r, at) => {
      if (!may(r, kind) || !numbered(r.mark!, 1)) return false;
      const next = nextMay(rows, at, rows.length, kind, "level1");
      return r.whole || (next !== undefined && numbered(next.mark!, 2) !== undefined);
    });
  const worded = TOP.find(counts);
  if (worded) return worded;
  return bareRun(rows, 0).length ? "number" : null;
}

function bareDoc(rows: Row[], run: number[], m: Measure): Doc {
  const last = run.at(-1)!;
  // Where a number is missing the run stops, since bold items are numbered too; what looks like the rest of it is noted.
  const rest = rows.slice(last + 1).find((r) => may(r, "number") && sameSize(r.h, rows[last]!.h) && r.mark!.nums[0]!.n > run.length);
  return {
    kind: "number",
    headings: run.map((at) => headingAt(rows, at, "level1", rows[at]!.mark!.nums[0]!, m)),
    notes: rest ? [`${strayNote(rest).slice(0, -1)}: the numbers stop at ${run.length}.`] : [],
  };
}

/** The documents of a file whose articles have a word. A new one begins where the numbers start again at 1. */
function wordedDocs(rows: Row[], top: Kind, m: Measure): Doc[] {
  const docs: Doc[] = [];
  let last: Num = { style: "arabic", n: 0 };
  for (const [at, r] of rows.entries()) {
    const kind = r.mark?.kind;
    const doc = docs.at(-1);
    const own = doc?.kind ?? top;
    if (!kind || (kind !== own && !(doc && MAJOR.includes(kind))) || !may(r, kind)) continue;
    const next = nextMay(rows, at, rows.length, kind, "level1");
    const goesOnTo = (n: number) => next !== undefined && numbered(next.mark!, n) !== undefined;
    const follows = doc && kind === own ? numbered(r.mark!, last.n + 1) : undefined;
    const one = numbered(r.mark!, 1);
    if (follows) last = follows;
    // "Article I" can be cited at the start of a line: then the run it stands in goes on after it, and not its own.
    else if (one && (goesOnTo(2) || (r.whole && !(doc && goesOnTo(last.n + 1))))) {
      docs.push({ kind, headings: [], notes: [] });
      last = one;
    } else {
      const skipped = doc && kind === own ? outOfTurn(rows, at, rows.length, last, "level1") : null;
      if (r.opens || skipped) doc?.notes.push(skipped?.note ?? strayNote(r));
      if (!skipped) continue;
      last = skipped.num;
    }
    docs.at(-1)!.headings.push(headingAt(rows, at, "level1", last, m));
  }
  return docs;
}

/** Addenda and appendices are at the top level too, in a run of their own, in the document they follow. */
function addAddenda(rows: Row[], docs: Doc[], m: Measure): void {
  const runs = new Map<string, Num>();
  for (const [at, r] of rows.entries()) {
    const kind = r.mark?.kind;
    // "...as set out in / Appendix A." is a sentence, alone on its line or not.
    if (!kind || !isAddendum(kind) || !(r.whole || (r.fresh && nameLike(r.text)))) continue;
    const d = docs.findLastIndex((doc) => doc.headings[0]!.at < at);
    if (d < 0) continue;
    const last = runs.get(`${d} ${kind}`) ?? { ...r.mark!.nums[0]!, n: 0 };
    const follows = numbered(r.mark!, last.n + 1);
    const skipped = follows ? null : outOfTurn(rows, at, rows.length, last, "level1");
    if (!follows && (skipped || r.whole)) docs[d]!.notes.push(skipped?.note ?? strayNote(r));
    const num = follows ?? skipped?.num;
    if (!num) continue;
    runs.set(`${d} ${kind}`, num);
    docs[d]!.headings.push(headingAt(rows, at, "level1", num, m));
  }
  for (const doc of docs) doc.headings.sort((a, b) => a.at - b.at);
}

/** Rules numbered only "1." to "9." after the last article, in headings as large as the articles'. */
function addBareDoc(rows: Row[], docs: Doc[], m: Measure): void {
  const before = docs.at(-1)!;
  const last = before.headings.findLast((h) => h.level === "level1")!;
  // Under an addendum, or where "1." already heads the parts of an article, such a run belongs to what it follows.
  const serves = before.headings.some((h) => h.level === "level2" && h.mark.kind === "number" && h.at < last.at);
  if (before.kind === "number" || isAddendum(last.mark.kind) || serves) return;
  const run = bareRun(rows, last.at + 1, rows[last.at]!.h);
  if (run.length < 3) return;
  before.headings = before.headings.filter((h) => h.at < run[0]!);
  docs.push(bareDoc(rows, run, m));
}

// ---- Level 2

/** "A. NAME": a name alone on its line, in a heading's font. */
function isBareName(r: Row): boolean {
  const rest = r.text.slice(r.mark!.end);
  return r.whole && rest !== "" && wordsIn(rest).length <= 12 && !/[.;,]$/.test(rest);
}

/** The level 2 headings of one form, counting again from 1 under each level 1. */
function subRun(rows: Row[], tops: Heading[], to: number, kind: Kind, m: Measure): { kind: Kind; headings: Heading[]; notes: string[] } {
  const headings: Heading[] = [];
  const notes: string[] = [];
  for (const [t, top] of tops.entries()) {
    const end = tops[t + 1]?.at ?? to;
    let last: Num | null = null;
    for (let at = top.last + 1; at < end; at++) {
      const r = rows[at]!;
      if (!may(r, kind, "level2") || ((kind === "number" || kind === "letter") && !isBareName(r))) continue;
      const own = inStyle(r.mark!, last?.style ?? (kind === "letter" ? "letter" : undefined));
      const before: Num = last ?? { ...own, n: 0 };
      let num = own.n === before.n + 1 && own.major === before.major ? own : null;
      if (!num) {
        // "8.11" under Article VIII needs no number after it to belong there.
        const belongs = r.whole && own.major === top.num.n && own.n > before.n;
        const skipped = belongs ? { num: own, note: gapNote(r, before, own) } : outOfTurn(rows, at, end, before, "level2");
        // Only "Section 3" and the like are worth a note: items in bold are everywhere.
        const note = skipped?.note ?? (r.whole && kind === "section" ? strayNote(r) : null);
        if (note) notes.push(own.major === undefined ? `${note.slice(0, -1)}, in ${named(top.mark)}.` : note);
        if (!skipped) continue;
        num = skipped.num;
      }
      last = num;
      headings.push(headingAt(rows, at, "level2", num, m));
      at = headings.at(-1)!.last;
    }
  }
  return { kind, headings, notes };
}

function addSubHeadings(rows: Row[], doc: Doc, to: number, m: Measure): void {
  const worded: Kind[] = doc.kind === "section" ? ["decimal"] : ["section", "decimal"];
  const bare: Kind[] = doc.kind === "number" ? ["letter"] : ["number", "letter"];
  const found = (kinds: Kind[]) => kinds.map((kind) => subRun(rows, doc.headings, to, kind, m)).filter((f) => f.headings.length);
  // Of "1." and "A.", the form there is more of: the other one numbers the parts of its sections.
  const best = found(worded)[0] ?? found(bare).sort((a, b) => b.headings.length - a.headings.length)[0];
  if (!best) return;
  doc.headings = [...doc.headings, ...best.headings].sort((a, b) => a.at - b.at);
  doc.notes.push(...best.notes);
}

/** The documents of the file with their headings; none when nothing in it counts up from 1. */
export function docsOf(rows: Row[], m: Measure): Doc[] {
  const top = topKind(rows);
  if (!top) return [];
  const docs = top === "number" ? [bareDoc(rows, bareRun(rows, 0), m)] : wordedDocs(rows, top, m);
  addAddenda(rows, docs, m);
  docs.forEach((doc, i) => addSubHeadings(rows, doc, docs[i + 1]?.headings[0]!.at ?? rows.length, m));
  addBareDoc(rows, docs, m);
  return docs;
}
