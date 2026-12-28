// The merge (SPEC.md §6), the only implementation. To change a rule: change it here, run `npm run fixtures`, read the
// fixture diff, update SPEC §6. Field names match combos.json.
import { editsOf, type Edit } from "./difflib";

export type { Edit };

export const BLANK_SRC = "\\[\\[([^\\[\\]]+)\\]\\]";

export type ConflictReason = "overlap" | "adjacent" | "lines" | "same-sentence" | "ambiguous";

/** Two proposals inserting at the same point; auto-ordered and reported, not blocking. */
export type SoftConflict = {
  a: string;
  b: string;
  base_line: number;
  base_text: string;
  a_range: [number, number];
  a_lines: string[];
  b_range: [number, number];
  b_lines: string[];
};

/** Segments tile the base in order. */
export type Segment =
  | { kind: "base"; base: [number, number] }
  /** An applied edit; `from` lists every proposal that made it (identical edits apply once). */
  | { kind: "edit"; base: [number, number]; lines: string[]; from: string[]; composed?: true; blankOwners?: string[][][] }
  /** A cluster of transitively overlapping edits; each side is that proposal's version of `base`. */
  | {
      kind: "conflict";
      base: [number, number];
      sides: Array<{ id: string; lines: string[] }>;
      reason: ConflictReason;
      ambiguous?: Array<{ line: number; words: number[] }>;
      /** The proposals whose changes actually collide, when only some of the cluster's do. */
      clash?: string[];
    };

export type MergeResult = { segments: Segment[]; soft: SoftConflict[] };

/** `canon` is an insertion's canonical (leftmost) position: the key for soft conflicts. */
type Uniq = { i1: number; i2: number; rep: string[]; names: string[]; canon: number };

