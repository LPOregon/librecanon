import { numberedSegments, projectNumbering, provisionAt, type Projection } from "../structuralNumbering";
import { HEADING } from "../outline";
import { splitlines } from "../merge/merge";
import type { DocDef } from "../snapshot";
// The working passage (SPEC §9): which proposals can be borrowed from for a passage, where the passage sits in the adopted text
// and in the text it is written on, and what it reads like with the chosen changes in. Pure: no Svelte, no DOM, no requests.
import { orderIds } from "../compute";
import { dropWithdrawn, isAncestor, selectionForMerge, type Selection } from "../select";
import { mergeEdits, rebase, type Edit, type MergeResult, type Segment, type SoftConflict } from "../merge/merge";
import { BLANK_SRC, headingContext, mapEditBlanks, mergedBlankValue, type BlankDef } from "../redline";
import type { SetSnapshot, SnapProposal } from "../snapshot";
import { editsOf } from "../merge/difflib";
import { linesOfWording, spliceRange, wordingOf } from "./split";

/** The member's local selection: the same shape as Combined's, without `present`. */
export type Sources = Pick<Selection, "ids" | "blanks" | "order">;
export const NO_SOURCES: Sources = { ids: [], blanks: {} };

const startsWithHeading = (rep: readonly string[]): boolean => (rep.find((l) => l.trim()) ?? "").startsWith("#");

/**
 * True when `e` (against the adopted text) changes lines the range `[s, t)` of the adopted text covers. A replacement counts when the
 * replaced lines overlap; an insertion counts inside the range and at either edge, unless it begins a new section (a heading), which is
 * not part of the paragraph beside it and counts only strictly inside.
 */
export function touchesRange(e: Edit, [s, t]: readonly [number, number]): boolean {
  if (e[0] !== e[1]) return e[0] < t && s < e[1];
  return startsWithHeading(e[2]) ? s < e[0] && e[0] < t : s <= e[0] && e[0] <= t;
}

type Ext = { edit: Edit; a: [number, number]; t: [number, number] };
/** Each edit's lines in the adopted text (`a`) and in the text it produces (`t`), earliest first. */
function extents(edits: readonly Edit[]): Ext[] {
  let shift = 0;
  return [...edits]
    .sort((x, y) => x[0] - y[0] || x[1] - y[1])
    .map((edit) => {
      const t: [number, number] = [edit[0] + shift, edit[0] + shift + edit[2].length];
      shift += edit[2].length - (edit[1] - edit[0]);
      return { edit, a: [edit[0], edit[1]], t };
    });
}

function mapRange(edits: readonly Edit[], range: readonly [number, number], from: "adopted" | "target"): [number, number] {
  const [s0, e0] = range;
  const ex = extents(edits);
  const f = (x: Ext) => (from === "adopted" ? x.a : x.t);
  const o = (x: Ext) => (from === "adopted" ? x.t : x.a);
  const zero = (x: Ext) => f(x)[0] === f(x)[1];
  // Whole edits only: a range never ends in the middle of a change.
  const taken = (x: Ext): boolean => {
    if (from === "adopted") return touchesRange(x.edit, range);
    const [f1, f2] = f(x);
    return zero(x) ? s0 < f1 && f1 < e0 : f1 < e0 && s0 < f2;
  };
  const hit = ex.filter(taken);
  const hitSet = new Set(hit);
  const s = Math.min(s0, ...hit.map((x) => f(x)[0]));
  const e = Math.max(e0, ...hit.map((x) => f(x)[1]));
  const delta = (x: Ext) => o(x)[1] - o(x)[0] - (f(x)[1] - f(x)[0]);
  let start = s;
  let end = e;
  for (const x of ex) {
    // The start moves past every untaken edit that ends at or before it. The end moves past every edit that ends at or before it,
    // except an untaken zero-width one sitting exactly on it: that stays on the far side.
    if (f(x)[1] <= s && !hitSet.has(x)) start += delta(x);
    if (f(x)[1] <= e && (hitSet.has(x) || !zero(x) || f(x)[0] < e)) end += delta(x);
  }
  return [start, end];
}

