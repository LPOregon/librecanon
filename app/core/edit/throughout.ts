// Replace throughout (SPEC §9 Coordinated changes): where a word or phrase stands in a set's texts and in what is typed, and the lines
// with it replaced. Pure functions over their arguments; the editor turns the ticked rows into ordinary changes.
import { HEADING, textBlocks } from "../outline";
import type { DocDef } from "../snapshot";
import { headingPrefix } from "../structuralNumbering";
import { placesOf } from "./sections";

export type Query = { find: string; to: string; /** Capitals in `find` are ignored. */ anyCase: boolean };
type Span = { at: number; length: number };
type Structure = DocDef["structure"];

/** One place the words stand. `why` is set where they cannot be replaced from the list, and says so. */
export type ThroughoutRow = Span & {
  /** Tells rows apart, and stays the same for the same place in the same words. */
  id: string;
  doc: string;
  /** The source line, or for an open box the line of its wording. */
  line: number;
  /** The heading it stands under. */
  under: string;
  /** The words of that line. */
  text: string;
  /** The open box that holds it, and which of its fields. */
  box?: { key: number; field: "text" | "heading" };
  /** The lines to open for it, where no box holds it. */
  open?: { start: number; end: number; rename?: true };
  why?: string;
};

/** A document as it is searched: `lines` outside what is open, and the words in each open box. */
export type Searched = {
  id: string;
  lines: string[];
  structure: Structure;
  /** `[start, end)` is the lines the box replaces: they are not searched, its wording is. */
  boxes: ReadonlyArray<{ key: number; start: number; end: number; text: string; heading: string }>;
  /** Lines that cannot be opened from here, and why. `words`: what stands there instead. */
  held: ReadonlyArray<{ start: number; end: number; why: string; words?: readonly string[] }>;
};

const WORD = /[\p{L}\p{M}\p{N}]/u;
const upper = (c: string): boolean => c !== c.toLowerCase();
const lower = (c: string): boolean => c !== c.toUpperCase();
const first = (s: string): string => [...s][0] ?? "";

