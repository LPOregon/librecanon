// Pure redline helpers (framework-neutral): blank substitution and hunk
// grouping for the Redline component.
import { wordDiff } from "./wordDiff";
import type { Selection } from "./select";
import { editsOf } from "./merge/difflib";
import { BLANK_SRC, tokens as wordTokens, type Edit, type Segment } from "./merge/merge";
import { MD_BLOCK } from "./edit/split";
import { blocksOf, paragraphAt, plainLine, startsBlock } from "./outline";
import { pluralWord, unitWords } from "./edit/sections";
import { wordNumber } from "./numberWords";
import type { DocDef } from "./snapshot";

export type RedlineMode = "redline" | "clean" | "changes-only";

export type BlankDef = { label: string; candidates: string[] };

export type Changed = Exclude<Segment, { kind: "base" }>;

export type Hunk = { segments: Changed[]; baseStart: number; baseEnd: number };

/** Adopted paragraph beside an insertion. Skip blank lines, stopping at a heading. */
export function insertionContext(base: string[], at: number): [number, number] | null {
  const body = bodyStart(base);
  let before = at - 1,
    after = at;
  while (before >= body && !base[before]?.trim()) before--;
  while (after < base.length && !base[after]?.trim()) after++;
  return paragraphAt(base, before) ?? paragraphAt(base, after);
}

export function proposedPassage(base: string[], range: [number, number], replacement: string[], changes?: Changed[]): string[] {
  const first = paragraphAt(base, range[0]);
  const last = range[1] > range[0] ? paragraphAt(base, range[1] - 1) : first;
  const start = first?.[0] ?? range[0];
  const end = last?.[1] ?? range[1];
  const lines = base.slice(start, end);
  const edits = changes ?? [{ kind: "edit" as const, base: range, lines: replacement, from: [] }];
  for (const edit of [...edits].reverse())
    if (edit.kind === "edit") lines.splice(edit.base[0] - start, edit.base[1] - edit.base[0], ...edit.lines);
  return lines;
}

export type ParagraphPassage = { edits: number[]; current: string[]; proposed: string[]; context?: string[] };

/**
 * A proposal's edits as passages of whole paragraphs, in document order: every edit to one paragraph in one passage, with a new paragraph
 * put in straight after it. A heading change stands alone. `edits` indexes the list given; an insertion that joins no paragraph has `context`
 * in place of `current`, unless another passage changes that paragraph or an earlier one has given it.
 */
export function paragraphPassages(base: string[], edits: Edit[]): ParagraphPassage[] {
  const blank = (from: number, to: number) => !hasWords(base.slice(from, to));
  const groups: Array<{ edits: number[]; from: number; to: number; heading: boolean }> = [];
  const order = edits.map((_, i) => i).sort((a, b) => edits[a]![0] - edits[b]![0] || edits[a]![1] - edits[b]![1] || a - b);
  for (const i of order) {
    const [start, end, lines] = edits[i]!;
    const heading = [...base.slice(start, end), ...lines].some((l) => HEADING_LINE.test(l));
    let [from, to] = [start, end];
    if (!heading && start === end) {
      const around = paragraphAt(base, start);
      const para = addsTo(base, { kind: "edit", base: [start, end], lines, from: [] }) ?? (around && around[0] < start ? around : null);
      if (para) [from, to] = para;
    } else if (!heading) {
      // Taking out only a blank line joins the paragraphs on either side of it.
      const gap = blank(start, end) ? 1 : 0;
      from = paragraphAt(base, start - gap)?.[0] ?? start;
      to = paragraphAt(base, end - 1 + gap)?.[1] ?? end;
    }
    const last = groups.at(-1);
    const joins = last && !last.heading && !heading && (from < last.to || (from === to && last.from < last.to && blank(last.to, from)));
    if (joins) {
      last.edits.push(i);
      last.from = Math.min(last.from, from);
      last.to = Math.max(last.to, to);
    } else groups.push({ edits: [i], from, to, heading });
  }
  const trimmed = (lines: string[]) => {
    const [first, last] = [lines.findIndex((l) => l.trim()), lines.findLastIndex((l) => l.trim())];
    return first < 0 ? [] : lines.slice(first, last + 1);
  };
  const given = new Set<number>();
  return groups.map(({ edits: own, from, to, heading }) => {
    const only = own.length === 1 ? edits[own[0]!]! : undefined;
    if (only && (heading || from === to)) {
      const near = only[0] === only[1] && hasWords(only[2]) ? insertionContext(base, only[0]) : null;
      // "Unchanged" would be untrue of a paragraph another passage changes, and would print it twice.
      const changed = near && groups.some((g) => g.edits !== own && near[0] < g.to && near[1] > g.from);
      const context = near && !changed && !given.has(near[0]) ? base.slice(...near) : undefined;
      if (near) given.add(near[0]);
      return { edits: own, current: base.slice(only[0], only[1]), proposed: only[2], ...(context && { context }) };
    }
    const changes = own.map((i): Changed => ({ kind: "edit", base: [edits[i]![0], edits[i]![1]], lines: edits[i]![2], from: [] }));
    return { edits: own, current: trimmed(base.slice(from, to)), proposed: trimmed(proposedPassage(base, [from, to], [], changes)) };
  });
}

export function headingContext(base: string[], at: number, includeCurrent = false): string[] {
  let article: string | undefined, section: string | undefined;
  for (const line of base.slice(0, at + (includeCurrent ? 1 : 0))) {
    if (line.startsWith("## ")) {
      article = line;
      section = undefined;
    } else if (line.startsWith("### ")) section = line;
  }
  return [article, section].filter((line): line is string => line !== undefined);
}

export function proposedHeadingContext(base: string[], segments: Segment[], at: number): string[] {
  const prefix = base.slice(0, at);
  for (const segment of [...segments].reverse()) {
    if (segment.kind === "edit" && segment.base[1] <= at && segment.base[0] < at)
      prefix.splice(segment.base[0], segment.base[1] - segment.base[0], ...segment.lines);
  }
  return headingContext(prefix, prefix.length);
}

export { BLANK_SRC };

/** Resolve a marker only when every owner declaring it has the same pick and lists it as a candidate: a link can carry any words. */
export function mergedBlankValue(
  name: string,
  owners: string[],
  picks: Selection["blanks"],
  blanks: Record<string, Record<string, BlankDef>>,
): string | undefined {
  const declaring = owners.filter((id) => Object.hasOwn(blanks, id) && Object.hasOwn(blanks[id]!, name));
  if (!declaring.length || declaring.some((id) => !Object.hasOwn(picks, id) || !Object.hasOwn(picks[id]!, name))) return undefined;
  const value = picks[declaring[0]!]![name]!;
  return declaring.every((id) => picks[id]![name] === value && blanks[id]![name]!.candidates.includes(value)) ? value : undefined;
}

/** Map each edit's blanks in output order to its occurrence owners or the whole edit's owners. */
export function mapEditBlanks(
  edit: Extract<Segment, { kind: "edit" }>,
  replace: (marker: string, name: string, owners: string[]) => string,
): string[] {
  const marker = new RegExp(BLANK_SRC, "g");
  return edit.lines.map((line, index) => {
    let occurrence = 0;
    return line.replace(marker, (match, name: string) => replace(match, name, edit.blankOwners?.[index]?.[occurrence++] ?? edit.from));
  });
}

/** Render merged segments, or null while a conflict remains. */
export function fillMergedBlanks(
  base: string[],
  segments: Segment[],
  picks: Selection["blanks"],
  blanks: Record<string, Record<string, BlankDef>>,
): string[] | null {
  const out: string[] = [];
  for (const segment of segments) {
    if (segment.kind === "conflict") return null;
    if (segment.kind === "base") out.push(...base.slice(...segment.base));
    else out.push(...mapEditBlanks(segment, (match, name, owners) => mergedBlankValue(name, owners, picks, blanks) ?? match));
  }
  return out;
}