/** The adopted lines that pure deletions took from a passage of the edited text, with the passage's own; null when nothing was struck there. */
export function struckRange(
  edits: readonly Edit[],
  [start, end]: readonly [number, number],
  adopted: readonly string[],
): [number, number] | null {
  const hit = extents(edits)
    .filter(
      ({ a, t }) =>
        t[0] === t[1] &&
        start <= t[0] &&
        t[0] <= end &&
        // At the edge of a passage only its own paragraph's lines count: a blank line between means another paragraph went.
        (start === end || ((t[0] !== end || !!adopted[a[0]]?.trim()) && (t[0] !== start || !!adopted[a[1] - 1]?.trim()))),
    )
    .flatMap(({ a }) => a);
  if (hit.length === 0) return null;
  if (end > start) hit.push(...adoptedRange(edits, [start, end]));
  return [Math.min(...hit), Math.max(...hit)];
}

/** A range of the edited text as a range of the adopted text; an edit it touches is taken whole. */
export const adoptedRange = (edits: readonly Edit[], range: readonly [number, number]): [number, number] =>
  mapRange(edits, range, "target");
/** A range of the adopted text as a range of the edited text; an edit it touches is taken whole. */
export const targetRange = (edits: readonly Edit[], range: readonly [number, number]): [number, number] =>
  mapRange(edits, range, "adopted");

/** The target and its ancestors: what the member is already writing on, never offered as a source to borrow. */
export function lineageOf(set: SetSnapshot, target?: SnapProposal): Set<string> {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  const out = new Set<string>();
  for (let cur = target; cur && !out.has(cur.id); cur = cur.parentId === undefined ? undefined : byId.get(cur.parentId)) out.add(cur.id);
  return out;
}

const leftOut = (p: SnapProposal | undefined): boolean => p?.behind?.result === "conflict";

/** The proposals Combined would merge for these sources and this target, in merge order (SPEC §6). */
export function mergeIdsFor(set: SetSnapshot, target: SnapProposal | undefined, sources: Sources): string[] {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  const asked = target && !sources.ids.includes(target.id) ? [...sources.ids, target.id] : sources.ids;
  const ids = target ? set.proposals.map((p) => p.id).filter((id) => asked.includes(id)) : [...asked];
  const merge = selectionForMerge(byId, ids).filter((id) => !leftOut(byId.get(id)));
  return orderIds(merge, sources.order);
}

export type Offer = { id: string; state: "selectable" | "included" | "left-out"; via?: string };

/** Every proposal with an edit that touches one of the (adopted) ranges, once, in proposal order (SPEC §9 Working passage). */
export function offersFor(
  set: SetSnapshot,
  target: SnapProposal | undefined,
  ranges: ReadonlyArray<{ docId: string; range: readonly [number, number] }>,
  sources: Sources,
): Offer[] {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  const lineage = lineageOf(set, target);
  const live = new Set(
    dropWithdrawn(
      byId,
      set.proposals.map((p) => p.id),
    ).ids,
  );
  const out: Offer[] = [];
  for (const p of set.proposals) {
    if (!live.has(p.id) || (p.state !== "open" && !lineage.has(p.id))) continue;
    if (
      !ranges.some(({ docId, range }) => {
        const edits = p.edits[docId] ?? [];
        if (edits.some((e) => touchesRange(e, range))) return true;
        if (!edits.some((e) => e[2].some((l) => HEADING.test(l)) || e[0] !== e[1])) return false;
        const base = splitlines(set.documents.find((d) => d.id === docId)?.base.text ?? "");
        if (!edits.some((e) => e[2].some((l) => HEADING.test(l)) || base.slice(e[0], e[1]).some((l) => HEADING.test(l)))) return false;
        const projection = projectNumbering(
          base,
          set.config.documents?.find((d) => d.id === docId)?.structure,
          mergeEdits(base, [[p.id, [...edits]]]),
        );
        const heading = provisionAt(projection, range[0]);
        return !!heading?.adoptedLabel && heading.adoptedLabel !== heading.resultLabel;
      })
    )
      continue;
    const through = sources.ids.find((id) => !sources.ids.includes(p.id) && isAncestor(byId, p.id, id));
    if (lineage.has(p.id)) out.push({ id: p.id, state: "included", via: target!.id });
    else if (through !== undefined) out.push({ id: p.id, state: "included", via: through });
    else out.push({ id: p.id, state: leftOut(p) ? "left-out" : "selectable" });
  }
  return out;
}