/** Whole words, a hyphen or an apostrophe ending one: "Chair" is in "Vice-Chair" and "Chair's", not in "Chairman". */
function pattern({ find, anyCase }: Query): RegExp | null {
  const words = find.trim();
  if (!words) return null;
  const body = words
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\s+/g, "\\s+")
    // Either apostrophe and any double quote: the text and the keyboard may differ.
    .replace(/['’]/g, "['’]")
    .replace(/["“”]/g, '["“”]');
  const before = WORD.test(first(words)) ? "(?<![\\p{L}\\p{M}\\p{N}])" : "";
  const after = WORD.test([...words].at(-1)!) ? "(?![\\p{L}\\p{M}\\p{N}])" : "";
  return new RegExp(before + body + after, anyCase ? "giu" : "gu");
}

/** What of a line is not its words: a heading's number, a blank's marker, where a link leads. */
function fixed(line: string, structure: Structure, text: string): Span[] {
  const out = [...line.matchAll(/\[\[[^[\]]+\]\]|(?<=\])\([^()\s]*(?:\s+"[^"]*")?\)/g)].map((m) => ({ at: m.index, length: m[0].length }));
  if (HEADING.test(line)) out.push({ at: 0, length: headingPrefix(line, structure, text).length });
  return out;
}

/** Where the words stand in one line. */
export function hitsIn(line: string, query: Query, structure?: Structure, text = ""): Span[] {
  const search = pattern(query);
  if (!search) return [];
  const hits = [...line.matchAll(search)].map((m) => ({ at: m.index, length: m[0].length }));
  if (!hits.length) return hits;
  const kept = fixed(line, structure, text);
  return hits.filter((h) => !kept.some((k) => h.at < k.at + k.length && k.at < h.at + h.length));
}

/** Nothing but a list marker, a heading's mark and number, a quotation mark or an opening bracket stands before it, or a sentence has just ended. */
const startsSentence = (before: string): boolean =>
  /^\s*(?:(?:\([a-z0-9]{1,4}\)|[a-z]\)|\d+\.|[-*+•◦▪‣>])\s+)?["“'‘(*_]*$/.test(before) ||
  /^#{2,3}\s+(?:.*[.:–—)]\s+)?["“'‘(*_]*$/.test(before) ||
  /[.?!]["”]?\s+["“'‘(*_]*$/.test(before);

/** What stands before a hit, as far as `startsSentence` reads it: a long line is not copied whole for each of its hits. */
const leading = (line: string, at: number): string => (at > 200 ? `x${line.slice(at - 200, at)}` : line.slice(0, at));

/** A phrase all in capitals, as in a heading set that way. */
const shouted = (s: string): boolean => s === s.toUpperCase() && [...s].filter(upper).length > 1;
const phrase = (s: string): string[] => s.trim().split(/\s+/);
/** Every word begins with a capital: a name or a title. */
const titled = (s: string): boolean => phrase(s).every((w) => upper(first(w)));
const SMALL = /^(?:a|an|and|at|by|for|in|of|on|or|the|to|with)$/;
/**
 * The two phrases were both typed as names. A replacement with small words in it, "Board of Directors", is one where it takes the place
 * of a name of several words; in the place of one word, "Chair of the Party" keeps the capital of its Party.
 */
const bothNames = (find: string, to: string): boolean =>
  titled(find) && (titled(to) || (phrase(find).length > 1 && phrase(to).every((w) => upper(first(w)) || SMALL.test(w))));
/** A word without its capital; an abbreviation keeps its own. */
const uncapital = (w: string): string => (upper(first(w.slice(first(w).length))) ? w : first(w).toLowerCase() + w.slice(first(w).length));

/**
 * The replacement as it reads in the place of `hit`. With capitals ignored it takes the hit's, unless the two typed phrases differ in
 * that themselves. A capital that opens a sentence stays one: the splitter ends a sentence only before a capital.
 */
function inPlaceOf(hit: string, line: string, at: number, { find, to, anyCase }: Query): string {
  const before = leading(line, at);
  const words = hit.includes("’") ? to.trim().replaceAll("'", "’") : to.trim();
  // Capitals answer capitals where the whole line is set in them; an abbreviation in a sentence does not.
  const loud = shouted(hit);
  if (anyCase && loud && !shouted(find) && !/\p{Ll}/u.test(line)) return words.toUpperCase();
  const [head, was, asked] = [first(words), first(hit), first(find.trim())];
  const rest = words.slice(head.length);
  const alike = (upper(asked) && upper(head)) || (lower(asked) && lower(head));
  if (lower(head) && upper(was) && ((anyCase && alike && !loud) || startsSentence(before))) return head.toUpperCase() + rest;
  // An abbreviation keeps its capitals.
  if (anyCase && alike && upper(head) && lower(was) && !upper(first(rest)))
    return hit === hit.toLowerCase() && bothNames(find, words) ? words.split(/(\s+)/).map(uncapital).join("") : head.toLowerCase() + rest;
  return words;
}

/** What will stand in the place of a row's words. */
export const inPlace = ({ text, at, length }: Span & { text: string }, query: Query): string =>
  inPlaceOf(text.slice(at, at + length), text, at, query);

/** The hit already reads as the replacement, or stands inside it: "Board" in "Board of Directors". */
function already(line: string, hit: Span, query: Query): boolean {
  const there = line.slice(hit.at, hit.at + hit.length);
  const words = inPlaceOf(there, line, hit.at, query);
  if (there === words) return true;
  // Whatever the capitals: "the board of directors" must not become "the Board of Directors of directors".
  return (
    words.length > hit.length &&
    [...words.matchAll(pattern({ ...query, anyCase: true })!)].some((m) => {
      const from = hit.at - m.index;
      return from >= 0 && line.slice(from, from + words.length).toLowerCase() === words.toLowerCase();
    })
  );
}

/** `line` with the words at each of `hits` replaced. */
export function replaceHits(line: string, hits: readonly Span[], query: Query): string {
  let out = "";
  let done = 0;
  for (const { at, length } of [...hits].sort((a, b) => a.at - b.at)) {
    out += line.slice(done, at) + inPlaceOf(line.slice(at, at + length), line, at, query);
    done = at + length;
  }
  return out + line.slice(done);
}

const meets = (a: { start: number; end: number }, b: { start: number; end: number }): boolean => a.start < b.end && b.start < a.end;

/** Every place the words stand in a document as it would be saved, in its order. */
export function findThroughout(doc: Searched, query: Query): ThroughoutRow[] {
  const { id, lines, structure, boxes, held } = doc;
  if (!pattern(query)) return [];
  const source = lines.join("\n");
  const places = placesOf(lines);
  const under = (line: number): string => places.findLast((p) => p.line <= line)?.text ?? "";
  const found: Array<{ order: number; row: ThroughoutRow }> = [];
  const look = (order: number, text: string, row: Pick<ThroughoutRow, "line" | "box" | "open" | "why">, name: string) => {
    for (const hit of hitsIn(text, query, structure, source)) {
      const why = row.why ?? (query.to.trim() && already(text, hit, query) ? "Already reads this way." : undefined);
      found.push({
        order,
        row: { id: `${id}:${name}:${row.line}:${hit.at}`, doc: id, under: under(order), text, ...row, ...hit, ...(why && { why }) },
      });
    }
  };
  const covered = [...boxes, ...held.filter((h) => h.words)];
  for (const block of textBlocks(lines)) {
    const open =
      block.kind === "para"
        ? { start: block.start, end: block.start + block.lines.length }
        : { start: block.line, end: block.line + 1, rename: true as const };
    const why = held.find((h) => meets(h, open))?.why;
    for (let line = open.start; line < open.end; line++)
      if (!covered.some((c) => c.start <= line && line < c.end)) look(line, lines[line]!, { line, open, ...(why && { why }) }, "text");
  }
  for (const { key, start, text, heading } of boxes) {
    look(start, heading, { line: 0, box: { key, field: "heading" } }, `${key}-heading`);
    text.split("\n").forEach((words, line) => look(start, words, { line, box: { key, field: "text" } }, `${key}`));
  }
  for (const { start, why, words } of held) words?.forEach((text, line) => look(start, text, { line, why }, `held-${start}`));
  return found.sort((a, b) => a.order - b.order).map((f) => f.row);
}

/** `lines` with every one of `rows` replaced; a row's `line` counts from the first of them. */
export function replaceRows(lines: readonly string[], rows: readonly ThroughoutRow[], query: Query): string[] {
  const on = new Map<number, ThroughoutRow[]>();
  for (const r of rows) {
    const had = on.get(r.line);
    if (had) had.push(r);
    else on.set(r.line, [r]);
  }
  return lines.map((line, i) => replaceHits(line, on.get(i) ?? [], query));
}

/** Two searches that found the same, row for row. Compared field by field: the rows of one very long line would not fit in one string. */
export const sameRows = (a: readonly ThroughoutRow[], b: readonly ThroughoutRow[]): boolean =>
  a.length === b.length &&
  a.every((r, i) => {
    const o = b[i]!;
    return (
      r.id === o.id &&
      r.text === o.text &&
      r.length === o.length &&
      r.under === o.under &&
      r.why === o.why &&
      r.open?.start === o.open?.start &&
      r.open?.end === o.open?.end
    );
  });

const NEAR = 40;
/** How many characters two rows share just before their hits and just after, up to `NEAR` each way. */
function shared(a: ThroughoutRow, b: ThroughoutRow): number {
  if (a.text === b.text && a.at === b.at) return 2 * NEAR + 1;
  let before = 0;
  while (before < NEAR && before < a.at && a.text[a.at - before - 1] === b.text[b.at - before - 1]) before++;
  let after = 0;
  const [x, y] = [a.at + a.length, b.at + b.length];
  while (after < NEAR && x + after < a.text.length && a.text[x + after] === b.text[y + after]) after++;
  return before + after;
}

/** The rows under each key, in order. */
function alike(rows: readonly ThroughoutRow[], key: (r: ThroughoutRow) => string): Map<string, ThroughoutRow[]> {
  const out = new Map<string, ThroughoutRow[]>();
  for (const r of rows) {
    const had = out.get(key(r));
    if (had) had.push(r);
    else out.set(key(r), [r]);
  }
  return out;
}

/**
 * The rows of `after` to leave unticked: those standing where a row the person unticked stood. A place moves along as words are typed
 * before it, or from the text into a box, so it is told by its heading and the words around it. Each row of `after` answers for one.
 */
export function carriedUnticks(
  before: readonly ThroughoutRow[],
  unticked: ReadonlySet<string>,
  after: readonly ThroughoutRow[],
): Set<string> {
  const place = (r: ThroughoutRow): string => [r.doc, r.under, r.text.slice(r.at, r.at + r.length)].join("\n");
  const reads = (r: ThroughoutRow): string => `${place(r)}\n${r.at}\n${r.text}`;
  const free = new Set(after);
  const left = new Set(before);
  const out = new Set<string>();
  const pair = (old: ThroughoutRow, now: ThroughoutRow): void => {
    left.delete(old);
    free.delete(now);
    if (unticked.has(old.id)) out.add(now.id);
  };
  // First the places that read as they did, ticked or not: as many of them as before pair off in order, else those that have not moved.
  const were = alike(before, reads);
  const are = alike(after, reads);
  for (const [key, olds] of were) {
    const now = are.get(key);
    if (now?.length === olds.length) olds.forEach((old, i) => pair(old, now[i]!));
  }
  for (const old of left) {
    const same = [...free].find((r) => r.id === old.id && reads(r) === reads(old));
    if (same) pair(old, same);
  }
  // Then what was unticked and has moved: the closest of its places still free.
  for (const old of left) {
    if (!unticked.has(old.id)) continue;
    let best: ThroughoutRow | undefined;
    // More than the spaces around it.
    let most = 2;
    for (const r of free) {
      const score = place(r) === place(old) ? shared(old, r) : 0;
      if (score > most) [best, most] = [r, score];
    }
    if (best) pair(old, best);
  }
  return out;
}