/** Index of the first line after a leading `---` ... `---` front-matter block, else 0. */
export const bodyStart = (lines: string[]): number => {
  const end = lines[0] === "---" ? lines.indexOf("---", 1) : -1;
  return end < 0 ? 0 : end + 1;
};

/** Heading lines rewritten line for line: what renumbering adds. */
const rewritesHeadings = (s: Changed): boolean =>
  s.kind === "edit" && s.base[1] > s.base[0] && s.lines.length === s.base[1] - s.base[0] && s.lines.every((l) => HEADING_LINE.test(l));

/** Group runs of consecutive changed (edit/conflict) segments into hunks. A heading rewrite never shares one with another change:
 *  joined to the strike before it, the next section's new heading read as the struck one's. */
export function groupHunks(segments: Segment[]): Hunk[] {
  const hunks: Hunk[] = [];
  for (const s of segments) {
    if (s.kind === "base") continue;
    const last = hunks[hunks.length - 1];
    if (last && s.base[0] <= last.baseEnd && rewritesHeadings(s) === rewritesHeadings(last.segments[0]!)) {
      last.segments.push(s);
      last.baseEnd = Math.max(last.baseEnd, s.base[1]);
    } else {
      hunks.push({ segments: [s], baseStart: s.base[0], baseEnd: s.base[1] });
    }
  }
  return hunks;
}

/** Where a change's own text starts: a strike often begins at the blank line above the section it removes, and that line belongs to the section above. */
export function contentStart(base: string[], h: Hunk): number {
  let n = h.baseStart;
  while (n < h.baseEnd && !base[n]?.trim()) n++;
  return n < h.baseEnd ? n : h.baseStart;
}

const HEADING_LINE = /^#{2,3} /;

/** Where a removal's words end: it may take the blank line after them along (the seam rule, SPEC.md §6), and that line is no part of the paragraph. */
export function struckEnd(base: string[], s: Segment): number {
  let end = s.base[1];
  if (s.kind === "edit" && !s.lines.length) while (end > s.base[0] + 1 && !base[end - 1]!.trim()) end--;
  return end;
}

const hasWords = (lines: string[]): boolean => lines.some((l) => l.trim() !== "");

/** The first heading a change removes (marker stripped), to name a removed passage by. */
export const removedHeadingOf = (base: string[], h: Hunk): string | undefined =>
  base
    .slice(contentStart(base, h), h.baseEnd)
    .find((l) => HEADING_LINE.test(l))
    ?.replace(HEADING_LINE, "");

/** What a change that only renumbers headings read before (marker stripped); empty for any other change. */
export function renumberedFrom(base: string[], h: Hunk): string[] {
  const renumbers = (s: Segment) =>
    s.kind === "edit" &&
    s.base[1] > s.base[0] &&
    s.lines.length > 0 &&
    s.lines.every((l) => HEADING_LINE.test(l)) &&
    base.slice(...s.base).every((l) => HEADING_LINE.test(l));
  return h.segments.every(renumbers) ? h.segments.flatMap((s) => base.slice(...s.base).map((l) => l.replace(HEADING_LINE, ""))) : [];
}

/** The number a heading carries ("XI" of "Article XI – Dues", "4." of "4. Quorum"); empty where it has none ("Preamble"). */
const headingNumber = (l: string): string =>
  l
    .replace(HEADING_LINE, "")
    .split(/\s+/)
    .slice(0, 2)
    .find((w, i) => /\d|^[IVXLCDM]+\b/.test(w) || (i === 1 && wordNumber(w.replace(/[.:]$/, "")))) ?? "";
/** A heading change that keeps every number: a renaming, not a renumbering (a heading with no number can only be renamed). */
export const renamedOnly = (base: string[], h: Hunk): boolean =>
  renumberedFrom(base, h).length > 0 &&
  h.segments.every((s) => s.kind === "edit" && s.lines.every((l, i) => headingNumber(l) === headingNumber(base[s.base[0] + i] ?? "")));

/** One piece of the clean text: an untouched base run, one block (paragraph or heading) of the merged text that a change touches, or a conflict. */
export type CleanPiece =
  | { kind: "base"; base: [number, number] }
  | { kind: "changed"; base: [number, number]; lines: string[]; from: string[]; composed?: true; blankOwners?: string[][][] }
  | Extract<Segment, { kind: "conflict" }>;

type Applied = Extract<Segment, { kind: "edit" }>;

/**
 * The clean text as blocks of the merged lines, so a sentence changed inside a paragraph stays in that paragraph (a segment drawn on
 * its own would break the paragraph around it). A removal with no text left sits where it was, as an empty changed piece, unless it
 * took sentences off a paragraph that remains.
 */
export function cleanPieces(base: string[], segments: Segment[]): CleanPiece[] {
  const out: CleanPiece[] = [];
  let merged: string[] = [];
  let origin: number[] = []; // the base line, or -1 for a changed line
  let owner: Array<Applied | undefined> = [];
  let first = new Map<Applied, number>(); // each edit's first merged line
  let cuts: Array<{ at: number; s: Applied }> = [];
  const flush = () => {
    const piece = (a: number, b: number, by: Applied[]): CleanPiece => {
      const lines = merged.slice(a, b);
      // Each blank keeps its own line's owners: an unchanged sentence drawn in a changed paragraph has none, so no proposal's value fills it.
      const blank = new RegExp(BLANK_SRC, "g");
      const blankOwners = lines.some((l) => l.match(blank))
        ? lines.map((l, k) => {
            const s = owner[a + k];
            const own = s?.blankOwners?.[a + k - first.get(s)!];
            return (l.match(blank) ?? []).map((_, n) => own?.[n] ?? s?.from ?? []);
          })
        : undefined;
      // The piece covers its whole paragraph, so a passage link to an unchanged sentence of it still lands here.
      const covered = [...by.flatMap((s) => s.base), ...origin.slice(a, b).flatMap((n) => (n >= 0 ? [n, n + 1] : []))];
      return {
        kind: "changed",
        base: [Math.min(...covered), Math.max(...covered)],
        lines,
        from: [...new Set(by.flatMap((s) => s.from))],
        ...(by.some((s) => s.composed) && { composed: true as const }),
        ...(blankOwners && { blankOwners }),
      };
    };
    const edge = (l: string | undefined) => !!l?.trim() && !HEADING_LINE.test(l);
    // The paragraph after a removal is its own once a later removal at the same place took the blank line between them.
    const breakAfter = (at: number, s: Applied) =>
      cuts.some((c) => c.at === at && c.s.base[0] >= s.base[1] && base.slice(...c.s.base).some((l) => !l.trim()));
    const spans: Array<{ a: number; b: number; by: Set<Applied> }> = [];
    const attached = new Set<Applied>();
    for (const block of blocksOf(merged, 0, merged.length)) {
      const [a, b] = block.kind === "heading" ? [block.line, block.line + 1] : [block.start, block.start + block.lines.length];
      const by = new Set<Applied>();
      for (let i = a; i < b; i++) if (owner[i]) by.add(owner[i]!);
      for (const { at, s } of cuts) {
        if (attached.has(s) && !s.lines.length) continue; // a removal marks one paragraph, not both its neighbours
        if (
          (a < at && at < b) ||
          (block.kind === "para" &&
            ((at === b && edge(base[s.base[0]])) || (a === at + s.lines.length && edge(base[s.base[1] - 1]) && !breakAfter(at, s))))
        ) {
          by.add(s);
          attached.add(s);
        }
      }
      if (by.size) spans.push({ a, b, by });
    }
    // An added blank line that split no paragraph shows nothing; only words taken out leave a mark of their own.
    for (const { at, s } of cuts) if (!attached.has(s) && hasWords(base.slice(...s.base))) spans.push({ a: at, b: at, by: new Set([s]) });
    spans.sort((x, y) => x.a - y.a || x.b - y.b);
    // One edit's paragraphs stay together (a paragraph split by an inserted blank line, or several inserted ones).
    const joined: typeof spans = [];
    for (const span of spans) {
      const last = joined.at(-1);
      if (last && [...span.by].some((s) => last.by.has(s))) {
        last.b = Math.max(last.b, span.b);
        for (const s of span.by) last.by.add(s);
      } else joined.push(span);
    }
    let at = 0;
    const gap = (to: number) => {
      const lines = origin.slice(at, to).filter((n) => n >= 0);
      if (lines.length) out.push({ kind: "base", base: [lines[0]!, lines.at(-1)! + 1] });
    };
    for (const span of joined) {
      gap(span.a);
      out.push(piece(span.a, span.b, [...span.by]));
      at = Math.max(at, span.b);
    }
    gap(merged.length);
    merged = [];
    origin = [];
    owner = [];
    first = new Map();
    cuts = [];
  };
  for (const s of segments) {
    if (s.kind === "conflict") {
      flush();
      out.push(s);
    } else if (s.kind === "base") {
      for (let i = s.base[0]; i < s.base[1]; i++) {
        merged.push(base[i]!);
        origin.push(i);
        owner.push(undefined);
      }
    } else {
      if (!s.lines.some((l) => l.trim())) cuts.push({ at: merged.length, s });
      first.set(s, merged.length);
      for (const l of s.lines) {
        merged.push(l);
        origin.push(-1);
        owner.push(s);
      }
    }
  }
  flush();
  return out;
}

