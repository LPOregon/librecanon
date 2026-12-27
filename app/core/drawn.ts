// A merge result as the Text screen draws it: headings and paragraphs, every changed word credited to its proposals.
import { editsOf } from "./merge/difflib";
import { tokens, type Edit, type Segment } from "./merge/merge";
import { blocksOf, HEADING, plainLine, startsBlock } from "./outline";
import { editBlocks, gathered, lineParts, type BlankPart } from "./redline";

export type OwnedPart = { change: "same" | "del" | "ins"; tokens: BlankPart[]; owners: string[] };

export type DrawnPiece =
  | { kind: "parts"; base: [number, number]; parts: OwnedPart[] }
  | {
      kind: "versions";
      base: [number, number];
      sides: Array<{ id: string; lines: string[] }>;
      /** The whole conflict, where it rewrites headings or paragraphs and this piece is one adopted line of it. */
      of?: [number, number];
      /** A later piece of the same conflict carries the control. */
      quiet?: boolean;
      /** Drawn in place of the adopted words: the meeting's version. */
      shows?: OwnedPart[];
    };

/**
 * `line` is the block's first adopted source line, null for a block the adopted text does not have.
 * Pieces are whole sentences with no space at the seam: whoever draws them puts one between two pieces.
 */
export type DrawnBlock = { level: 0 | 2 | 3; line: number | null; pieces: DrawnPiece[] };

const levelOf = (line: string): 0 | 2 | 3 => (HEADING.exec(line)?.[1]!.length as 2 | 3 | undefined) ?? 0;
const structural = (lines: string[]): boolean => lines.some((l) => !l.trim() || HEADING.test(l));