/** Python str.splitlines(): splits on all line boundaries; no trailing empty element. */
export function splitlines(text: string): string[] {
  const lines = text.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export function statusOf(r: MergeResult): "clean" | "clean-ordered" | "conflict" {
  return r.segments.some((s) => s.kind === "conflict") ? "conflict" : r.soft.length ? "clean-ordered" : "clean";
}

const RANK = { clean: 0, "clean-ordered": 1, conflict: 2 } as const;

/** A selection spans every document of a set; its status is the worst of the per-document merges. */
export function combinedStatus(perDocument: MergeResult[]): "clean" | "clean-ordered" | "conflict" {
  return perDocument.map(statusOf).reduce<"clean" | "clean-ordered" | "conflict">((w, s) => (RANK[s] > RANK[w] ? s : w), "clean");
}

/** The merged text, or null while any conflict segment remains. */
export function mergedLines(base: string[], r: MergeResult): string[] | null {
  const out: string[] = [];
  for (const s of r.segments) {
    if (s.kind === "conflict") return null;
    out.push(...(s.kind === "base" ? base.slice(s.base[0], s.base[1]) : s.lines));
  }
  return out;
}

/** Shift a pure insertion left over blank lines so it has one canonical position. */
function trimBlankInserts(i1: number, i2: number, rep: string[], base: string[]): [number, number, string[]] {
  rep = [...rep];
  while (i1 === i2 && i1 > 0 && rep.length && rep[rep.length - 1] === "" && base[i1 - 1] === "") {
    rep = ["", ...rep.slice(0, -1)];
    i1 = i2 = i1 - 1;
  }
  return [i1, i2, rep];
}

const isHeading = (rep: string[]) => (rep.find((l) => l.trim()) ?? "").startsWith("#");
const sameLines = (x: string[], y: string[]) => x.length === y.length && x.every((l, n) => l === y[n]);

/** Replaced ranges overlap, or a pure insertion falls strictly inside the other's replaced range. */
function overlaps(u: Uniq, v: Uniq): boolean {
  const half = (a: Uniq, b: Uniq) =>
    (a.i1 < a.i2 && b.i1 < b.i2 && b.i1 < a.i2 && a.i1 < b.i2) || (a.i1 < a.i2 && b.i1 === b.i2 && a.i1 < b.i1 && b.i1 < a.i2);
  return half(u, v) || half(v, u);
}

/**
 * A pure insertion's equivalence class: [pos, rep] and every pair reached by sliding it right
 * over blank base lines, leftmost first. Sliding rotates the lines, the inverse of
 * trimBlankInserts: ["", "N"] at p is ["N", ""] at p + 1 when base[p] is blank.
 */
function* slideClass(pos: number, rep: string[], base: string[]): Generator<[number, string[]]> {
  yield [pos, rep];
  while (rep.length && rep[0] === "" && pos < base.length && base[pos] === "") {
    rep = [...rep.slice(1), ""];
    pos += 1;
    yield [pos, rep];
  }
}

/**
 * Drop an inserted block's own leading or trailing blank line when the line emitted next to it is
 * already blank (or the document edge): a deletion leaves its separator behind, and the block
 * brings another. Conflicts are left alone.
 */
function applySeams(base: string[], segments: Segment[]): Segment[] {
  const linesOf = (s: Segment) => (s.kind === "base" ? base.slice(s.base[0], s.base[1]) : s.kind === "edit" ? s.lines : []);
  const firstAfter = (k: number): string | null => {
    for (const s of segments.slice(k)) {
      if (s.kind === "conflict") return "?";
      const lines = linesOf(s);
      if (lines.length) return lines[0]!;
    }
    return null;
  };
  let last: string | null = null;
  segments.forEach((s, k) => {
    if (s.kind === "conflict") {
      last = "?";
      return;
    }
    // A replacement too: beside another proposal's removal its own blank edge meets the one that removal left.
    if (s.kind === "edit" && s.lines.length) {
      const keep = (from: number, to?: number) => {
        s.lines = s.lines.slice(from, to);
        if (s.blankOwners) s.blankOwners = s.blankOwners.slice(from, to);
      };
      if (s.lines[0] === "" && (last === "" || last === null)) keep(1);
      const next = s.lines.length && s.lines[s.lines.length - 1] === "" ? firstAfter(k + 1) : "?";
      if (next === "" || next === null) keep(0, -1);
    }
    // Removals that meet (two proposals each strike part of one paragraph) leave its two separators together: the later one goes with the removal before it.
    const prev = segments[k - 1];
    if (s.kind === "base" && base[s.base[0]] === "" && (last === "" || last === null) && prev?.kind === "edit") {
      prev.base = [prev.base[0], s.base[0] + 1];
      s.base = [s.base[0] + 1, s.base[1]];
    }
    const lines = linesOf(s);
    if (lines.length) last = lines[lines.length - 1]!;
  });
  return segments.filter((s) => s.kind !== "base" || s.base[0] < s.base[1]);
}

export const tokens = (line: string): string[] => line.split(/( +)/).filter(Boolean);
const isWord = (token: string): boolean => !token.startsWith(" ");
const wordPositions = (ts: string[]): number[] => ts.flatMap((t, i) => (isWord(t) ? [i] : []));

/** Return word anchors shared by every optimal alignment, plus ambiguous word ordinals. */
function wordAnchors(a: string[], b: string[], ai: number[], bi: number[]) {
  const suffix = Array.from({ length: ai.length + 1 }, () => new Uint32Array(bi.length + 1));
  for (let i = ai.length - 1; i >= 0; i--) {
    for (let j = bi.length - 1; j >= 0; j--) {
      suffix[i]![j] = a[ai[i]!] === b[bi[j]!] ? 1 + suffix[i + 1]![j + 1]! : Math.max(suffix[i + 1]![j]!, suffix[i]![j + 1]!);
    }
  }
  const ranks: Array<Array<[number, number]>> = Array.from({ length: suffix[0]![0]! }, () => []);
  let prefix = new Uint32Array(bi.length + 1);
  for (let i = 0; i < ai.length; i++) {
    const row = new Uint32Array(bi.length + 1);
    for (let j = 0; j < bi.length; j++) {
      if (a[ai[i]!] === b[bi[j]!]) {
        const rank = prefix[j]!;
        row[j + 1] = rank + 1;
        if (rank + 1 + suffix[i + 1]![j + 1]! === ranks.length) ranks[rank]!.push([i, j]);
      } else row[j + 1] = Math.max(prefix[j + 1]!, row[j]!);
    }
    prefix = row;
  }
  const anchors: Array<[number, number]> = [];
  const ambiguous = new Set<number>();
  for (const pairs of ranks) {
    if (pairs.length === 1) {
      const [i, j] = pairs[0]!;
      anchors.push([ai[i]!, bi[j]!]);
    } else for (const [i] of pairs) ambiguous.add(i);
  }
  return { anchors, ambiguous };
}

function* anchoredEdits(a: string[], b: string[], anchors: Array<[number, number]>): Generator<Edit> {
  let i = 0,
    j = 0;
  for (const [end, stop] of [...anchors, [a.length, b.length] as const]) {
    // Match spaces at the boundary while retaining the full range of uncertain word edits.
    while (i < end && j < stop && !isWord(a[i]!) && a[i] === b[j]) {
      i++;
      j++;
    }
    let hi = end,
      hj = stop;
    while (i < hi && j < hj && !isWord(a[hi - 1]!) && a[hi - 1] === b[hj - 1]) {
      hi--;
      hj--;
    }
    if (i < hi || j < hj) yield [i, hi, b.slice(j, hj)];
    i = end + 1;
    j = stop + 1;
  }
}

type Conflict = Extract<Segment, { kind: "conflict" }>;

/** The colliding proposals when they are fewer than the cluster's, as a conflict field to spread; nothing when all of them collide (the reference results carry no field). */
const pair = (conflict: Conflict, e: { owners: string[] }, f: { owners: string[] }): { clash?: string[] } => {
  const clash = [...new Set([...e.owners, ...f.owners])];
  return clash.length < conflict.sides.length ? { clash } : {};
};

function compose(base: string[], members: Uniq[], conflict: Conflict, words: boolean): Segment {
  if (members.some(({ i1, i2, rep }) => i1 === i2 || i2 - i1 !== rep.length)) return { ...conflict, reason: "lines" };
  if (!words) return conflict;
  const lines: string[] = [];
  const blankOwners: string[][][] = [];
  const from = conflict.sides.map(({ id }) => id);
  // Bound the total alignment work for a cluster, including pasted text without sentence breaks.
  let budget = 250_000;
  for (let line = conflict.base[0]; line < conflict.base[1]; line++) {
    const original = tokens(base[line]!);
    const ai = wordPositions(original);
    const edits = new Map<string, { i1: number; i2: number; rep: string[]; owners: string[]; uncertain: Set<number> }>();
    for (const side of conflict.sides) {
      const updated = tokens(side.lines[line - conflict.base[0]]!);
      if (sameLines(original, updated)) continue;
      const bi = wordPositions(updated);
      budget -= (ai.length + 1) * (bi.length + 1);
      if (budget < 0) return conflict;
      const alignment = wordAnchors(original, updated, ai, bi);
      for (const edit of anchoredEdits(original, updated, alignment.anchors)) {
        const [i1, i2, rep] = edit;
        const key = JSON.stringify(edit);
        const change = edits.get(key) ?? { i1, i2, rep, owners: [], uncertain: new Set<number>() };
        change.owners.push(side.id);
        for (const i of alignment.ambiguous) if (i1 <= ai[i]! && ai[i]! < i2) change.uncertain.add(i);
        edits.set(key, change);
      }
    }
    const ordered = [...edits.values()].sort((a, b) => a.i1 - b.i1 || a.i2 - b.i2);
    for (const [k, e] of ordered.entries()) {
      for (let j = k + 1; j < ordered.length; j++) {
        const f = ordered[j]!;
        if (sameLines(e.owners, f.owners)) continue;
        if (f.i1 <= e.i2 && (e.uncertain.size || f.uncertain.size)) {
          const words = [...new Set([...e.uncertain, ...f.uncertain])].sort((a, b) => a - b);
          return { ...conflict, reason: "ambiguous", ambiguous: [{ line, words }], ...pair(conflict, e, f) };
        }
        if (f.i1 < e.i2) return { ...conflict, reason: "overlap", ...pair(conflict, e, f) };
        if (!original.slice(e.i2, f.i1).some(isWord)) return { ...conflict, reason: "adjacent", ...pair(conflict, e, f) };
        break; // More distant edits are separated by the same unchanged word.
      }
    }
    let result = "",
      pos = 0;
    const ranges = ordered.map(({ i1, i2, rep, owners }) => {
      result += original.slice(pos, i1).join("");
      const start = result.length;
      result += rep.join("");
      pos = i2;
      return { start, end: result.length, owners };
    });
    result += original.slice(pos).join("");
    lines.push(result);
    blankOwners.push(
      [...result.matchAll(new RegExp(BLANK_SRC, "g"))].map((match) =>
        from.filter((id) =>
          ranges.some(({ start, end, owners }) => start < match.index + match[0].length && match.index < end && owners.includes(id)),
        ),
      ),
    );
  }
  return {
    kind: "edit",
    base: conflict.base,
    lines,
    from,
    composed: true,
    ...(blankOwners.some((line) => line.length) && { blankOwners }),
  };
}

/**
 * Three-way merge over raw edits (what the snapshot stores, SPEC.md §7).
 * `edits` is an array of pairs in selection order (not an object: JS reorders integer-like
 * keys, and selection order is the tie-break for soft conflicts and the swap-order control).
 */
export function mergeEdits(base: string[], edits: Array<[id: string, edits: Edit[]]>, words = true): MergeResult {
  const order = new Map(edits.map(([id], k) => [id, k]));
  const es: Array<{ i1: number; i2: number; rep: string[]; name: string }> = [];
  for (const [name, list] of edits) {
    for (const [a1, a2, r] of list) {
      const [i1, i2, rep] = trimBlankInserts(a1, a2, r, base);
      es.push({ i1, i2, rep, name });
    }
  }
  // An insertion at S sits before line S, so insertions sort before replacements starting
  // there; among insertions: plain text before heading, then selection order. The sort is
  // stable, like Python's.
  const key = (e: (typeof es)[number]) => [e.i1, +(e.i2 !== e.i1), +isHeading(e.rep), order.get(e.name)!];
  es.sort((x, y) => {
    const [kx, ky] = [key(x), key(y)];
    for (let n = 0; n < kx.length; n++) if (kx[n] !== ky[n]) return kx[n]! - ky[n]!;
    return 0;
  });
  const uniq: Uniq[] = [];
  for (const e of es) {
    const dup = uniq.find((u) => u.i1 === e.i1 && u.i2 === e.i2 && sameLines(u.rep, e.rep));
    if (dup) dup.names.push(e.name);
    else uniq.push({ i1: e.i1, i2: e.i2, rep: e.rep, names: [e.name], canon: e.i1 });
  }
  // Place each insertion at the leftmost member of its class that is outside other proposals' ranges.
  for (const u of uniq) {
    if (u.i1 !== u.i2) continue;
    const others = uniq.filter((v) => v.i1 < v.i2 && u.names.some((p) => v.names.some((q) => p !== q)));
    for (const [pos, rep] of slideClass(u.i1, u.rep, base)) {
      if (!others.some((v) => v.i1 < pos && pos < v.i2)) {
        u.i1 = u.i2 = pos;
        u.rep = rep;
        break;
      }
    }
  }

  const parent = uniq.map((_, x) => x);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]!]!;
      x = parent[x]!;
    }
    return x;
  };
  uniq.forEach((u, x) => {
    for (let y = 0; y < x; y++) {
      const v = uniq[y]!;
      if (overlaps(u, v) && u.names.some((p) => v.names.some((q) => p !== q))) parent[find(x)] = find(y);
    }
  });
  // Absorb any edit that touches a cluster's hull, so each side's version is complete.
  for (let changed = true; changed;) {
    changed = false;
    for (const r0 of new Set(uniq.map((_, x) => find(x)))) {
      const root = find(r0);
      const members = uniq.filter((_, x) => find(x) === root);
      if (members.length < 2) continue;
      const hs = Math.min(...members.map((u) => u.i1));
      const he = Math.max(...members.map((u) => u.i2));
      uniq.forEach((u, x) => {
        const inside = u.i1 < u.i2 ? hs < u.i2 && u.i1 < he : hs < u.i1 && u.i1 < he;
        if (find(x) !== root && inside) {
          parent[find(x)] = root;
          changed = true;
        }
      });
    }
  }
  const groups = new Map<number, number[]>();
  uniq.forEach((_, x) => {
    const g = groups.get(find(x));
    if (g) g.push(x);
    else groups.set(find(x), [x]);
  });

  const segments: Segment[] = [];
  const soft: SoftConflict[] = [];
  const keptInserts: Uniq[] = [];
  let pos = 0;
  // Output order follows applied positions; the canonical sort index breaks ties.
  const orderKey = (xs: number[]) => {
    const pure = xs.length === 1 && uniq[xs[0]!]!.i1 === uniq[xs[0]!]!.i2;
    return [Math.min(...xs.map((x) => uniq[x]!.i1)), +!pure, Math.min(...xs)];
  };
  const byOrder = (a: number[], b: number[]) => {
    const [ka, kb] = [orderKey(a), orderKey(b)];
    for (let n = 0; n < ka.length; n++) if (ka[n] !== kb[n]) return ka[n]! - kb[n]!;
    return 0;
  };
  for (const xs of [...groups.values()].sort(byOrder)) {
    let seg: Segment;
    if (xs.length === 1) {
      const u = uniq[xs[0]!]!;
      if (u.i1 === u.i2) {
        const k = keptInserts.find((k) => k.canon === u.canon);
        if (k)
          soft.push({
            a: k.names[0]!,
            b: u.names[0]!,
            base_line: u.i1 + 1,
            base_text: u.i1 < base.length ? base[u.i1]! : "",
            a_range: [k.i1, k.i2],
            a_lines: [...k.rep],
            b_range: [u.i1, u.i2],
            b_lines: [...u.rep],
          });
        keptInserts.push(u);
      }
      seg = { kind: "edit", base: [u.i1, u.i2], lines: [...u.rep], from: [...u.names] };
    } else {
      const members = xs.map((x) => uniq[x]!);
      const hs = Math.min(...members.map((u) => u.i1));
      const he = Math.max(...members.map((u) => u.i2));
      const ids = [...new Set(members.flatMap((u) => u.names))].sort((a, b) => order.get(a)! - order.get(b)!);
      const sides = ids.map((id) => {
        const lines: string[] = [];
        let cur = hs;
        for (const u of members) {
          if (!u.names.includes(id)) continue;
          lines.push(...base.slice(cur, u.i1), ...u.rep);
          cur = Math.max(cur, u.i2);
        }
        return { id, lines: [...lines, ...base.slice(cur, he)] };
      });
      seg = compose(base, members, { kind: "conflict", base: [hs, he], sides, reason: "same-sentence" }, words);
    }
    const [start, end] = seg.base;
    if (start > pos) segments.push({ kind: "base", base: [pos, start] });
    segments.push(seg);
    pos = Math.max(pos, end);
  }
  if (pos < base.length) segments.push({ kind: "base", base: [pos, base.length] });
  return { segments: applySeams(base, segments), soft };
}