/** A conflict's resolution: the id of the side whose wording is used, or `"current"` for the target's own wording of the passage. */
export type Choice = string;
type PassageConflict = {
  /** Stable while the same proposals conflict over the same lines: a choice is kept under it, and a reshaped conflict starts open. */
  key: string;
  base: [number, number];
  /** The same lines in the text the passage is written on. */
  target: [number, number];
  sides: Array<{ id: string; lines: string[]; current: boolean }>;
  /** The target's own wording of these lines. */
  current: string[];
  heading: string;
  choice?: Choice;
};
export type PassageView = {
  /** Adopted lines the passage covers once every change touching it is whole. */
  span: [number, number];
  /** `span`, widened to where a kept insertion was merged: the lines Redline may draw. */
  visible: [number, number];
  /** The same lines in the text the passage is written on. */
  targetSpan: [number, number];
  /** Combined's segments, with the changes outside `span` turned back into base. */
  segments: Segment[];
  displaySegments?: Segment[];
  /** True when a change other than the target's own is inside the span. */
  contributes: boolean;
  conflicts: PassageConflict[];
  soft: SoftConflict[];
  /** The target's own wording of the span. */
  current: string;
  /** The span as the selected changes would leave it, a conflict reading as the current wording until it is chosen. */
  wording: string;
  /** Blanks of a proposal outside the target's line that are still unpicked in `wording`. */
  borrowed: Array<{ owner: string; name: string; label: string }>;
};

/**
 * Where a pure insertion sits for a range: the merge keeps it at its leftmost equivalent position (SPEC §6 step 2), which can be on
 * the far side of blank lines from the paragraph it belongs beside. Slide it right over blank lines (the lines rotate with it) to the
 * first position that touches the range; null when none does.
 */
export function placedInsertion(
  base: readonly string[],
  at: number,
  rep: readonly string[],
  range: readonly [number, number],
): { at: number; lines: string[] } | null {
  let pos = at;
  let lines = [...rep];
  for (;;) {
    if (touchesRange([pos, pos, lines], range)) return { at: pos, lines };
    if (!(lines.length > 0 && lines[0] === "" && pos < base.length && base[pos] === "")) return null;
    lines = [...lines.slice(1), ""];
    pos += 1;
  }
}

/** True when a changed segment replaces or conflicts over lines the range covers (an insertion never grows a range). */
const growsInto = (s: Segment, [a, b]: readonly [number, number]): boolean =>
  s.kind === "edit" ? s.base[0] !== s.base[1] && s.base[0] < b && a < s.base[1] : s.kind === "conflict" && s.base[0] < b && a < s.base[1];

/** Two wordings that file as the same lines (blank runs and the edges of the text do not count). */
export const sameWording = (a: string, b: string): boolean => JSON.stringify(linesOfWording(a)) === JSON.stringify(linesOfWording(b));

/**
 * The passage's view of a merge (SPEC §9 Working passage). `range` is in the lines of the text the passage is written on; `merged` is the
 * document merged over `mergeIdsFor(...)`, so it holds the target's own changes too.
 */
