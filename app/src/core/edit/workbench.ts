// The working passage (SPEC §9; #43): which proposals can be borrowed from for a passage, where the passage sits in the adopted text
// and in the text it is written on, and what it reads like with the chosen changes in. Pure: no Svelte, no DOM, no requests.
import { orderIds } from "../compute";
import { dropWithdrawn, isAncestor, selectionForMerge, type Selection } from "../select";
import type { Edit, MergeResult, Segment, SoftConflict } from "../merge/merge";
import { BLANK_SRC, headingContext, mergedBlankValue, type BlankDef } from "../redline";
import type { SetSnapshot, SnapProposal } from "../snapshot";
import { linesOfWording, wordingOf } from "./split";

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
  return [...edits].sort((x, y) => x[0] - y[0] || x[1] - y[1]).map((edit) => {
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

/** A range of the edited text as a range of the adopted text; an edit it touches is taken whole. */
export const adoptedRange = (edits: readonly Edit[], range: readonly [number, number]): [number, number] => mapRange(edits, range, "target");
/** A range of the adopted text as a range of the edited text; an edit it touches is taken whole. */
export const targetRange = (edits: readonly Edit[], range: readonly [number, number]): [number, number] => mapRange(edits, range, "adopted");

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
export function offersFor(set: SetSnapshot, target: SnapProposal | undefined, ranges: ReadonlyArray<{ docId: string; range: readonly [number, number] }>, sources: Sources): Offer[] {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  const lineage = lineageOf(set, target);
  const live = new Set(dropWithdrawn(byId, set.proposals.map((p) => p.id)).ids);
  const out: Offer[] = [];
  for (const p of set.proposals) {
    if (!live.has(p.id) || (p.state !== "open" && !lineage.has(p.id))) continue;
    if (!ranges.some(({ docId, range }) => (p.edits[docId] ?? []).some((e) => touchesRange(e, range)))) continue;
    const through = sources.ids.find((id) => !sources.ids.includes(p.id) && isAncestor(byId, p.id, id));
    if (lineage.has(p.id)) out.push({ id: p.id, state: "included", via: target!.id });
    else if (through !== undefined) out.push({ id: p.id, state: "included", via: through });
    else out.push({ id: p.id, state: leftOut(p) ? "left-out" : "selectable" });
  }
  return out;
}

/** A conflict's resolution: the id of the side whose wording is used, or `"current"` for the target's own wording of the passage. */
export type Choice = string;
export type PassageConflict = {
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
function placedInsertion(base: readonly string[], at: number, rep: readonly string[], range: readonly [number, number]): { at: number; lines: string[] } | null {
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
  lineage: ReadonlySet<string>;
  choices: Readonly<Record<string, Choice>>;
  picks: Sources["blanks"];
  blanks: Record<string, Record<string, BlankDef>>;
}): PassageView {
  const { base, target, merged, lineage } = o;
  const opened = adoptedRange(o.targetEdits, o.range);
  let span = opened;
  for (let grown = true; grown; ) {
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
  const targetSpan: [number, number] = span[0] === opened[0] && span[1] === opened[1] ? [o.range[0], o.range[1]] : targetRange(o.targetEdits, span);
  const here = span;
  const place = (s: Segment) => (s.kind === "edit" && s.base[0] === s.base[1] ? placedInsertion(base, s.base[0], s.lines, here) : null);
  const kept = (s: Segment) => (s.kind === "base" ? false : s.kind === "edit" && s.base[0] === s.base[1] ? place(s) !== null : growsInto(s, here));
  const segments = merged.segments.flatMap((s): Segment[] => (s.kind === "base" || kept(s) ? [s] : s.base[0] === s.base[1] ? [] : [{ kind: "base", base: s.base }]));
  // Redline shows the merge's own positions, so what it may show includes where a kept insertion was merged.
  const visible: [number, number] = [span[0], span[1]];
  for (const s of segments) if (s.kind === "edit" && s.base[0] === s.base[1]) { visible[0] = Math.min(visible[0], s.base[0]); visible[1] = Math.max(visible[1], s.base[1]); }
  const ownerIds = (ids: string[]) => ids.filter((id) => !lineage.has(id));
  const contributes = segments.some((s) => (s.kind === "edit" ? s.from : s.kind === "conflict" ? s.sides.map((x) => x.id) : []).some((id) => !lineage.has(id)));

  const conflicts: PassageConflict[] = [];
  const borrowed: PassageView["borrowed"] = [];
  const marker = new RegExp(BLANK_SRC, "g");
  const fill = (text: string, from: string[]): string => {
    const owners = ownerIds(from);
    if (owners.length === 0) return text;
    return text.replace(marker, (m, name: string) => {
      const value = mergedBlankValue(name, owners, o.picks, o.blanks);
      if (value !== undefined) return value;
      const owner = owners.find((id) => Object.hasOwn(o.blanks[id] ?? {}, name));
      if (owner !== undefined && !borrowed.some((b) => b.owner === owner && b.name === name)) borrowed.push({ owner, name, label: o.blanks[owner]![name]!.label || name });
      return m;
    });
  };
  // The span's lines: base lines, with each kept change at its place (an insertion before a replacement that starts at the same line).
  const pieces: Array<{ at: number; end: number; lines: string[] }> = [];
  for (const s of segments) {
    if (s.kind === "base") continue;
    if (s.kind === "edit") {
      const placed = place(s);
      pieces.push({ at: placed?.at ?? s.base[0], end: placed ? placed.at : s.base[1], lines: (placed?.lines ?? s.lines).map((l) => fill(l, s.from)) });
      continue;
    }
    const t = targetRange(o.targetEdits, s.base);
    const current = target.slice(t[0], t[1]);
    const sides = s.sides.map((x) => ({ id: x.id, lines: x.lines, current: x.lines.length === current.length && x.lines.every((l, i) => l === current[i]) }));
    const key = `${o.docId}:${s.base[0]}-${s.base[1]}:${s.sides.map((x) => x.id).join(",")}`;
    const asked = Object.hasOwn(o.choices, key) ? o.choices[key] : undefined;
    const choice = asked === "current" || sides.some((x) => x.id === asked) ? asked : undefined;
    conflicts.push({ key, base: s.base, target: t, sides, current, heading: headingContext(base, s.base[0], s.base[1] > s.base[0]).at(-1)?.replace(/^#{2,3} /, "") ?? "", ...(choice !== undefined && { choice }) });
    const side = sides.find((x) => x.id === choice);
    pieces.push({ at: s.base[0], end: s.base[1], lines: side && !side.current ? side.lines.map((l) => fill(l, [side.id])) : current });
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
  const soft = merged.soft.filter((x) => placedInsertion(base, x.a_range[0], x.a_lines, here) !== null && placedInsertion(base, x.b_range[0], x.b_lines, here) !== null);
  const current = wordingOf(target, targetSpan[0], targetSpan[1]);
  return { span, visible, targetSpan, segments, contributes, conflicts, soft, current, wording: contributes ? wordingOf(lines, 0, lines.length) : current, borrowed };
}

export type ConflictState = "chosen" | "reworded" | "open" | "outside";
/** How many times `needle` occurs in `hay`. */
const occurrences = (hay: string, needle: string): number => (needle === "" ? 0 : hay.split(needle).length - 1);
/**
 * Where each conflict stands. A conflict outside the span the member's wording covers is not in the motion. Otherwise it is chosen,
 * or reworded (the member's wording holds fewer copies of its current lines than the text it was written on, so a sentence that
 * also appears elsewhere does not hide the rewording), or open. A conflict with no current wording of its own has nothing to
 * reword: only a choice reconciles it.
 */
export function conflictStates(view: PassageView, target: readonly string[], typed?: { text: string; targetSpan: readonly [number, number] }): Record<string, ConflictState> {
  const out: Record<string, ConflictState> = {};
  for (const c of view.conflicts) {
    const own = wordingOf(c.current, 0, c.current.length);
    if (typed && !(typed.targetSpan[0] <= c.target[0] && c.target[1] <= typed.targetSpan[1])) out[c.key] = "outside";
    else if (c.choice !== undefined) out[c.key] = "chosen";
    else if (typed && occurrences(typed.text, own) < occurrences(wordingOf(target, typed.targetSpan[0], typed.targetSpan[1]), own)) out[c.key] = "reworded";
    else out[c.key] = "open";
  }
  return out;
}

/** Pairs of passage keys whose spans overlap in one document. */
export function overlappingSpans(spans: ReadonlyArray<{ key: number; docId: string; span: readonly [number, number] }>): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  spans.forEach((a, i) => spans.slice(i + 1).forEach((b) => {
    if (a.docId === b.docId && a.span[0] < b.span[1] && b.span[0] < a.span[1]) out.push([a.key, b.key]);
  }));
  return out;
}

/** What a conflict's state says in words (the heading of its block and the line in the conflict summary). */
export function conflictWords(c: { choice?: string; sides: Array<{ id: string; current: boolean }> }, state: ConflictState): string {
  if (state === "chosen") {
    const side = c.sides.find((x) => x.id === c.choice);
    return side && !side.current ? `Reconciled here: #${side.id}’s wording` : "Reconciled here: the current wording";
  }
  return state === "reworded" ? "Reconciled in your wording" : state === "outside" ? "Not in this motion" : "Choose a version or reword it";
}
