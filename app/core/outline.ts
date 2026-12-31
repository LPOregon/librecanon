// The Text screen's reading of a document: the blocks it draws, its table of contents, and
// which proposals touch which heading. Pure; no Svelte.
import { ITEM, MD_BLOCK } from "./edit/split";
import type { Edit } from "./merge/merge";
import { bodyStart } from "./redline";

/** A paragraph is a run of source sentence lines that flows as one `<p>`; `start` is the 0-based source line of its first sentence. */
export type TextBlock = { kind: "heading"; level: 2 | 3; text: string; line: number } | { kind: "para"; start: number; lines: string[] };

export type TocEntry = { line: number; text: string; sections: { line: number; text: string }[] };

export const HEADING = /^(#{2,3}) (.*)$/;

/** A source line as a reader sees it: a heading without its `##`/`###` markers. */
export const plainLine = (l: string): string => l.replace(HEADING, "$2");

/** Whether line `l`, below `before`, starts a paragraph: a list item, bullet, quote or table row does, and nothing joins one of the last three. */
export const startsBlock = (l: string, before = ""): boolean => ITEM.test(l) || MD_BLOCK.test(l) || MD_BLOCK.test(before);

/**
 * The blocks of `lines[from, to)`: `## `/`### ` lines become headings; each run of other non-blank lines is one flowing paragraph that
 * keeps its source lines (one sentence per line). A list item starts a paragraph of its own, and the sentences the importer split
 * off a long item follow it in that paragraph (the importer always blank-separates blocks). A bullet, quote or table row stands alone.
 * The `# ` title is skipped.
 */
export function blocksOf(lines: string[], from: number, to: number): TextBlock[] {
  const out: TextBlock[] = [];
  let para: Extract<TextBlock, { kind: "para" }> | null = null;
  for (let i = from; i < to; i++) {
    const l = lines[i]!;
    const m = HEADING.exec(l);
    if (m) {
      out.push({ kind: "heading", level: m[1]!.length === 2 ? 2 : 3, text: m[2]!, line: i });
      para = null;
    } else if (l.trim() === "" || l.startsWith("# ")) {
      para = null;
    } else {
      if (!para || startsBlock(l, lines[i - 1])) {
        para = { kind: "para", start: i, lines: [] };
        out.push(para);
      }
      para.lines.push(l);
    }
  }
  return out;
}

/** Front matter and the `# ` title are skipped. */
export const textBlocks = (lines: string[]): TextBlock[] => blocksOf(lines, bodyStart(lines), lines.length);

/** The `[start, end)` source lines of the whole paragraph that holds line `i`, whatever slice a screen draws; null outside any. */
export function paragraphAt(lines: string[], i: number): [number, number] | null {
  for (const b of textBlocks(lines))
    if (b.kind === "para" && i >= b.start && i < b.start + b.lines.length) return [b.start, b.start + b.lines.length];
  return null;
}

/** Articles (`## `) with their sections (`### `). A section before any article is an entry of its own. */
export function tocOf(blocks: TextBlock[]): TocEntry[] {
  const out: TocEntry[] = [];
  let article: TocEntry | null = null;
  for (const b of blocks) {
    if (b.kind !== "heading") continue;
    const entry: TocEntry = { line: b.line, text: b.text, sections: [] };
    if (b.level === 3 && article) article.sections.push({ line: b.line, text: b.text });
    else out.push(entry);
    if (b.level === 2) article = entry;
  }
  return out;
}

/** Proposal ids by heading line. Replacements/deletions touch every section intersected by
 *  [i1, i2), including a heading at i1; insertions use the heading strictly before i1.
 *  Edits entirely above the first heading are not listed. Ids keep the order given, once per heading. */
export function touchedHeadings(lines: string[], edits: Array<[id: string, edits: Edit[]]>): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const [id, list] of edits) {
    for (const [i1, i2] of list) {
      let head = -1;
      for (let n = i1 - 1; n >= 0; n--) {
        if (lines[n]!.startsWith("## ") || lines[n]!.startsWith("### ")) {
          head = n;
          break;
        }
      }
      for (let n = i1; n < Math.max(i1 + 1, i2); n++) {
        if (n < i2 && HEADING.test(lines[n]!)) head = n;
        else if (n !== i1) continue;
        if (head < 0) continue;
        const ids = out.get(head) ?? [];
        if (!ids.includes(id)) ids.push(id);
        out.set(head, ids);
      }
    }
  }
  return out;
}

export type ShownUnit = { first: number; last: number; lo: number; hi: number; hunks: number[] };