/** The whole sections in the unchanged run [start, end), in the document's words; whole articles where there is none. */
export function unchangedLabel(base: string[], start: number, end: number, structure?: DocDef["structure"]): string {
  const { top, sub } = unitWords(structure);
  // A section runs to the next heading of either level, an article to the next article.
  for (const [word, mark, bound] of [
    [sub, "### ", HEADING_LINE],
    [top, "## ", /^## /],
  ] as const) {
    const marks = base.flatMap((l, i) => (bound.test(l) ? [i] : []));
    // The blank lines after a section's last one are not part of it: the run may stop before them.
    const endOf = (k: number) => {
      let at = marks[k + 1] ?? base.length;
      while (!base[at - 1]!.trim()) at--;
      return at;
    };
    const n = marks.filter((at, k) => base[at]!.startsWith(mark) && at >= start && endOf(k) <= end).length;
    if (n) return `${n} unchanged ${n === 1 ? word : pluralWord(word)}`;
  }
  return "unchanged text";
}

/** The first line a change adds where it takes no words out, if that line is a heading: the change brings a section of its own. */
export function ownHeading(base: string[], h: Hunk): string | undefined {
  if (hasWords(base.slice(h.baseStart, h.baseEnd))) return undefined;
  const first = h.segments.flatMap((s) => (s.kind === "edit" ? s.lines : [])).find((l) => l.trim() !== "");
  return first !== undefined && HEADING_LINE.test(first) ? first : undefined;
}

/** A change that moves no words and no paragraph break: a blank line beside one already there. */
function drawsNothing(base: string[], h: Hunk): boolean {
  const old = base.slice(h.baseStart, h.baseEnd);
  if (!h.segments.every((s) => s.kind === "edit")) return false;
  const added = h.segments.flatMap((s) => s.lines);
  if (hasWords(old) || hasWords(added)) return false;
  const around = (lines: string[]) =>
    [base[h.baseStart - 1] ?? "", ...lines, base[h.baseEnd] ?? ""]
      .map((l) => (l.trim() ? l : ""))
      .filter((l, i, all) => l !== "" || all[i - 1] !== "")
      .join("\n");
  return around(old) === around(added);
}

/** A line that can share a paragraph with the one beside it. */
const isSentence = (l: string | undefined): boolean => !!l?.trim() && !HEADING_LINE.test(l);

/** The adopted paragraph a change adds a sentence to: stored with no blank line between, it is drawn inside that paragraph. */
function addsTo(base: string[], s: Segment): [number, number] | null {
  if (s.kind !== "edit" || s.lines.length <= s.base[1] - s.base[0]) return null;
  const [start, end] = s.base;
  const first = s.lines[0]!;
  if (start < end) {
    const para = paragraphAt(base, start);
    return para && end <= para[1] && isSentence(first) ? para : null;
  }
  const last = s.lines.at(-1)!;
  if (isSentence(first) && !startsBlock(first, base[start - 1])) {
    const before = paragraphAt(base, start - 1);
    if (before) return before;
  }
  return isSentence(last) && isSentence(base[start]) && !startsBlock(base[start]!, last) ? paragraphAt(base, start) : null;
}

/** The adopted paragraph a change is drawn inside: one it adds a sentence to, parts in two, or rewrites or strikes only some sentences of. */
function paragraphOf(base: string[], s: Segment): [number, number] | null {
  const adds = addsTo(base, s);
  // A blank line put between two of its sentences parts it: drawn inside it, with the sign for the break.
  if (!adds && s.kind === "edit" && s.base[0] === s.base[1] && !hasWords(s.lines)) {
    const around = paragraphAt(base, s.base[0]);
    return around && around[0] < s.base[0] ? around : null;
  }
  if (adds || s.kind !== "edit" || s.base[0] === s.base[1] || s.lines.some((l) => HEADING_LINE.test(l))) return adds;
  const [start, end] = [s.base[0], struckEnd(base, s)];
  const para = paragraphAt(base, start);
  return para && end <= para[1] && end - start < para[1] - para[0] ? para : null;
}

/** Whether a change lies inside a paragraph: at either edge, an insertion does only by adding to it. */
function within(base: string[], s: Segment, [from, to]: [number, number]): boolean {
  const [start, end] = [s.base[0], struckEnd(base, s)];
  if (start < from || end > to) return false;
  return start < end || (start > from && start < to) || addsTo(base, s)?.[0] === from;
}

/** The paragraph a change is drawn whole inside, with every other change to it; null where it replaces the paragraph whole or lies in none. */
export function continuedParagraph(base: string[], segments: Segment[], h: Hunk): [number, number] | null {
  const para = h.segments.map((s) => paragraphOf(base, s)).find((p) => p !== null);
  if (!para || !h.segments.every((s) => s.kind === "edit" && within(base, s, para))) return null;
  const [from, to] = para;
  const elsewhere = segments.some((s) => s.kind !== "base" && !h.segments.includes(s) && s.base[0] < to && s.base[1] > from);
  return elsewhere ? null : para;
}

/**
 * For each change, the adopted paragraph printed beside it to show where it goes: only for an insertion drawn in no paragraph of its own.
 * None where another change already draws that paragraph, and one that two insertions share is printed once.
 */
export function insertionContexts(base: string[], segments: Segment[], hunks: Hunk[], proposed: boolean): Array<[number, number] | null> {
  const given = new Set<number>();
  return hunks.map((h) => {
    if (h.baseStart !== h.baseEnd || !h.segments.every((s) => s.kind === "edit") || continuedParagraph(base, segments, h)) return null;
    // In proposed wording nothing is marked: the old paragraph above a new section would read as part of what is proposed.
    if (proposed && ownHeading(base, h)) return null;
    const near = insertionContext(base, h.baseStart);
    if (!near || given.has(near[0])) return null;
    const drawn = (s: Segment) => (s.base[0] < near[1] && s.base[1] > near[0]) || within(base, s, near);
    if (segments.some((s) => s.kind !== "base" && !h.segments.includes(s) && drawn(s))) return null;
    given.add(near[0]);
    return near;
  });
}

/** `groupHunks`, with the changes drawn inside one paragraph gathered into one, and changes that show nothing left out. */
export function joinedHunks(base: string[], segments: Segment[]): Hunk[] {
  const hunks = groupHunks(segments).filter((h) => !drawsNothing(base, h));
  const gained = hunks.flatMap((h) => h.segments.flatMap((s) => (s.kind === "edit" ? [paragraphOf(base, s)] : [])));
  for (const para of gained) {
    if (!para) continue;
    const [from, to] = para;
    const inside = (h: Hunk) => h.segments.every((s) => s.kind === "edit" && within(base, s, para));
    const touching = hunks.filter((h) => inside(h) || h.segments.some((s) => s.base[0] < to && s.base[1] > from));
    if (touching.length > 1 && touching.every(inside))
      hunks.splice(hunks.indexOf(touching[0]!), touching.length, {
        segments: touching.flatMap((h) => h.segments),
        baseStart: touching[0]!.baseStart,
        baseEnd: touching.at(-1)!.baseEnd,
      });
  }
  return hunks;
}

export type RunChunk =
  | { kind: "adopted"; line: number }
  | { kind: "added"; segment: Applied; index: number; text: string }
  | { kind: "diff"; segment: Applied; parts: DiffPart[] };
export type RunBlock = { level: 0 | 2 | 3; chunks: RunChunk[] };

/** The adopted paragraph `[from, to)` and what `edits` do to it, broken where the stored lines would be. */
export function continuedBlocks(
  base: string[],
  [from, to]: [number, number],
  edits: Applied[],
  proposals?: ReadonlyMap<string, readonly Edit[]>,
): RunBlock[] {
  const out: RunBlock[] = [];
  let open = false; // whether the next line may run on in the last block
  const push = (chunk: RunChunk, line: string, level: RunBlock["level"] = 0) => {
    if (open && !level && !startsBlock(line)) out.at(-1)!.chunks.push(chunk);
    else out.push({ level, chunks: [chunk] });
    open = !level && !MD_BLOCK.test(line);
  };
  // Whether adopted sentences stay in this paragraph on either side of a change: a blank line it adds then breaks the paragraph.
  const kept = (a: number, b: number) =>
    Array.from({ length: b - a }, (_, k) => a + k).some((n) => !edits.some((e) => e.base[0] <= n && n < e.base[1]));
  const splits = (s: Applied): Beside => ({ before: kept(from, s.base[0]), after: kept(s.base[1], to) });
  let at = from;
  const adopt = (end: number) => {
    for (; at < end; at++) push({ kind: "adopted", line: at }, base[at]!);
  };
  for (const segment of edits) {
    const [start, end] = segment.base;
    adopt(start);
    at = end;
    if (start === end) {
      segment.lines.forEach((line, index) => {
        if (!line.trim()) {
          const { before, after } = splits(segment);
          if (open && before && after) push({ kind: "added", segment, index, text: BREAK }, BREAK);
          open = false;
        } else push({ kind: "added", segment, index, text: line.replace(HEADING, "") }, line, levelOf(line));
      });
      continue;
    }
    const first = segment.lines[0];
    const last = segment.lines.at(-1);
    if (first !== undefined && !first.trim()) open = false;
    editBlocks(base.slice(start, end), segment, true, splits(segment), proposals)
      .flatMap((b) => (b.level ? [b] : paragraphsOf(b.parts)))
      .forEach((b, k) => {
        if (k) open = false;
        push({ kind: "diff", segment, parts: b.parts }, k ? "" : (first ?? ""), b.level);
      });
    if (last !== undefined && (!last.trim() || MD_BLOCK.test(last))) open = false;
  }
  adopt(to);
  return out;
}

/** The article and section headings above a change that starts partway into them, numbered as earlier changes leave them. */
export function hunkContext(base: string[], segments: Segment[], h: Hunk): string[] {
  // A heading that only renumbers is identified by "Renumbered (was …)" beneath it, not by the article and section it already belongs to.
  if (renumberedFrom(base, h).length) return [];
  const start = contentStart(base, h);
  // Words added with a heading of their own do not stand under the section (or article) before them.
  const added = ownHeading(base, h);
  if (added?.startsWith("## ")) return [];
  return proposedHeadingContext(base, segments, start).filter(
    (line) =>
      !(added?.startsWith("### ") && line.startsWith("### ")) &&
      (h.baseStart === h.baseEnd || (!base[start]?.startsWith("## ") && !(base[start]?.startsWith("### ") && line.startsWith("### ")))),
  );
}

/** A change as the proposed wording prints it: the lines it leaves, and whether words were removed leaving none. */
export function proposedWording(base: string[], h: Hunk, proposalView: boolean): { insertion: boolean; lines: string[]; removed: boolean } {
  const added = h.segments.flatMap((s) => (s.kind === "edit" ? s.lines : []));
  // An added blank line is not an insertion but a paragraph break: the paragraph is drawn whole, as the two it becomes.
  const insertion = proposalView && h.baseStart === h.baseEnd && h.segments.every((s) => s.kind === "edit") && hasWords(added);
  const lines = insertion ? added : proposedPassage(base, [h.baseStart, h.baseEnd], [], h.segments);
  return { insertion, lines, removed: !hasWords(lines) && h.segments.some((s) => hasWords(base.slice(...s.base))) };
}

export function proposedHunks(base: string[], segments: Segment[]): Hunk[] {
  const result: Hunk[] = [];
  for (const hunk of joinedHunks(base, segments)) {
    const previous = result.at(-1);
    const paragraph = paragraphAt(base, hunk.baseStart) ?? continuedParagraph(base, segments, hunk);
    if (
      previous &&
      paragraph &&
      previous.baseEnd <= hunk.baseStart &&
      previous.baseEnd > paragraph[0] &&
      previous.baseEnd <= paragraph[1]
    ) {
      previous.segments.push(...hunk.segments);
      previous.baseEnd = hunk.baseEnd;
    } else result.push(hunk);
  }
  return result;
}

export type BlankPart = { text: string } | { blank: string; owners?: string[] };

const textOf = (tokens: BlankPart[]): string => tokens.map((t) => ("text" in t ? t.text : "_")).join("");

/** The struck or added run `parts[i]` with its outer spaces set outside its highlight, so it does not butt against the word beside it.
 *  A run of spaces alone stays whole. A struck run keeps a space that would otherwise be left standing before a full stop, or after "(", once the struck words are passed over. */
export function peeled(parts: { change: string; tokens: BlankPart[] }[], i: number): [lead: string, run: BlankPart[], tail: string] {
  const { change, tokens } = parts[i]!;
  const struck = change === "del";
  const before = textOf(parts[i - 1]?.tokens ?? []);
  const after = textOf(parts[i + 1]?.tokens ?? []);
  const run = tokens.map((t) => ({ ...t }));
  if (run.every((t) => "text" in t && t.text.trim() === "")) return ["", run, ""];
  const first = run[0]!;
  const last = run[run.length - 1]!;
  let lead = "";
  let tail = "";
  if ("text" in first && !(struck && /^\S/.test(after))) {
    lead = /^\s*/.exec(first.text)![0];
    first.text = first.text.slice(lead.length);
  }
  if ("text" in last && !(struck && /\S$/.test(before))) {
    tail = /\s*$/.exec(last.text)![0];
    last.text = last.text.slice(0, last.text.length - tail.length);
  }
  return [lead, run, tail];
}

/** Split a line on `[[name]]` markers for chip rendering. */
export function lineParts(line: string, owners?: string[][]): BlankPart[] {
  const parts: BlankPart[] = [];
  const re = new RegExp(BLANK_SRC, "g");
  let last = 0,
    occurrence = 0;
  for (const m of line.matchAll(re)) {
    if (m.index! > last) parts.push({ text: line.slice(last, m.index) });
    parts.push({ blank: m[1]!, ...(owners && { owners: owners[occurrence++]! }) });
    last = m.index! + m[0].length;
  }
  if (last < line.length) parts.push({ text: line.slice(last) });
  if (!parts.length) parts.push({ text: line });
  return parts;
}

/** What an unfilled blank reads as: its label, never its name. The editor files a blank with no label under its name. */
export const blankWords = (name: string, def?: BlankDef): string => {
  const label = def?.label.trim();
  return label && label !== name ? label : "to be chosen";
};

/** A line for plain text: each blank as the value `words` gives it, else its words in brackets. */
export const plainBlanks = (line: string, words: (name: string) => string | undefined, defs: Record<string, BlankDef> = {}): string =>
  line.replace(
    new RegExp(BLANK_SRC, "g"),
    (_m, name: string) => words(name) ?? `[${blankWords(name, Object.hasOwn(defs, name) ? defs[name] : undefined)}]`,
  );

/** `owners` are the proposals that made a change, where a line holds more than one's (`composedLine`). */
export type DiffPart = { change: "same" | "del" | "ins"; tokens: BlankPart[]; owners?: string[] };
export type OwnedPart = DiffPart & { owners: string[] };

/**
 * Word diff of two line lists in which every `[[name]]` marker stays one whole
 * `{ blank: name }` token. Each marker is swapped for an ASCII word-character
 * placeholder (one token to `wordDiff`), then mapped back after the diff.
 */
export function diffWithBlanks(oldLines: string[], newLines: string[]): DiffPart[] {
  const oldText = oldLines.join("\n");
  const newText = newLines.join("\n");
  let tag = "QQBLANK";
  while (oldText.includes(tag) || newText.includes(tag)) tag += "Q"; // never collides with rule text
  const names: string[] = [];
  const marker = new RegExp(BLANK_SRC, "g");
  const swap = (text: string) =>
    text.replace(marker, (_m, name: string) => {
      let i = names.indexOf(name);
      if (i < 0) i = names.push(name) - 1;
      return `${tag}${i}${tag}`;
    });
  const back = new RegExp(`${tag}(\\d+)${tag}`, "g");
  return wordDiff(swap(oldText), swap(newText)).map((p) => {
    const tokens: BlankPart[] = [];
    let last = 0;
    for (const m of p.value.matchAll(back)) {
      if (m.index! > last) tokens.push({ text: p.value.slice(last, m.index) });
      tokens.push({ blank: names[Number(m[1])]! });
      last = m.index! + m[0].length;
    }
    if (last < p.value.length) tokens.push({ text: p.value.slice(last) });
    return { change: p.added ? "ins" : p.removed ? "del" : "same", tokens };
  });
}

/**
 * Display only: where too little of a sentence is left standing, the word diff reads as confetti, so the sentence is redrawn: the old
 * wording struck, then the new added, between whatever three words or more it keeps at its start and at its end. Too little: more than half
 * of it changed, under half of its old words kept, or three or more places changed with two-thirds of the old words or less kept.
 * It needs words struck and added. Otherwise the sentence keeps its word-level marks, as does one that keeps three words or more in one
 * run at its very start or end, however much of the rest changed. Notices keep `diffWithBlanks`.
 */
export function sentenceDiff(oldLines: string[], newLines: string[]): DiffPart[] {
  return drawSentences(oldLines, newLines).parts;
}

/** `sentenceDiff`, and whether it redrew any sentence. */
function drawSentences(oldLines: string[], newLines: string[]): { parts: DiffPart[]; redrawn: boolean } {
  type Atom = { change: DiffPart["change"]; token: BlankPart; ends: boolean };
  const atoms: Atom[] = [];
  for (const part of diffWithBlanks(oldLines, newLines)) {
    for (const token of part.tokens) {
      if ("blank" in token) atoms.push({ change: part.change, token, ends: false });
      else
        // A sentence ends at its terminator plus whitespace, or at a line break.
        for (const piece of token.text.match(/[^]*?(?:[.?!]["”’)]*\s+|\n)|[^]+/g) ?? [])
          atoms.push({ change: part.change, token: { text: piece }, ends: /(?:[.?!]["”’)]*\s+|\n)$/.test(piece) });
    }
  }
  const size = (a: Atom) => ("text" in a.token ? a.token.text.length : 1);
  const out: DiffPart[] = [];
  const push = (change: DiffPart["change"], token: BlankPart) => {
    const last = out[out.length - 1];
    if (last?.change === change) last.tokens.push(token);
    else out.push({ change, tokens: [token] });
  };
  let group: Atom[] = [];
  let redrawn = false;
  // The words left unchanged are one run, of three or more, with nothing changed before it or nothing changed after it.
  const keepsAnEnd = () => {
    const same = group.flatMap((a, i) => (a.change === "same" && wordCount(a.token) ? [i] : []));
    const [first, last] = [same[0], same.at(-1)];
    if (first === undefined || last === undefined) return false;
    const changed = (atoms: Atom[]) => atoms.some((a) => a.change !== "same");
    return (
      same.reduce((n, i) => n + wordCount(group[i]!.token), 0) >= 3 &&
      !changed(group.slice(first, last)) &&
      (!changed(group.slice(0, first)) || !changed(group.slice(last)))
    );
  };
  const asPart = (a: Atom): DiffPart => ({ change: a.change, tokens: [a.token] });
  const words = (atoms: Atom[]) => atoms.reduce((n, a) => n + wordCount(a.token), 0);
  // Under half of the old words stay, or three or more places change and two-thirds of them or less stay. A struck run and the added run
  // beside it are one place, and the space between two changes does not part them.
  const fewStand = () => {
    const kept = words(group.filter((a) => a.change === "same"));
    const old = kept + words(group.filter((a) => a.change === "del"));
    const solid = group.filter((a) => a.change !== "same" || !("text" in a.token) || a.token.text.trim() !== "");
    const places = solid.filter((a, i) => a.change !== "same" && (i === 0 || solid[i - 1]!.change === "same")).length;
    return old > 0 && (2 * kept < old || (places >= 3 && 3 * kept <= 2 * old));
  };
  /** The old wording struck, then the new added; unchanged words inside stay in both. A start or end of three words or more is not redrawn. */
  const redraw = () => {
    const first = group.findIndex((a) => a.change !== "same");
    const after = group.findLastIndex((a) => a.change !== "same") + 1;
    const from = words(group.slice(0, first)) >= 3 ? first : 0;
    const to = words(group.slice(after)) >= 3 ? after : group.length;
    const middle = group.slice(from, to);
    for (const a of group.slice(0, from)) push("same", a.token);
    for (const a of middle) if (a.change !== "ins") push("del", a.token);
    for (const a of middle) if (a.change !== "del") push("ins", a.token);
    for (const a of group.slice(to)) push("same", a.token);
  };
  const flush = () => {
    const changed = group.filter((a) => a.change !== "same").reduce((n, a) => n + size(a), 0);
    const total = group.reduce((n, a) => n + size(a) * (a.change === "same" ? 2 : 1), 0);
    const mixed = group.some((a) => a.change === "del") && group.some((a) => a.change === "ins");
    if (mixed && !keepsAnEnd() && (changed * 2 > total || fewStand())) {
      redraw();
      redrawn = true;
    } else for (const p of gathered(group.map(asPart))) for (const t of p.tokens) push(p.change, t);
    group = [];
  };
  // A changed sentence whose own last word or mark changed has no terminator-plus-space inside one part; it ends where each changed side
  // ends in a terminator and unchanged text then starts with a space.
  const stops = (side: Atom | undefined) => !side || ("text" in side.token && /[.?!]["”’)]*$/.test(side.token.text));
  const lastOf = (change: "del" | "ins") => group.findLast((a) => a.change === change);
  // A paragraph break added inside an old sentence does not end it: drawn whole, the old one is struck before both new paragraphs.
  const splits = (a: Atom) => {
    const old = a.change === "ins" && "text" in a.token && /\n\s*\n\s*$/.test(a.token.text) && group.findLast((g) => g.change !== "ins");
    return !!old && "text" in old.token && !/(?:[.?!]["”’)]*\s*|\n)$/.test(old.token.text);
  };
  for (const a of atoms) {
    if (
      a.change === "same" &&
      "text" in a.token &&
      /^\s/.test(a.token.text) &&
      group.some((g) => g.change !== "same") &&
      stops(lastOf("del")) &&
      stops(lastOf("ins"))
    )
      flush();
    group.push(a);
    if (a.ends && !splits(a)) flush();
  }
  flush();
  return { parts: out, redrawn };
}

/** One adopted line with every side's word changes on it, for sides that do not collide, each change credited to who made it. */
function ownedWords(base: string, sides: ReadonlyArray<{ id: string; line: string }>): OwnedPart[] {
  // shortcut: tokens() cuts a `[[two words]]` marker, so a change inside one draws as text; keep markers whole if names with spaces appear.
  const words = wordTokens(base);
  const changes = new Map<string, { edit: Edit; owners: string[] }>();
  for (const { id, line } of sides) {
    for (const edit of editsOf(words, wordTokens(line))) {
      const key = JSON.stringify(edit);
      const change = changes.get(key);
      if (change) change.owners.push(id);
      else changes.set(key, { edit, owners: [id] });
    }
  }
  const out: OwnedPart[] = [];
  const push = (change: OwnedPart["change"], run: string[], owners: string[]) => {
    if (run.length) out.push({ change, tokens: lineParts(run.join("")), owners });
  };
  let pos = 0;
  for (const { edit, owners } of [...changes.values()].sort((a, b) => a.edit[0] - b.edit[0] || a.edit[1] - b.edit[1])) {
    const [i1, i2, rep] = edit;
    push("same", words.slice(pos, i1), []);
    push("del", words.slice(Math.max(pos, i1), i2), owners);
    push("ins", rep, owners);
    pos = Math.max(pos, i2);
  }
  push("same", words.slice(pos), []);
  return gathered(out, (a, b) => a.owners.join() === b.owners.join());
}

/** A line several proposals compose. `sides` is each one's own wording of it, given where the line is redrawn. */
export type ComposedLine = { parts: OwnedPart[]; sides?: Array<{ id: string; line: string }> };

/**
 * Line `k` of a composed edit, as `line` (adopted) became, with each change credited to who made it. Too much changed to read by word
 * marks, it is redrawn as one sentence credited to all of them, and what each made of it alone is given beside it.
 */
export function composedLine(line: string, edit: Applied, k: number, proposals: ReadonlyMap<string, readonly Edit[]>): ComposedLine {
  const n = edit.base[0] + k;
  const old = plainLine(line);
  const sides = edit.from.map((id) => {
    const own = proposals.get(id)?.find(([i1, i2]) => i1 <= n && n < i2);
    return { id, line: plainLine(own ? own[2][n - own[0]]! : line) };
  });
  const changed = sides.filter((side) => side.line !== old);
  const merged = plainLine(edit.lines[k]!);
  const drawn = drawSentences([old], [merged]);
  if (!drawn.redrawn) {
    // The merge can place a change where a word diff of one side alone would not, and the two sides' marks then add words twice.
    const parts = ownedWords(old, sides);
    const reads = (without: "del" | "ins") =>
      parts
        .filter((p) => p.change !== without)
        .flatMap((p) => p.tokens)
        .map((t) => ("blank" in t ? `[[${t.blank}]]` : t.text))
        .join("");
    if (reads("del") === merged && reads("ins") === old) return { parts };
  }
  const owners = changed.map((side) => side.id);
  return {
    parts: drawn.parts.map((p) => ({ ...p, owners: p.change === "same" ? [] : owners })),
    ...(changed.length > 1 && { sides: changed }),
  };
}

/** `composedLine` for each line of a composed edit of `old`; null for one drawn otherwise (a blank line in it, or a heading's level changed). */
export function composedLines(old: string[], edit: Applied, proposals: ReadonlyMap<string, readonly Edit[]>): ComposedLine[] | null {
  const other =
    old.length !== edit.lines.length || old.some((l, k) => !l.trim() || !edit.lines[k]!.trim() || levelOf(l) !== levelOf(edit.lines[k]!));
  return !edit.composed || other ? null : old.map((line, k) => composedLine(line, edit, k, proposals));
}

/**
 * For each part, who to name after it, or null. A changed place is the struck and added parts of the same owners with only spaces
 * between them, and they are named once, after its last part.
 */
export function creditedAfter(parts: readonly DiffPart[]): Array<string[] | null> {
  const blank = (p: DiffPart) => p.tokens.every((t) => "text" in t && !t.text.trim());
  return parts.map((p, i) => {
    // A run of spaces alone is drawn as nothing, so it is no place of its own.
    if (p.change === "same" || !p.owners?.length || blank(p)) return null;
    let j = i + 1;
    while (j < parts.length && blank(parts[j]!)) j++;
    const next = parts[j];
    return next && next.change !== "same" && next.owners?.join() === p.owners.join() ? null : p.owners;
  });
}

/** How many words a piece of a redline holds; a blank stands for one. */
const wordCount = (t: BlankPart): number => ("text" in t ? (t.text.match(/[\p{L}\p{N}]+(?:['’.,-][\p{L}\p{N}]+)*/gu)?.length ?? 0) : 1);

/** The sign for a paragraph break: a blank line has no words to strike or underline. */
export const BREAK = "¶";
/** Whether an adopted sentence that stays runs on into the first line of a change, or on from its last. */
type Beside = { before: boolean; after: boolean };

/** `Beside` for the change of `lines[start, end)`: a heading, a blank line, a list item or a bullet runs on into nothing. */
export const besideOf = (lines: string[], [start, end]: readonly [number, number]): Beside => ({
  before: isSentence(lines[start - 1]) && !MD_BLOCK.test(lines[start - 1]!),
  after: isSentence(lines[end]) && !startsBlock(lines[end]!),
});

/**
 * `sentenceDiff`, with `BREAK` where the change puts a paragraph break between words that stay and stood in one paragraph (added), or takes
 * out the one between words that stood in two (struck). A paragraph new or struck as a whole, a list item and a heading are seen without it.
 */
export function markedDiff(oldLines: string[], newLines: string[], beside: Beside = { before: false, after: false }): DiffPart[] {
  const parts = sentenceDiff(oldLines, newLines);
  if ([...oldLines, ...newLines].some((l) => HEADING_LINE.test(l))) return parts;
  const pieces = parts.flatMap(({ change, tokens }) =>
    tokens.flatMap((token) =>
      ("text" in token ? (token.text.match(/\n|[^\n]+/g) ?? []).map((text) => ({ text })) : [token]).map((t: BlankPart) => ({
        change,
        token: t,
      })),
    ),
  );
  const hasWord = (t: BlankPart) => !("text" in t) || t.text.trim() !== "";
  // One side's paragraph breaks: `pos` is the piece that is the blank line, `after` the last piece with words before it (-1: none).
  const breaksOf = (lines: string[], other: "del" | "ins"): Array<{ pos: number; after: number }> => {
    const found: Array<{ pos: number; after: number }> = [];
    let after = -1;
    let line = 0;
    const blankAt = (pos: number) => {
      const next = lines.slice(line).find((l) => l.trim());
      const before = lines.slice(0, line).findLast((l) => l.trim());
      if (!lines[line]?.trim() && found.at(-1)?.after !== after && !startsBlock(next ?? "", before)) found.push({ pos, after });
    };
    pieces.forEach(({ change, token }, i) => {
      if (change === other) return;
      if ("text" in token && token.text === "\n") {
        blankAt(i);
        line++;
      } else if (hasWord(token)) after = i;
    });
    if (lines.length) blankAt(pieces.length - 0.5); // an empty last line has no newline of its own
    return found;
  };
  const [was, now] = [breaksOf(oldLines, "ins"), breaksOf(newLines, "del")];
  const stay = pieces.flatMap((p, i) => (p.change === "same" && hasWord(p.token) ? [i] : []));
  const ends = [...(beside.before ? [-1] : []), ...stay, ...(beside.after ? [pieces.length] : [])];
  const marks = new Map<number, "del" | "ins">();
  ends.slice(1).forEach((to, k) => {
    const [struck, added] = [was, now].map((side) => side.filter(({ pos }) => pos > ends[k]! && pos < to)) as [typeof was, typeof now];
    if (!struck.length) for (const { after } of added) marks.set(after, "ins");
    if (!added.length) for (const { after } of struck) marks.set(after, "del");
  });
  if (!marks.size) return parts;
  const out: DiffPart[] = [];
  const push = (change: DiffPart["change"], token: BlankPart) => {
    const last = out.at(-1);
    if (last?.change === change) last.tokens.push(token);
    else out.push({ change, tokens: [token] });
  };
  if (marks.has(-1)) push(marks.get(-1)!, { text: BREAK });
  pieces.forEach((p, i) => {
    push(p.change, p.token);
    if (marks.has(i)) push(marks.get(i)!, { text: ` ${BREAK}` });
  });
  return out;
}

/**
 * Display only: changes with nothing but spaces between them are one change, so "to vote as" → "members when they" reads as the old words
 * struck and then the new ones, not word by word in turn. `together` keeps changes with different owners apart.
 */
export function gathered<T extends DiffPart>(parts: T[], together: (a: T, b: T) => boolean = () => true): T[] {
  const spaces = (p: T) => p.change === "same" && p.tokens.every((t) => "text" in t && !t.text.trim());
  const out: T[] = [];
  for (let i = 0, end = 0; i < parts.length; i = end) {
    const first = parts[i]!;
    end = i + 1;
    if (first.change !== "same")
      for (let j = end; j < parts.length; j++) {
        if (parts[j]!.change !== "same" && together(first, parts[j]!)) end = j + 1;
        else if (!spaces(parts[j]!)) break;
      }
    const run = parts.slice(i, end);
    const both = run.some((p) => p.change === "del") && run.some((p) => p.change === "ins");
    if (!both || !run.some((p) => p.change === "same")) out.push(...run);
    else
      for (const [change, other] of [
        ["del", "ins"],
        ["ins", "del"],
      ] as const)
        out.push({ ...first, change, tokens: run.filter((p) => p.change !== other).flatMap((p) => p.tokens) });
  }
  return out;
}

/** Display only (apply after `sentenceDiff`): a struck run followed straight away by an added one gets a real space between them, so copied or read-out text is not "fourthree".
 *  Added punctuation belongs to the word before it and gets none: a space both runs end in follows them once ("home and, a", not "home and , a").
 *  Not so after a struck sentence, which ends in its own full stop: "given. , signed", not "given., signed". */
export function separated(parts: DiffPart[]): DiffPart[] {
  const space: DiffPart = { change: "same", tokens: [{ text: " " }] };
  const trimmed = ({ tokens, ...part }: DiffPart): DiffPart => ({
    ...part,
    tokens: tokens.map((t, i) => (i === tokens.length - 1 && "text" in t ? { text: t.text.slice(0, -1) } : t)),
  });
  const out: DiffPart[] = [];
  for (let i = 0; i < parts.length; i++) {
    const [p, next] = [parts[i]!, parts[i + 1]];
    if (p.change !== "del" || next?.change !== "ins") out.push(p);
    else if (!/^[.,;:!?)”’]/.test(textOf(next.tokens)) || /[\p{L}\p{N}][^]*[.?!]["”’)]*\s*$/u.test(textOf(p.tokens))) out.push(p, space);
    else {
      const both = / $/.test(textOf(p.tokens)) && / $/.test(textOf(next.tokens));
      out.push(...(both ? [trimmed(p), trimmed(next), space] : [p, next]));
      i++;
    }
  }
  return out;
}

/** The sentences (lines) of a passage that differ, one redline each; where the count or a paragraph break changes, one for the run. */
export function changedSentences(oldLines: string[], newLines: string[]): DiffPart[][] {
  return editsOf(oldLines, newLines)
    .flatMap(([start, end, rep]) => {
      const old = oldLines.slice(start, end);
      const beside = besideOf(oldLines, [start, end]);
      // A break alone is shown between the sentences it parts or joins.
      if (!hasWords(old) && !hasWords(rep) && beside.before && beside.after) {
        const [before, after] = [oldLines[start - 1]!, oldLines[end]!];
        return [markedDiff([before, ...old, after], [before, ...rep, after])];
      }
      return old.length === rep.length && old.every((line, i) => !line.trim() === !rep[i]!.trim())
        ? old.map((line, i) => separated(sentenceDiff([line], [rep[i]!])))
        : [separated(markedDiff(old, rep, beside))];
    })
    .filter((parts) => parts.some((p) => p.change !== "same" && p.tokens.some((t) => "blank" in t || t.text.trim() !== "")));
}

const words = (line: string): Set<string> => new Set(line.toLowerCase().match(/[\p{L}\p{N}]+/gu));

/** Adopted sentences a change strikes without putting anything in their place; where sentences are reworded too, the most alike are those reworded. */
export function struckSentences(base: string[], segments: Segment[]): string[] {
  const sentences = (lines: string[]) => lines.filter((l) => l.trim() !== "" && !/^#{2,3} /.test(l));
  return segments.flatMap((s) => {
    if (s.kind !== "edit") return [];
    const before = base.slice(...s.base);
    return editsOf(before, s.lines).flatMap(([start, end, rep]) => {
      const old = sentences(before.slice(start, end));
      for (const line of sentences(rep)) {
        const shared = old.map((o) => [...words(o)].filter((w) => words(line).has(w)).length);
        if (old.length > 0) old.splice(shared.indexOf(Math.max(...shared)), 1);
      }
      return old;
    });
  });
}

/** `line` is the first old line the block draws, undefined where all of it is added. */
export type PassageBlock = { level: 0 | 2 | 3; parts: DiffPart[]; line?: number };

const HEADING = /^(#{2,3}) /;
const levelOf = (line: string): 0 | 2 | 3 => {
  const m = HEADING.exec(line);
  return m ? (m[1]!.length === 2 ? 2 : 3) : 0;
};

/**
 * Which new line each old one became, in order, as [old, new] indexes; a line only one side has stands alone. Where a run of changed
 * lines keeps its count they pair in turn; where it does not, the lines sharing most words pair (never a heading with a sentence).
 */
function alignedLines(o: string[], n: string[]): Array<[number | undefined, number | undefined]> {
  const out: Array<[number | undefined, number | undefined]> = [];
  let i = 0;
  let j = 0;
  const kept = (end: number) => {
    while (i < end) out.push([i++, j++]);
  };
  for (const [i1, i2, rep] of editsOf(o, n)) {
    kept(i1);
    const [r, c] = [i2 - i1, rep.length];
    if (r === c) kept(i2);
    else {
      const [a, b] = [o.slice(i1, i2).map(words), rep.map(words)];
      const score = (x: number, y: number): number => {
        const shared = [...a[x]!].filter((w) => b[y]!.has(w)).length;
        return !levelOf(o[i1 + x]!) === !levelOf(rep[y]!) && shared * 2 > Math.min(a[x]!.size, b[y]!.size) ? shared : 0;
      };
      const best = Array.from({ length: r + 1 }, () => new Array<number>(c + 1).fill(0));
      for (let x = r - 1; x >= 0; x--)
        for (let y = c - 1; y >= 0; y--)
          best[x]![y] = Math.max(best[x + 1]![y]!, best[x]![y + 1]!, score(x, y) && score(x, y) + best[x + 1]![y + 1]!);
      const [from, at] = [i, j];
      for (let x = 0, y = 0; x < r || y < c;) {
        if (x < r && y < c && score(x, y) && best[x]![y] === score(x, y) + best[x + 1]![y + 1]!) out.push([from + x++, at + y++]);
        else if (x < r && (y === c || best[x]![y] === best[x + 1]![y])) out.push([from + x++, undefined]);
        else out.push([undefined, at + y++]);
      }
      [i, j] = [i2, at + c];
    }
  }
  kept(o.length);
  while (j < n.length) out.push([undefined, j++]);
  return out;
}

/**
 * A changed passage that has a `## ` or `### ` line on either side, as one block per paragraph (with `joined`) or per non-blank line,
 * the heading marker removed (the level is kept for the caller to draw a heading). Lines are matched first (`alignedLines`): a line
 * left as it was is drawn once, a changed one as a word diff (level from the new line), an added or struck one where it falls.
 * Null when the passage has no such line: the caller draws one paragraph from `diffWithBlanks`.
 */
export function passageBlocks(
  oldLines: string[],
  newLines: string[],
  joined = true,
  /** The marks of a line changed in its place, where they are known (a composed line). */
  marks?: (line: number) => DiffPart[],
): PassageBlock[] | null {
  // Each line with words, and whether it runs on the line before: no blank line, heading or list marker between them.
  const filled = (lines: string[]) =>
    lines.flatMap((l, i) => {
      const before = lines[i - 1]?.trim() ? lines[i - 1]! : null;
      const runs = joined && before !== null && !levelOf(before) && !levelOf(l) && !startsBlock(l, before);
      return l.trim() ? [{ i, l, runs }] : [];
    });
  const before = filled(oldLines);
  const after = filled(newLines);
  const o = before.map((x) => x.l);
  const n = after.map((x) => x.l);
  if (![...o, ...n].some((l) => levelOf(l) > 0)) return null;
  const strip = (l: string) => l.replace(HEADING, "");
  const out: PassageBlock[] = [];
  // Each side's latest line in the last block: a line runs on only there.
  let lastOld: number | undefined;
  let lastNew: number | undefined;
  for (const [a, b] of alignedLines(o, n)) {
    const parts: DiffPart[] =
      a === undefined
        ? [{ change: "ins", tokens: lineParts(strip(n[b!]!)) }]
        : b === undefined
          ? [{ change: "del", tokens: lineParts(strip(o[a]!)) }]
          : marks && before[a]!.i === after[b]!.i
            ? marks(before[a]!.i)
            : sentenceDiff([strip(o[a]!)], [strip(n[b]!)]);
    const last = out.at(-1);
    const runs = b === undefined ? before[a!]!.runs && lastOld === a! - 1 : after[b]!.runs && lastNew === b - 1;
    if (runs && last && !last.level) last.parts.push({ change: "same", tokens: [{ text: " " }] }, ...parts);
    else {
      out.push({ level: levelOf(b === undefined ? o[a!]! : n[b]!), parts });
      lastOld = lastNew = undefined;
    }
    if (a !== undefined) out.at(-1)!.line ??= before[(lastOld = a)]!.i;
    if (b !== undefined) lastNew = b;
  }
  return out;
}

/**
 * One redline cut where the text has a blank line or starts a list item, bullet, quote or table row, so those do not run together.
 * A block's `line` counts from the first old line; one split in several stays with its first block, so no two claim it.
 */
export function paragraphsOf(parts: DiffPart[]): PassageBlock[] {
  const out: PassageBlock[] = [{ level: 0, parts: [] }];
  let newline = false;
  let blank = false;
  // Whether each side's own last piece ended its line: the other side's words may stand between a line and the blank one after it.
  let oldEnded = false;
  let newEnded = false;
  let alone = false; // the line being read is one nothing joins
  let oldLine = 0;
  for (const { change, tokens, owners } of parts)
    for (const token of tokens)
      for (const piece of "text" in token ? (token.text.match(/[^\n]*\n|[^\n]+/g) ?? []) : [null]) {
        const block = out[out.length - 1]!;
        // A newline on its own is a blank line only after that side's last one: a diff may cut a line's own newline off its words.
        if (piece === "\n") blank ||= (change !== "ins" && oldEnded) || (change !== "del" && newEnded);
        else if (
          block.parts.some((p) => p.tokens.some((t) => !("text" in t) || t.text.trim() !== "")) &&
          (blank || (newline && piece !== null && (alone || startsBlock(piece))))
        )
          out.push({ level: 0, parts: [] });
        if (piece !== "\n" && (newline || !block.parts.length)) alone = !!piece && MD_BLOCK.test(piece);
        if (piece !== "\n") blank = false;
        newline = !!piece?.endsWith("\n");
        if (change !== "ins") oldEnded = newline;
        if (change !== "del") newEnded = newline;
        const target = out[out.length - 1]!;
        if (change !== "ins") {
          if ((piece === null || piece.trim()) && out.every((b) => b.line !== oldLine)) target.line ??= oldLine;
          if (newline) oldLine++;
        }
        const into = target.parts;
        const last = into[into.length - 1];
        const t = piece === null ? token : { text: piece };
        if (last?.change === change && last.owners?.join() === owners?.join()) last.tokens.push(t);
        else into.push({ change, tokens: [t], ...(owners && { owners }) });
      }
  return out;
}

/** Keep marker ownership on the new text of a redline, even when one name occurs multiple times. */
export function editBlocks(
  old: string[],
  edit: Extract<Segment, { kind: "edit" }>,
  joined = false,
  beside?: Beside,
  proposals?: ReadonlyMap<string, readonly Edit[]>,
): PassageBlock[] {
  const composed = proposals && composedLines(old, edit, proposals);
  const credited = composed?.flatMap((line, k): DiffPart[] => [
    ...(k ? [{ change: "same" as const, tokens: [{ text: "\n" }] }] : []),
    ...line.parts,
  ]);
  const blocks = passageBlocks(old, edit.lines, joined, composed ? (k) => composed[k]!.parts : undefined) ?? [
    { level: 0, parts: credited ?? markedDiff(old, edit.lines, beside) },
  ];
  if (!edit.blankOwners) return blocks;
  const owners = edit.blankOwners.flat();
  let occurrence = 0;
  return blocks.map((block) => ({
    ...block,
    parts: block.parts.map((part) =>
      part.change === "del"
        ? part
        : {
            ...part,
            tokens: part.tokens.map((token) => ("blank" in token ? { ...token, owners: owners[occurrence++]! } : token)),
          },
    ),
  }));
}