/** One adopted line with every side's word changes on it, for sides that do not collide. */
function ownedWords(base: string, sides: ReadonlyArray<{ id: string; line: string }>): OwnedPart[] {
  // shortcut: tokens() cuts a `[[two words]]` marker, so a change inside one draws as text; keep markers whole if names with spaces appear.
  const words = tokens(base);
  const changes = new Map<string, { edit: Edit; owners: string[] }>();
  for (const { id, line } of sides) {
    for (const edit of editsOf(words, tokens(line))) {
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

/** Cut a redline at its blank lines. `offset` is the adopted line, counted from the edit's start, where each paragraph begins. */
function paragraphsOf(parts: OwnedPart[]): Array<{ offset: number | null; parts: OwnedPart[] }> {
  const out: Array<{ offset: number | null; parts: OwnedPart[] }> = [{ offset: null, parts: [] }];
  let breaks = 0; // newlines since the last word, which may arrive in separate tokens
  let oldLine = 0;
  for (const part of parts) {
    let open: OwnedPart | undefined;
    for (const token of part.tokens) {
      for (const run of "text" in token ? token.text.split(/(\s+)/).filter(Boolean) : [token]) {
        const text = typeof run === "string" ? run : null;
        const newlines = text !== null && !text.trim() ? text.split("\n").length - 1 : null;
        if (newlines === null) {
          if (breaks > 1 && out.at(-1)!.parts.length) {
            out.push({ offset: null, parts: [] });
            open = undefined;
          }
          breaks = 0;
          // A line split in several stays with its first paragraph, so no two blocks claim it.
          if (part.change !== "ins" && out.every((p) => p.offset !== oldLine)) out.at(-1)!.offset ??= oldLine;
        } else {
          breaks += newlines;
          if (part.change !== "ins") oldLine += newlines;
        }
        if (!open) out.at(-1)!.parts.push((open = { ...part, tokens: [] }));
        open.tokens.push(typeof run === "string" ? { text: run } : run);
      }
    }
  }
  return out.filter((p) => p.parts.length);
}

/** An edit that adds, removes or rewrites headings or paragraph breaks, as blocks of its own. */
function structuralBlocks(old: string[], edit: Extract<Segment, { kind: "edit" }>): DrawnBlock[] {
  const [start] = edit.base;
  const blocks = editBlocks(old, edit, true).map((b) => ({
    ...b,
    parts: b.parts.map((p): OwnedPart => ({ ...p, owners: p.change === "same" ? [] : edit.from })),
  }));
  const piece = (parts: OwnedPart[]): DrawnPiece => ({ kind: "parts", base: edit.base, parts });

  if (![...old, ...edit.lines].some((l) => HEADING.test(l)))
    // With no heading, editBlocks gives one redline of the whole passage.
    return paragraphsOf(blocks[0]!.parts).map((p) => ({
      level: 0,
      line: p.offset === null ? null : start + p.offset,
      pieces: [piece(p.parts)],
    }));

  return blocks.map((b) => ({ level: b.level, line: b.line === undefined ? null : start + b.line, pieces: [piece(b.parts)] }));
}

/** One competing version of the adopted lines `of`, as headings and paragraphs. */
export function versionBlocks(base: string[], of: [number, number], side: { id: string; lines: string[] }) {
  const edit = { kind: "edit" as const, base: of, lines: side.lines, from: [side.id] };
  return structuralBlocks(base.slice(...of), edit).map(({ level, line, pieces }) => ({
    level,
    line,
    parts: (pieces[0] as Extract<DrawnPiece, { kind: "parts" }>).parts,
  }));
}

/** Where the meeting's item is a version that rewrites headings or paragraphs, its blocks stand where the adopted ones were. */
export function withItem(blocks: DrawnBlock[], base: string[], current: string | undefined): DrawnBlock[] {
  let done: [number, number] | undefined;
  return blocks.flatMap((b) => {
    const piece = b.pieces[0]!;
    if (piece.kind !== "versions" || !piece.of) return [b];
    const { of, sides } = piece;
    const side = sides.find((s) => s.id === current);
    if (!side) return [b];
    if (of === done) return [];
    done = of;
    const versions = versionBlocks(base, of, side);
    let at = of[0];
    return versions.map(({ level, line, parts }, k): DrawnBlock => {
      // Its adopted line up to the next block's, so no two anchor in the same place; an added block has none.
      let end = line === null ? at : (versions.slice(k + 1).find((v) => v.line !== null)?.line ?? of[1]);
      while (line !== null && end > line + 1 && !base[end - 1]!.trim()) end--;
      const lines: [number, number] = [line ?? at, end];
      at = end;
      return { level, line, pieces: [{ kind: "versions", base: lines, of, sides, quiet: k < versions.length - 1, shows: parts }] };
    });
  });
}

/** Whether drawing these lines starts another block: a heading, a paragraph break, a list item, a bullet, a quote or a table row. */
const apart = (lines: string[]): boolean => structural(lines) || lines.some((l) => startsBlock(l));

/**
 * A competing version's added sentences belong to its version: drawn on their own they read as passing whichever version does. Each
 * conflict takes in the sentences its own sides add to the same paragraph, with the untouched sentences between.
 */
function withAdditions(base: string[], segments: Segment[]): Segment[] {
  const out: Segment[] = [];
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i]!;
    if (s.kind !== "conflict" || structural([...base.slice(...s.base), ...s.sides.flatMap((side) => side.lines)])) {
      out.push(s);
      continue;
    }
    const sides = new Set(s.sides.map((side) => side.id));
    const adds = (x: Segment) => x.kind === "edit" && x.base[0] === x.base[1] && x.from.every((id) => sides.has(id)) && !apart(x.lines);
    const joins = (x: Segment) => adds(x) || (x.kind === "base" && !apart(base.slice(...x.base)));
    let from = out.length;
    if (!startsBlock(base[s.base[0]] ?? "", base[s.base[0] - 1]))
      for (let k = out.length - 1; k >= 0 && joins(out[k]!); k--) if (adds(out[k]!)) from = k;
    let to = i;
    for (let k = i + 1; k < segments.length && joins(segments[k]!); k++) if (adds(segments[k]!)) to = k;
    const run = [...out.splice(from), s, ...segments.slice(i + 1, to + 1)];
    i = to;
    out.push({
      ...s,
      base: [run[0]!.base[0], run.at(-1)!.base[1]],
      sides: s.sides.map(({ id }, n) => ({
        id,
        lines: run.flatMap((x) =>
          x.kind === "conflict" ? x.sides[n]!.lines : x.kind === "base" ? base.slice(...x.base) : x.from.includes(id) ? x.lines : [],
        ),
      })),
    });
  }
  return out;
}

/** The blocks of `base[range)` as `segments` change it. `edits` are each proposal's own, for crediting words in a composed line. */
export function drawnBlocks(
  base: string[],
  range: [number, number],
  segments: Segment[],
  edits: ReadonlyMap<string, readonly Edit[]>,
): DrawnBlock[] {
  const [from, to] = range;
  const out: DrawnBlock[] = [];
  let para: DrawnBlock | null = null;

  const inPara = (line: number | null, opens: boolean, piece: DrawnPiece) => {
    if (!para || opens) out.push((para = { level: 0, line: null, pieces: [] }));
    para.line ??= line;
    para.pieces.push(piece);
  };
  const alone = (...blocks: DrawnBlock[]) => {
    out.push(...blocks);
    para = null;
  };
  /** One adopted line, untouched or composed; `lines` is every wording of it. */
  const sentence = (n: number, lines: string[], parts: OwnedPart[]) => {
    const text = lines.find((l) => l.trim());
    if (!text || base[n]!.startsWith("# ")) para = null;
    else if (levelOf(text)) alone({ level: levelOf(text), line: n, pieces: [{ kind: "parts", base: [n, n + 1], parts }] });
    else inPara(n, startsBlock(text, base[n - 1]), { kind: "parts", base: [n, n + 1], parts });
  };

  // An insertion belongs to the range it opens; one at the very end of the text to the last range.
  const inside = ({ base: [start, end] }: Segment) =>
    start === end ? start >= from && (start < to || start === base.length) && start <= to : start < to && end > from;
  for (const s of withAdditions(base, segments.filter(inside))) {
    const [start, end] = s.base;
    if (s.kind === "base") {
      for (let n = Math.max(start, from); n < Math.min(end, to); n++)
        sentence(n, [base[n]!], [{ change: "same", tokens: lineParts(plainLine(base[n]!)), owners: [] }]);
    } else if (s.kind === "conflict") {
      if (!structural([...base.slice(start, end), ...s.sides.flatMap((side) => side.lines)])) {
        inPara(start < end ? start : null, startsBlock(base[start] ?? "", base[start - 1]), {
          kind: "versions",
          base: s.base,
          sides: s.sides,
        });
        continue;
      }
      // The adopted text keeps its own headings and paragraphs, all of it contested.
      const piece = (at: [number, number]) => ({ kind: "versions" as const, base: at, of: s.base, sides: s.sides, quiet: true });
      const adopted = blocksOf(base, start, end).map((b): DrawnBlock => {
        if (b.kind === "heading") return { level: b.level, line: b.line, pieces: [piece([b.line, b.line + 1])] };
        return { level: 0, line: b.start, pieces: b.lines.map((_, k) => piece([b.start + k, b.start + k + 1])) };
      });
      // Versions that add at one place have no adopted line to show.
      if (!adopted.length) adopted.push({ level: 0, line: null, pieces: [piece(s.base)] });
      (adopted.at(-1)!.pieces.at(-1) as ReturnType<typeof piece>).quiet = false;
      alone(...adopted);
    } else if (s.composed) {
      for (let n = start; n < end; n++) {
        const sides = s.from.map((id) => {
          const edit = edits.get(id)?.find(([i1, i2]) => i1 <= n && n < i2);
          return { id, line: edit ? edit[2][n - edit[0]]! : base[n]! };
        });
        let blank = 0;
        const owners = s.blankOwners?.[n - start];
        const parts = ownedWords(
          plainLine(base[n]!),
          sides.map(({ id, line }) => ({ id, line: plainLine(line) })),
        ).map((p) =>
          p.change === "del" || !owners
            ? p
            : { ...p, tokens: p.tokens.map((t) => ("blank" in t ? { ...t, owners: owners[blank++]! } : t)) },
        );
        sentence(n, [base[n]!, ...sides.map((side) => side.line)], parts);
      }
    } else {
      const old = base.slice(start, end);
      if (structural([...old, ...s.lines])) alone(...structuralBlocks(old, s));
      else {
        const parts = editBlocks(old, s)[0]!.parts.map((p): OwnedPart => ({ ...p, owners: p.change === "same" ? [] : s.from }));
        if (parts.length)
          inPara(old.length ? start : null, startsBlock(old[0] ?? s.lines[0] ?? "", base[start - 1]), {
            kind: "parts",
            base: s.base,
            parts,
          });
      }
    }
  }
  return out;
}
