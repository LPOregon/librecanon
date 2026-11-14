// Pure redline helpers (framework-neutral): blank substitution and hunk
// grouping. The Redline component stays in redline.tsx and imports these.
import { diffWordsWithSpace } from "diff";
import type { Segment } from "./merge/merge";

export type RedlineMode = "redline" | "clean" | "changes-only";

export type BlankDef = { label: string; candidates: string[] };

export type Changed = Exclude<Segment, { kind: "base" }>;

export type Hunk = { segments: Changed[]; baseStart: number; baseEnd: number };

export const BLANK_SRC = "\\[\\[([^\\[\\]]+)\\]\\]";

/** Substitute picked blank values; unpicked `[[name]]` markers pass through. */
export function fillBlanks(lines: string[], picks: Record<string, string>): string[] {
  const re = new RegExp(BLANK_SRC, "g");
  return lines.map((line) => line.replace(re, (m, name: string) => (name in picks ? picks[name]! : m)));
}

/** Index of the first line after a leading `---` ... `---` front-matter block, else 0. */
export const bodyStart = (lines: string[]): number => {
  const end = lines[0] === "---" ? lines.indexOf("---", 1) : -1;
  return end < 0 ? 0 : end + 1;
};

/** Group runs of consecutive changed (edit/conflict) segments into hunks. */
export function groupHunks(_base: string[], segments: Segment[]): Hunk[] {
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

export type BlankPart = { text: string } | { blank: string };

/** Split a line on `[[name]]` markers for chip rendering. */
export function lineParts(line: string): BlankPart[] {
  const parts: BlankPart[] = [];
  const re = new RegExp(BLANK_SRC, "g");
  let last = 0;
  for (const m of line.matchAll(re)) {
    if (m.index! > last) parts.push({ text: line.slice(last, m.index) });
    parts.push({ blank: m[1]! });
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