/** Blocks a set of shown changes covers: the blocks a change overlaps, merged where changes share one. `hunks` index into the caller's list. */
export function shownUnits(
  blocks: TextBlock[],
  hunks: { baseStart: number; baseEnd: number; segments?: readonly { base: readonly [number, number] }[] }[],
): ShownUnit[] {
  const span = (b: TextBlock): [number, number] => (b.kind === "heading" ? [b.line, b.line + 1] : [b.start, b.start + b.lines.length]);
  const units: ShownUnit[] = [];
  if (blocks.length === 0) return units;
  hunks.forEach((h, index) => {
    let first = blocks.findIndex((b) => span(b)[1] > h.baseStart);
    if (first < 0) first = blocks.length - 1;
    // Words added between two blocks, the next of them a heading, close what comes before: a section added at the end of an article is
    // not drawn on the next article's heading.
    const back = h.baseStart === h.baseEnd && first > 0 && blocks[first]!.kind === "heading" && span(blocks[first]!)[0] > h.baseStart;
    if (back) first--;
    // The range of lines takes in the line words were added at, or they would belong to no unit: also where they are added right after
    // the last line the change strikes or rewrites (a later change starts after that, or renumbers that very line, and then the two units are merged).
    const end = back ? h.baseStart + 1 : h.segments?.some((s) => s.base[0] === h.baseEnd) ? h.baseEnd + 1 : h.baseEnd;
    let last = first;
    while (last + 1 < blocks.length && span(blocks[last + 1]!)[0] < end) last++;
    const prev = units.at(-1);
    // A changed heading and a change in the paragraph right under it are one place: beside one another they showed one proposal's
    // note twice.
    const under = !!prev && first === prev.last + 1 && blocks.slice(prev.first, prev.last + 1).every((b) => b.kind === "heading");
    if (prev && (first <= prev.last || under)) {
      prev.last = Math.max(prev.last, last);
      prev.lo = Math.min(prev.lo, h.baseStart);
      prev.hi = Math.max(prev.hi, end, span(blocks[prev.last]!)[1]);
      prev.hunks.push(index);
    } else
      units.push({
        first,
        last,
        lo: Math.min(h.baseStart, span(blocks[first]!)[0]),
        hi: Math.max(end, span(blocks[last]!)[1]),
        hunks: [index],
      });
  });
  return units;
}

/**
 * The block an adopted-text comment on `line` is drawn under (its first line): the paragraph that holds the line. One on a heading goes
 * under the paragraph the heading opens, never between the two, and stays with a heading that has none.
 */
export function cardPlace(blocks: TextBlock[], line: number): number | undefined {
  const start = (b: TextBlock) => (b.kind === "heading" ? b.line : b.start);
  const at = Math.max(
    0,
    blocks.findLastIndex((b) => start(b) <= line),
  );
  const [on, next] = [blocks[at], blocks[at + 1]];
  if (!on) return undefined;
  return start(on.kind === "heading" && next?.kind === "para" ? next : on);
}

type Shown = { base: readonly [number, number] } & (
  { kind: "edit"; lines: string[]; from: string[] } | { kind: "conflict"; sides: { id: string; lines: string[] }[] }
);

/**
 * Where a unit ends in whole sections added after its last block: the line they are added at, and the ids of the proposals that change
 * something of the unit before it. The added ones are drawn in a row of their own, so their notes stand beside the new heading and not
 * beside the paragraph above it.
 */
export function addedAt(
  blocks: TextBlock[],
  unit: ShownUnit,
  hunks: readonly { segments: readonly Shown[] }[],
): { at: number; before: ReadonlySet<string> } | null {
  const last = blocks[unit.last];
  if (!last) return null;
  const end = last.kind === "heading" ? last.line + 1 : last.start + last.lines.length;
  const segments = unit.hunks.flatMap((x) => hunks[x]!.segments);
  const opens = (lines: string[]) => HEADING.test(lines.find((l) => l.trim()) ?? "");
  const adds = (s: Shown) =>
    s.base[0] === s.base[1] && s.base[0] >= end && (s.kind === "edit" ? opens(s.lines) : s.sides.every((side) => opens(side.lines)));
  const at = segments.find(adds)?.base[0];
  if (at === undefined || segments.some((s) => (adds(s) ? s.base[0] !== at : s.base[1] > at))) return null;
  const rest = segments.filter((s) => !adds(s));
  // Words added at that very line are drawn in the same row as the section.
  if (rest.some((s) => s.base[0] === at)) return null;
  return { at, before: new Set(rest.flatMap((s) => (s.kind === "edit" ? s.from : s.sides.map((side) => side.id)))) };
}