export function passageView(o: {
  docId: string;
  base: string[];
  target: string[];
  targetEdits: readonly Edit[];
  range: readonly [number, number];
  merged: MergeResult;
  numbering?: Projection;
  lineage: ReadonlySet<string>;
  choices: Readonly<Record<string, Choice>>;
  picks: Sources["blanks"];
  blanks: Record<string, Record<string, BlankDef>>;
}): PassageView {
  const { base, target, merged, lineage } = o;
  const opened = adoptedRange(o.targetEdits, o.range);
  let span = opened;
  for (let grown = true; grown;) {
    grown = false;
    for (const s of merged.segments) {
      if (s.kind === "base" || !growsInto(s, span)) continue;
      const next: [number, number] = [Math.min(span[0], s.base[0]), Math.max(span[1], s.base[1])];
      if (next[0] !== span[0] || next[1] !== span[1]) {
        span = next;
        grown = true;
      }
    }
  }
  // Until a change grows it, the passage is exactly the lines it was opened on (a selection can end inside one of the target's own changes).
  const targetSpan: [number, number] =
    span[0] === opened[0] && span[1] === opened[1] ? [o.range[0], o.range[1]] : targetRange(o.targetEdits, span);
  const here = span;
  const place = (s: Segment) => (s.kind === "edit" && s.base[0] === s.base[1] ? placedInsertion(base, s.base[0], s.lines, here) : null);
  const kept = (s: Segment) =>
    s.kind === "base" ? false : s.kind === "edit" && s.base[0] === s.base[1] ? place(s) !== null : growsInto(s, here);
  const segments = merged.segments.flatMap((s): Segment[] =>
    s.kind === "base" || kept(s) ? [s] : s.base[0] === s.base[1] ? [] : [{ kind: "base", base: s.base }],
  );
  // Redline shows the merge's own positions, so what it may show includes where a kept insertion was merged.
  const visible: [number, number] = [span[0], span[1]];
  for (const s of segments)
    if (s.kind === "edit" && s.base[0] === s.base[1]) {
      visible[0] = Math.min(visible[0], s.base[0]);
      visible[1] = Math.max(visible[1], s.base[1]);
    }
  const ownerIds = (ids: string[]) => ids.filter((id) => !lineage.has(id));
  const contributes = segments.some((s) =>
    (s.kind === "edit" ? s.from : s.kind === "conflict" ? s.sides.map((x) => x.id) : []).some((id) => !lineage.has(id)),
  );

  const conflicts: PassageConflict[] = [];
  const borrowed: PassageView["borrowed"] = [];
  const marker = new RegExp(BLANK_SRC, "g");
  const fillBlank = (match: string, name: string, from: string[]): string => {
    const owners = ownerIds(from);
    const value = mergedBlankValue(name, owners, o.picks, o.blanks);
    if (value !== undefined) return value;
    for (const owner of owners) {
      if (!Object.hasOwn(o.blanks[owner] ?? {}, name) || borrowed.some((b) => b.owner === owner && b.name === name)) continue;
      borrowed.push({ owner, name, label: o.blanks[owner]![name]!.label || name });
    }
    return match;
  };
  // The span's lines: base lines, with each kept change at its place (an insertion before a replacement that starts at the same line).
  const pieces: Array<{ at: number; end: number; lines: string[] }> = [];
  for (const s of segments) {
    if (s.kind === "base") continue;
    if (s.kind === "edit") {
      const placed = place(s);
      pieces.push({
        at: placed?.at ?? s.base[0],
        end: placed ? placed.at : s.base[1],
        lines: mapEditBlanks(placed ? { ...s, lines: placed.lines } : s, fillBlank),
      });
      continue;
    }
    const t = targetRange(o.targetEdits, s.base);
    const current = target.slice(t[0], t[1]);
    const sides = s.sides.map((x) => ({
      id: x.id,
      lines: x.lines,
      current: x.lines.length === current.length && x.lines.every((l, i) => l === current[i]),
    }));
    // The key holds what each side says, so a side revised in place starts the conflict open again (a choice was of the old wording).
    const key = `${o.docId}:${s.base[0]}-${s.base[1]}:${s.sides.map((x) => x.id).join(",")}:${JSON.stringify(s.sides.map((x) => x.lines))}`;
    const asked = Object.hasOwn(o.choices, key) ? o.choices[key] : undefined;
    const choice = asked === "current" || sides.some((x) => x.id === asked) ? asked : undefined;
    conflicts.push({
      key,
      base: s.base,
      target: t,
      sides,
      current,
      heading:
        headingContext(base, s.base[0], s.base[1] > s.base[0])
          .at(-1)
          ?.replace(/^#{2,3} /, "") ?? "",
      ...(choice !== undefined && { choice }),
    });
    const side = sides.find((x) => x.id === choice);
    pieces.push({
      at: s.base[0],
      end: s.base[1],
      lines: side && !side.current ? side.lines.map((l) => l.replace(marker, (m, name: string) => fillBlank(m, name, [side.id]))) : current,
    });
  }
  pieces.sort((x, y) => x.at - y.at || +(x.end !== x.at) - +(y.end !== y.at));
  const lines: string[] = [];
  let i = span[0];
  for (const pc of pieces) {
    if (pc.at > i) lines.push(...base.slice(i, pc.at));
    lines.push(...pc.lines);
    i = Math.max(i, pc.end);
  }
  lines.push(...base.slice(i, span[1]));
  const soft = merged.soft.filter(
    (x) => placedInsertion(base, x.a_range[0], x.a_lines, here) !== null && placedInsertion(base, x.b_range[0], x.b_lines, here) !== null,
  );
  const current = wordingOf(target, targetSpan[0], targetSpan[1]);
  const displaySegments =
    o.numbering?.replacements.size && o.numbering.cleanLines ? numberedSegments(merged.segments, o.numbering, kept) : undefined;
  return {
    span,
    visible,
    targetSpan,
    segments,
    displaySegments,
    contributes,
    conflicts,
    soft,
    current,
    wording: contributes ? wordingOf(lines, 0, lines.length) : current,
    borrowed,
  };
}

export type ConflictState = "chosen" | "reworded" | "open" | "outside";
/** How many times `needle` occurs in `hay`. */
const occurrences = (hay: string, needle: string): number => (needle === "" ? 0 : hay.split(needle).length - 1);
/**
 * Where each conflict stands. A conflict outside the span the member's wording covers is not in the proposal. Otherwise it is chosen,
 * or reworded (the member's wording holds fewer copies of its current lines than the text it was written on, so a sentence that
 * also appears elsewhere does not hide the rewording), or open. A conflict with no current wording of its own has nothing to
 * reword: only a choice reconciles it. With `seen` (the conflicts the member has had in front of them while typing), a rewording
 * settles only a conflict they saw: one that appeared since (a source joined, a revision was accepted) is open again.
 */
export function conflictStates(
  view: PassageView,
  target: readonly string[],
  typed?: { text: string; targetSpan: readonly [number, number]; seen?: ReadonlySet<string> },
): Record<string, ConflictState> {
  const out: Record<string, ConflictState> = {};
  for (const c of view.conflicts) {
    const own = wordingOf(c.current, 0, c.current.length);
    if (typed && !(typed.targetSpan[0] <= c.target[0] && c.target[1] <= typed.targetSpan[1])) out[c.key] = "outside";
    else if (c.choice !== undefined) out[c.key] = "chosen";
    else if (
      typed &&
      (typed.seen === undefined || typed.seen.has(c.key)) &&
      occurrences(typed.text, own) < occurrences(wordingOf(target, typed.targetSpan[0], typed.targetSpan[1]), own)
    )
      out[c.key] = "reworded";
    else out[c.key] = "open";
  }
  return out;
}

/** Pairs of passage keys whose spans overlap in one document. */
export function overlappingSpans(
  spans: ReadonlyArray<{ key: number; docId: string; span: readonly [number, number] }>,
): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  spans.forEach((a, i) =>
    spans.slice(i + 1).forEach((b) => {
      if (a.docId === b.docId && a.span[0] < b.span[1] && b.span[0] < a.span[1]) out.push([a.key, b.key]);
    }),
  );
  return out;
}

