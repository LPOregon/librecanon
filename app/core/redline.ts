// Pure redline helpers (framework-neutral): blank substitution and hunk
// grouping for the Redline component.
import { wordDiff } from "./wordDiff";
import type { Selection } from "./select";
import { editsOf } from "./merge/difflib";
import { BLANK_SRC, type Edit, type Segment } from "./merge/merge";
import { ITEM } from "./edit/split";
import { blocksOf, paragraphAt } from "./outline";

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

/** Where a change's own text starts: a strike often begins at the blank line above the section it removes, and that line belongs to the section above. */
export function contentStart(base: string[], h: Hunk): number {
  let n = h.baseStart;
  while (n < h.baseEnd && !base[n]?.trim()) n++;
  return n < h.baseEnd ? n : h.baseStart;
}

const HEADING_LINE = /^#{2,3} /;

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
    .find((w) => /\d|^[IVXLCDM]+\b/.test(w)) ?? "";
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
          (block.kind === "para" && ((at === b && edge(base[s.base[0]])) || (a === at + s.lines.length && edge(base[s.base[1] - 1]))))
        ) {
          by.add(s);
          attached.add(s);
        }
      }
      if (by.size) spans.push({ a, b, by });
    }
    for (const { at, s } of cuts) if (!attached.has(s)) spans.push({ a: at, b: at, by: new Set([s]) });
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

export type DiffPart = { change: "same" | "del" | "ins"; tokens: BlankPart[] };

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
 * Display only: where most of a sentence changed, the word diff reads as confetti, so that sentence is drawn as the old one struck
 * and the new one added whole. A sentence that changed by a word or two keeps its word-level marks. Notices and exports keep `diffWithBlanks`.
 */
export function sentenceDiff(oldLines: string[], newLines: string[]): DiffPart[] {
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
  const flush = () => {
    const changed = group.filter((a) => a.change !== "same").reduce((n, a) => n + size(a), 0);
    const total = group.reduce((n, a) => n + size(a) * (a.change === "same" ? 2 : 1), 0);
    const mixed = group.some((a) => a.change === "del") && group.some((a) => a.change === "ins");
    if (mixed && changed * 2 > total) {
      // Old sentence struck, then new sentence added; unchanged words inside it stay in both.
      for (const a of group) if (a.change !== "ins") push("del", a.token);
      for (const a of group) if (a.change !== "del") push("ins", a.token);
    } else
      for (const p of gathered(group.map((a): DiffPart => ({ change: a.change, tokens: [a.token] }))))
        for (const t of p.tokens) push(p.change, t);
    group = [];
  };
  // A changed sentence whose own last word or mark changed has no terminator-plus-space inside one part; it ends where each changed side
  // ends in a terminator and unchanged text then starts with a space.
  const stops = (side: Atom | undefined) => !side || ("text" in side.token && /[.?!]["”’)]*$/.test(side.token.text));
  const lastOf = (change: "del" | "ins") => group.findLast((a) => a.change === change);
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
    if (a.ends) flush();
  }
  flush();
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

/** Display only (apply after `sentenceDiff`): a struck run followed straight away by an added one gets a real space between them, so copied or read-out text is not "fourthree". */
export function separated(parts: DiffPart[]): DiffPart[] {
  return parts.flatMap((p, i) =>
    p.change === "del" && parts[i + 1]?.change === "ins" ? [p, { change: "same" as const, tokens: [{ text: " " }] }] : [p],
  );
}

/** The sentences (lines) of a passage that differ, one redline each; where the count changes, one for the run. */
export function changedSentences(oldLines: string[], newLines: string[]): DiffPart[][] {
  return editsOf(oldLines, newLines)
    .flatMap(([start, end, rep]) => {
      const old = oldLines.slice(start, end);
      return old.length === rep.length
        ? old.map((line, i) => separated(sentenceDiff([line], [rep[i]!])))
        : [separated(sentenceDiff(old, rep))];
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
    return n.map((l, i) => ({ level: levelOf(l), parts: sentenceDiff([strip(o[i]!)], [strip(l)]) }));
  }
  const whole = (l: string, change: "del" | "ins"): PassageBlock => ({
    level: levelOf(l),
    parts: [{ change, tokens: lineParts(strip(l)) }],
  });
  return [...o.map((l) => whole(l, "del")), ...n.map((l) => whole(l, "ins"))];
}

/** One redline cut where the text has a blank line or starts a list item, so the items do not run together. */
export function paragraphsOf(parts: DiffPart[]): PassageBlock[] {
  const out: PassageBlock[] = [{ level: 0, parts: [] }];
  let newline = false;
  let blank = false;
  for (const { change, tokens } of parts)
    for (const token of tokens)
      for (const piece of "text" in token ? (token.text.match(/[^\n]*\n|[^\n]+/g) ?? []) : [null]) {
        const block = out[out.length - 1]!;
        if (piece === "\n") blank = true;
        else if (
          block.parts.some((p) => p.tokens.some((t) => !("text" in t) || t.text.trim() !== "")) &&
          (blank || (newline && piece !== null && ITEM.test(piece)))
        )
          out.push({ level: 0, parts: [] });
        if (piece !== "\n") blank = false;
        newline = !!piece?.endsWith("\n");
        const into = out[out.length - 1]!.parts;
        const last = into[into.length - 1];
        const t = piece === null ? token : { text: piece };
        if (last?.change === change) last.tokens.push(t);
        else into.push({ change, tokens: [t] });
      }
  return out;
}

/** Keep marker ownership on the new text of a redline, even when one name occurs multiple times. */
export function editBlocks(old: string[], edit: Extract<Segment, { kind: "edit" }>): PassageBlock[] {
  const blocks = passageBlocks(old, edit.lines) ?? [{ level: 0, parts: sentenceDiff(old, edit.lines) }];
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
