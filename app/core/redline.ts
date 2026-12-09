// Pure redline helpers (framework-neutral): blank substitution and hunk
// grouping for the Redline component.
import { diffWordsWithSpace } from "diff";
import type { Selection } from "./select";
import { BLANK_SRC, type Edit, type Segment } from "./merge/merge";
import { paragraphAt } from "./outline";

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

export function insertionParagraph(base: string[], [start, end, proposed]: Edit): string[] | undefined {
  const context = start === end && proposed.some((line) => line.trim()) && insertionContext(base, start);
  return context ? base.slice(...context) : undefined;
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

/** Resolve a marker only when every owner declaring it has the same pick. */
export function mergedBlankValue(
  name: string,
  owners: string[],
  picks: Selection["blanks"],
  blanks: Record<string, Record<string, BlankDef>>,
): string | undefined {
  const declaring = owners.filter((id) => Object.hasOwn(blanks, id) && Object.hasOwn(blanks[id]!, name));
  if (!declaring.length || declaring.some((id) => !Object.hasOwn(picks, id) || !Object.hasOwn(picks[id]!, name))) return undefined;
  const value = picks[declaring[0]!]![name]!;
  return declaring.every((id) => picks[id]![name] === value) ? value : undefined;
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

/** Group runs of consecutive changed (edit/conflict) segments into hunks. */
export function groupHunks(segments: Segment[]): Hunk[] {
  const hunks: Hunk[] = [];
  for (const s of segments) {
    if (s.kind === "base") continue;
    const last = hunks[hunks.length - 1];
    if (last && s.base[0] <= last.baseEnd) {
      last.segments.push(s);
      last.baseEnd = Math.max(last.baseEnd, s.base[1]);
    } else {
      hunks.push({ segments: [s], baseStart: s.base[0], baseEnd: s.base[1] });
    }
  }
  return hunks;
}

export function proposedHunks(base: string[], segments: Segment[]): Hunk[] {
  const result: Hunk[] = [];
  for (const hunk of groupHunks(segments)) {
    const previous = result.at(-1);
    const paragraph = paragraphAt(base, hunk.baseStart);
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

export type DiffPart = { change: "same" | "del" | "ins"; tokens: BlankPart[] };

/**
 * Word diff of two line lists in which every `[[name]]` marker stays one whole
 * `{ blank: name }` token. Each marker is swapped for an ASCII word-character
 * placeholder (one token to `diffWordsWithSpace`), then mapped back after the diff.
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
  return diffWordsWithSpace(swap(oldText), swap(newText)).map((p) => {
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

export type PassageBlock = { level: 0 | 2 | 3; parts: DiffPart[] };

const HEADING = /^(#{2,3}) /;
const levelOf = (line: string): 0 | 2 | 3 => {
  const m = HEADING.exec(line);
  return m ? (m[1]!.length === 2 ? 2 : 3) : 0;
};

/**
 * A changed passage that has a `## ` or `### ` line on either side, as one block per non-blank line with the
 * marker removed (the level is kept for the caller to draw a heading). Equal line counts are diffed line against
 * line (level from the new line); otherwise the old lines come first, struck, then the new lines, added.
 * Null when the passage has no such line: the caller draws one paragraph from `diffWithBlanks`.
 */
export function passageBlocks(oldLines: string[], newLines: string[]): PassageBlock[] | null {
  const o = oldLines.filter((l) => l.trim() !== "");
  const n = newLines.filter((l) => l.trim() !== "");
  if (![...o, ...n].some((l) => levelOf(l) > 0)) return null;
  const strip = (l: string) => l.replace(HEADING, "");
  if (o.length === n.length) {
    return n.map((l, i) => ({ level: levelOf(l), parts: diffWithBlanks([strip(o[i]!)], [strip(l)]) }));
  }
  const whole = (l: string, change: "del" | "ins"): PassageBlock => ({
    level: levelOf(l),
    parts: [{ change, tokens: lineParts(strip(l)) }],
  });
  return [...o.map((l) => whole(l, "del")), ...n.map((l) => whole(l, "ins"))];
}

/** Keep marker ownership on the new text of a redline, even when one name occurs multiple times. */
export function editBlocks(old: string[], edit: Extract<Segment, { kind: "edit" }>): PassageBlock[] {
  const blocks = passageBlocks(old, edit.lines) ?? [{ level: 0, parts: diffWithBlanks(old, edit.lines) }];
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