/** What a conflict's state says in words (the heading of its block and the line in the conflict summary). */
export function conflictWords(c: { choice?: string; sides: Array<{ id: string; current: boolean }> }, state: ConflictState): string {
  if (state === "chosen") {
    const side = c.sides.find((x) => x.id === c.choice);
    return side && !side.current ? `Reconciled here: #${side.id}’s wording` : "Reconciled here: the current wording";
  }
  return state === "reworded"
    ? "Reconciled in your wording"
    : state === "outside"
      ? "Not in this proposal"
      : "Choose a version or reword it";
}

/** The member's own wording in a comparison: a contributor that is never a proposal, so it never becomes a link or a save id. */
export const LOCAL = "~mine";

export type Comparison = {
  /** The passage with the member's wording and the selected changes together. */
  view: PassageView;
  /** What the passage reads as when every conflict is settled; null while one is open. */
  wording: string | null;
  /** Conflicts still open: while any is, there is no clean wording. */
  open: number;
  /** Who the passage's changes come from, in order of appearance (`LOCAL` is the member). */
  contributors: string[];
};

/**
 * A run of lines replaced by as many lines is one change per line, as the sentence-level merge sees it: otherwise a change the member
 * shares with a selected proposal would be swallowed by the neighbouring sentence they also changed, and read as a conflict.
 */