/** mergeEdits on whole texts: `sides` is an array of [proposal id, lines] in selection order. */
export function merge(base: string[], sides: Array<[id: string, lines: string[]]>, words = true): MergeResult {
  return mergeEdits(
    base,
    sides.map(([id, lines]): [string, Edit[]] => [id, editsOf(base, lines)]),
    words,
  );
}

export type RebaseResult = { result: "conflict"; text: null; edits: null } | { result: "empty" | "rebased"; text: string[]; edits: Edit[] };

/**
 * Re-express a proposal built on `oldBase` as edits against `newBase` (SPEC.md §6, Inputs).
 * Three-way: the base's own change (old to new) and the proposal are the two sides of one merge
 * over `oldBase`. `conflict`: they overlap. `empty`: every edit is already in `newBase`.
 */
export function rebase(oldBase: string[], newBase: string[], proposal: string[]): RebaseResult {
  const r = mergeEdits(
    oldBase,
    [
      ["<base>", editsOf(oldBase, newBase)],
      ["<proposal>", editsOf(oldBase, proposal)],
    ],
    false,
  );
  const text = mergedLines(oldBase, r);
  if (text === null) return { result: "conflict", text: null, edits: null };
  const edits = editsOf(newBase, text);
  return { result: edits.length ? "rebased" : "empty", text, edits };
}