const perLine = (base: readonly string[], edits: readonly Edit[]): Edit[] =>
  edits.flatMap(([a, b, rep]): Edit[] =>
    b - a === rep.length && b - a > 1
      ? rep.flatMap((line, i): Edit[] => (base[a + i] === line ? [] : [[a + i, a + i + 1, [line]]]))
      : [[a, b, rep]],
  );

/**
 * Split each of the member's hunks wherever it reproduces another side's edit word for word, so that edit is the same change on both
 * sides of the merge (and shared, not in conflict). The rest of a hunk is split per line (`perLine`).
 */
function alignTo(hunks: readonly Edit[], base: readonly string[], anchors: readonly Edit[]): Edit[] {
  const out: Edit[] = [];
  const place = ([a, b, rep]: Edit, left: readonly Edit[]): void => {
    for (let i = 0; i < left.length; i++) {
      const [x, y, r] = left[i]!;
      if (r.length === 0 || x < a || y > b) continue;
      const same = (q: number) => r.every((l, k) => rep[q + k] === l);
      let p = -1;
      for (let q = 0; q + r.length <= rep.length; q++) {
        if (same(q) && (x !== a || q === 0) && (y !== b || q + r.length === rep.length)) {
          p = q;
          break;
        }
      }
      if (p < 0) continue;
      const rest = left.filter((_, j) => j !== i);
      if (x > a || p > 0) place([a, x, rep.slice(0, p)], rest);
      out.push([x, y, [...r]]);
      if (y < b || p + r.length < rep.length) place([y, b, rep.slice(p + r.length)], rest);
      return;
    }
    out.push(...perLine(base, [[a, b, rep]]));
  };
  hunks.forEach((h) => place(h, anchors));
  return out;
}

const contributorsOf = (segments: readonly Segment[]): string[] => [
  ...new Set(segments.flatMap((s) => (s.kind === "edit" ? s.from : s.kind === "conflict" ? s.sides.map((x) => x.id) : []))),
];

/**
 * The result of the member's wording and the selected changes together (SPEC §9 Working passage). With nothing typed the field
 * follows the selection, so the comparison is `view` itself. Once the member has typed, their wording takes the place of the target's
 * own changes over the lines it replaces and is merged with every selected change as one more side. A conflict the member settled
 * (chose a side, or reworded) is theirs to settle: the sides that conflicted there are set aside and their wording stands in the
 * field; every other overlap stays a conflict. `view` is the passage as the sources alone make it (`passageView`), whose conflicts
 * carry those choices. A shortcut: the merge runs over the whole document on each keystroke, as the editor's own preview already
 * does; narrow it to the passage if a long document makes typing slow.
 */
export function comparePassage(o: {
  docId: string;
  base: string[];
  target: string[];
  targetEdits: readonly Edit[];
  view: PassageView;
  structure?: DocDef["structure"];
  /** `mergeIdsFor(...)`: the merge order, target included. */
  ids: readonly string[];
  lineage: ReadonlySet<string>;
  /** The target's id, which an unchanged part of the member's wording is credited to. */
  targetId?: string;
  edits: (id: string) => readonly Edit[];
  typed?: { text: string; targetSpan: readonly [number, number]; seen?: ReadonlySet<string> };
  picks: Sources["blanks"];
  blanks: Record<string, Record<string, BlankDef>>;
}): Comparison {
  const { view, base } = o;
  if (!o.typed) {
    const open = view.conflicts.filter((c) => c.choice === undefined).length;
    return { view, wording: open === 0 ? view.wording : null, open, contributors: contributorsOf(view.segments) };
  }
  const [ts0, ts1] = o.typed.targetSpan;
  // The lines of the adopted text the member's wording replaces: a change of the target it touches is taken whole, so the slice of
  // the target they are written on is widened the same way.
  const [d0, d1] = adoptedRange(o.targetEdits, [ts0, ts1]);
  const [tt0, tt1] = targetRange(o.targetEdits, [d0, d1]);
  const inside = (x: Ext) => (x.t[0] === x.t[1] ? ts0 < x.t[0] && x.t[0] < ts1 : x.t[0] < ts1 && ts0 < x.t[1]);
  const ext = extents(o.targetEdits);
  const anchors: Edit[] = [...o.targetEdits, ...o.ids.filter((id) => !o.lineage.has(id)).flatMap((id) => [...o.edits(id)])];
  const slice = spliceRange(o.target.slice(tt0, tt1), ts0 - tt0, ts1 - tt0, o.typed.text);
  const draft: Edit[] = [
    ...ext.filter((x) => !inside(x) && x.a[1] <= d0).map((x) => x.edit),
    ...alignTo(
      editsOf(base.slice(d0, d1), slice).map(([a, b, rep]): Edit => [a + d0, b + d0, rep]),
      base,
      anchors,
    ),
    ...ext.filter((x) => !inside(x) && x.a[1] > d0).map((x) => x.edit),
  ];
  const states = conflictStates(view, o.target, {
    text: o.typed.text,
    targetSpan: [ts0, ts1],
    ...(o.typed.seen && { seen: o.typed.seen }),
  });
  const settled = view.conflicts.filter((c) => states[c.key] === "chosen" || states[c.key] === "reworded");
  const drafted = new Set(draft.map((e) => JSON.stringify(e)));
  // A chosen side whose very edit is in the member's wording keeps its place (and its credit); every other side there is set aside.
  const set = (id: string, e: Edit) =>
    settled.some(
      (c) =>
        c.sides.some((x) => x.id === id) && e[0] >= c.base[0] && e[1] <= c.base[1] && !(c.choice === id && drafted.has(JSON.stringify(e))),
    );
  const sides: Array<[string, Edit[]]> = [];
  let placed = false;
  for (const id of o.ids) {
    if (o.lineage.has(id)) {
      if (!placed) sides.push([LOCAL, draft]);
      placed = true;
    } else sides.push([id, o.edits(id).filter((e) => !set(id, e))]);
  }
  if (!placed) sides.unshift([LOCAL, draft]);
  const merged = mergeEdits(base, sides);
  // What the member left as the target wrote it is the target's, not theirs: what the merge would hold with the target's own edits in their place.
  const mine = new Set(
    (o.targetId === undefined
      ? []
      : mergeEdits(
          base,
          sides.map(([id, e]): [string, Edit[]] => [id, id === LOCAL ? [...o.targetEdits] : e]),
        ).segments
    ).flatMap((s) => (s.kind === "edit" && s.from.includes(LOCAL) ? [JSON.stringify([s.base[0], s.base[1], s.lines])] : [])),
  );
  const credited: MergeResult = {
    soft: merged.soft,
    segments: merged.segments.map((s) =>
      s.kind === "edit" && o.targetId !== undefined && s.from.includes(LOCAL) && mine.has(JSON.stringify([s.base[0], s.base[1], s.lines]))
        ? { ...s, from: [...new Set(s.from.map((id) => (id === LOCAL ? o.targetId! : id)))] }
        : s,
    ),
  };
  const compared = passageView({
    docId: o.docId,
    base,
    target: base,
    targetEdits: [],
    range: [d0, d1],
    merged: credited,
    numbering: projectNumbering(base, o.structure, credited),
    lineage: new Set(),
    choices: {},
    picks: o.picks,
    blanks: o.blanks,
  });
  const open = compared.conflicts.length;
  return { view: compared, wording: open === 0 ? compared.wording : null, open, contributors: contributorsOf(compared.segments) };
}

/**
 * What the chosen proposals change in the text the passage is written on, for a passage of a proposal: read against the adopted text, the
 * proposal's own changes would be drawn as theirs. `mine` is the member's wording of the same text. Null where they do not fit it, or
 * each other: the caller then draws the passage with its conflicts (`PassageView`).
 */
export function overTarget(o: {
  adopted: string[];
  target: string[];
  /** Each one's own text of the document; `below`: an amendment to the target, written on it. */
  sources: ReadonlyArray<{ id: string; text: string[]; below: boolean }>;
  mine?: string[];
}): Segment[] | null {
  const sides: Array<[string, Edit[]]> = [];
  for (const { id, text, below } of o.sources) {
    const edits = below ? editsOf(o.target, text) : rebase(o.adopted, o.target, text).edits;
    if (!edits) return null;
    if (edits.length) sides.push([id, edits]);
  }
  if (o.mine)
    sides.push([
      LOCAL,
      alignTo(
        editsOf(o.target, o.mine),
        o.target,
        sides.flatMap(([, edits]) => edits),
      ),
    ]);
  const { segments } = mergeEdits(o.target, sides);
  return segments.some((s) => s.kind === "conflict") ? null : segments;
}
