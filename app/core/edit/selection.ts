// What a selection or a proposal's change means as source-line ranges (SPEC §9 Highlight to edit). Pure; no Svelte, no DOM.
import { wordingOf } from "./split";
import { HEADING, paragraphAt } from "../outline";
import { editsOf, type Edit } from "../merge/difflib";
import { rebase, splitlines } from "../merge/merge";
import type { SetSnapshot, SnapProposal } from "../snapshot";
import { applyEdits, baseTextFor, effectiveText, newBaseText, ownParent } from "./draft";
import { autoTitle, type Titled } from "../autoTitle";
import { touches } from "./passage";

type Highlight = { text: string; block?: { text: string; start: number } };

/** Where the highlighted words sit in `wording`, when that is one place only. */
export function highlightIn(wording: string, highlight: Highlight | undefined): [number, number] | null {
  if (typeof highlight?.text !== "string" || !highlight.text.trim()) return null;
  const { text, block } = highlight;
  // The rendered paragraph gives the selected occurrence even when its wording repeats within the field.
  if (
    typeof block?.text === "string" &&
    Number.isSafeInteger(block.start) &&
    block.start >= 0 &&
    block.text.startsWith(text, block.start)
  ) {
    const at = wording.indexOf(block.text);
    if (at >= 0 && wording.indexOf(block.text, at + 1) < 0) return [at + block.start, at + block.start + text.length];
  }
  const found = wording.indexOf(text);
  return found >= 0 && wording.indexOf(text, found + 1) < 0 ? [found, found + text.length] : null;
}

/** A passage the editor opens on: 0-based source lines `[start, end)`. A section or article is inserted at `start`. */
export type Seed = {
  docId: string;
  start: number;
  end: number;
  baseSha?: string;
  section?: boolean | "article";
  highlight?: Highlight;
  /** The whole section, heading included, struck: the wording starts empty. */ strike?: true;
  /** One heading line, whose name alone is typed. */ rename?: true;
  /** The wording starts typed with this. */ text?: string;
  /** Wording the editor opened with (`text`) that a strike or a widened box took in, so it may open in its place again. */ over?: string[];
};

/** What the rendered document says a selection touched: whole paragraphs of the comparison text, and changed hunks with their owners. */
export type Hit = {
  paras: Array<[number, number]>;
  hunks: Array<{ start: number; end: number; owners: string[]; parentRelative?: boolean }>;
};

/** What the popover reports about a selection: the passage it quotes, the document it is in, and what it touched. */
export type SelectionHit = Hit & { quote: string; docId?: string; highlight?: Highlight };

/**
 * True when an edit changes lines the selection `[s, t)` covers; an insertion counts only strictly inside it, so a proposal that adds a
 * sentence next to the selected paragraph is not offered as one to comment on.
 */
export const overlaps = (e: Edit, s: number, t: number): boolean => (e[0] === e[1] ? s < e[0] && e[0] < t : e[0] < t && e[1] > s);

/** True when `e` is part of the changed hunk `h` that was drawn; unlike `overlaps` an insertion at the hunk's edge is its own. */
export const touchesHunk = (e: Edit, h: { start: number; end: number }): boolean =>
  e[0] === e[1] ? h.start <= e[0] && e[0] <= h.end : e[0] < h.end && e[1] > h.start;

/** The comparison-text range a selection covers: its first paragraph's start to its last paragraph's end, blank lines between included. */
export function selectedParagraphRange(hit: Hit): [number, number] | null {
  if (hit.paras.length === 0) return null;
  return [Math.min(...hit.paras.map((p) => p[0])), Math.max(...hit.paras.map((p) => p[1]))];
}

/** Map a passage in the edited text back to a contiguous, unchanged passage in the adopted text. */
export function unchangedSourceRange([start, end]: [number, number], edits: readonly Edit[]): [number, number] | null {
  let shift = 0;
  for (const [from, to, replacement] of edits) {
    const editedStart = from + shift;
    if (editedStart >= end) break;
    if (editedStart + replacement.length > start) return null;
    shift += replacement.length - (to - from);
  }
  return [start - shift, end - shift];
}

/** Open proposals that change lines `[s, t)` of `docId`, in the order given. */
export const proposalsTouching = (set: SetSnapshot, docId: string, s: number, t: number): SnapProposal[] =>
  set.proposals.filter((p) => p.state === "open" && (p.edits[docId] ?? []).some((e) => overlaps(e, s, t)));

/** Merge ranges that overlap or touch. */
export function mergeRanges(ranges: ReadonlyArray<readonly [number, number]>): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const [a, b] of [...ranges].sort((x, y) => x[0] - y[0] || x[1] - y[1])) {
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/**
 * Where a proposal's edits sit in its own text of the document: the paragraphs each kept edit's lines stand in, after the earlier edits
 * moved things. A pure
 * deletion has no lines left, so it opens on the rest of the paragraph it cut into; whole paragraphs struck stay an insertion point.
 */
export function changedSeeds(
  set: SetSnapshot,
  p: SnapProposal,
  docId: string,
  keep: (e: Edit) => boolean = () => true,
  edits: readonly Edit[] = p.edits[docId] ?? [],
  /** Set when `edits` are against this parent's text, not the adopted one. */
  parent?: SnapProposal,
): Seed[] {
  const lines = splitlines(effectiveText(set, p, docId));
  const doc = set.documents.find((d) => d.id === docId);
  const sha = doc?.base.sha;
  const base = splitlines(parent ? effectiveText(set, parent, docId) : (doc?.base.text ?? ""));
  // A cut inside a paragraph opens the rest of it; whole blocks struck leave the place they were, not a neighbour.
  const partial = ([s, t]: Edit): boolean =>
    [s, t - 1].some((i) => {
      const para = paragraphAt(base, i);
      return para !== null && (para[0] < s || para[1] > t);
    });
  let shift = 0;
  const ranges: Array<[number, number]> = [];
  for (const e of [...edits].sort((x, y) => x[0] - y[0])) {
    const start = e[0] + shift;
    const end = start + e[2].length;
    shift += e[2].length - (e[1] - e[0]);
    if (!keep(e)) continue;
    const around = end > start || !partial(e) ? null : (paragraphAt(lines, start) ?? (start > 0 ? paragraphAt(lines, start - 1) : null));
    // Sentences added or changed inside a paragraph open the whole of it: alone in the box they read as all that would be left.
    ranges.push(
      around ?? (end > start ? [paragraphAt(lines, start)?.[0] ?? start, paragraphAt(lines, end - 1)?.[1] ?? end] : [start, end]),
    );
  }
  return mergeInParagraphs(lines, ranges).map(([start, end]) => ({ docId, start, end, ...(sha && { baseSha: sha }) }));
}

/** Sentences of one paragraph read as one wording in the editor: two passages there would each be filled with the whole paragraph. */
function mergeInParagraphs(lines: string[], ranges: Array<[number, number]>): Array<[number, number]> {
  return mergeRanges(ranges).reduce<Array<[number, number]>>((out, r) => {
    const last = out.at(-1);
    const para = last && paragraphAt(lines, last[1] - 1);
    if (last && para && r[0] < para[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([...r]);
    return out;
  }, []);
}

/**
 * What a withdrawn amendment changed itself, as passages of the adopted text with its wording already typed, to be filed as a new
 * proposal (SPEC §5). Its parent's own changes are left behind; wording built on the parent's added words carries them.
 */
export function refiledSeeds(set: SetSnapshot, p: SnapProposal, docId: string): Seed[] {
  const doc = set.documents.find((d) => d.id === docId);
  let edits = p.edits[docId] ?? [];
  if (!doc || edits.length === 0) return [];
  const parent = set.proposals.find((q) => q.id === p.parentId);
  const parents = new Set((parent?.edits[docId] ?? []).map((e) => JSON.stringify(e)));
  const lines = splitlines(doc.base.text);
  // The parent's change is taken back out where the amendment's own stands apart from it; a change built on the parent's words keeps them.
  if (parent) {
    const own = rebase(splitlines(effectiveText(set, parent, docId)), lines, splitlines(effectiveText(set, p, docId)));
    if (own.result !== "conflict") edits = own.edits;
  }
  const prose = (line: string | undefined): boolean => line !== undefined && line.trim() !== "" && !HEADING.test(line);
  const ranges = edits
    .filter((e) => !parents.has(JSON.stringify(e)))
    .map(([s, t, added]): [number, number] => {
      // A sentence added to a paragraph opens it, whatever else went in with it; a paragraph or section of its own stays where it goes in.
      if (s === t) {
        const runsOn = prose(added[0]) && prose(lines[s - 1]);
        const runsInto = prose(added.at(-1)) && prose(lines[s]);
        return (runsOn ? paragraphAt(lines, s - 1) : runsInto ? paragraphAt(lines, s) : null) ?? [s, s];
      }
      return [paragraphAt(lines, s)?.[0] ?? s, paragraphAt(lines, t - 1)?.[1] ?? t];
    });
  return mergeInParagraphs(lines, ranges).map(([start, end]) => {
    const out = applied(lines, edits, start, end);
    return { docId, start, end, baseSha: doc.base.sha, text: wordingOf(out, 0, out.length) };
  });
}

/** What each document of `p` was written on and what it makes of it, in the set's order: what an automatic title of it is made from. */
export const ownTitled = (set: SetSnapshot, p: SnapProposal): Titled[] =>
  // shortcut: one rebased over a text that moved has no record of the text its title was built on, so that title reads as typed;
  // keep the old base in the snapshot if that comes up.
  set.documents.map(({ id }) => {
    const read = p.behind?.written?.[id] ?? p.behind?.included?.[id];
    const base = read?.base ?? baseTextFor(set, p, id);
    const structure = set.config.documents?.find((c) => c.id === id)?.structure;
    return { structure, base, text: read ? applyEdits(base, read.edits) : effectiveText(set, p, id) };
  });

/** The title a withdrawn amendment takes with it when filed again: the author's own. "" for one the app made, so the new one is named for its own wording. */
export function refiledTitle(set: SetSnapshot, p: SnapProposal): string {
  const app = `Amendment to #${p.parentId}`;
  return p.title === autoTitle(ownTitled(set, p)) || p.title === app || p.title.startsWith(`${app}: `) ? "" : p.title;
}

/** `lines[start, end)` with the edits inside it made. Applied here, not by `wordingOver`, which leaves out what goes in at the very start. */
function applied(lines: string[], edits: readonly Edit[], start: number, end: number): string[] {
  const out = lines.slice(start, end);
  for (const [s, t, added] of edits.filter(([s, t]) => s >= start && t <= end).sort((x, y) => y[0] - x[0] || y[1] - x[1]))
    out.splice(s - start, t - s, ...added);
  return out;
}

/**
 * The passages an edit of `p` opens on. For one in conflict: the paragraphs it changed, as its parent, or the adopted text, words them
 * now, with its own words already typed, to be brought up to date (SPEC §5). A top-level proposal's document that still fits opens as filed.
 */
export function editSeeds(set: SetSnapshot, p: SnapProposal, docId: string): Seed[] {
  const included = p.behind?.included?.[docId];
  const written = included ?? p.behind?.written?.[docId];
  if (!written || (p.parentId === undefined && p.edits[docId]?.length)) return changedSeeds(set, p, docId);
  const doc = set.documents.find((d) => d.id === docId);
  const old = splitlines(written.base);
  const now = splitlines(newBaseText(set, ownParent(set, p), docId));
  const drift = editsOf(old, now);
  // A document of an amendment in conflict that its parent already holds is read the same way: typed in again, it would go in twice.
  const inParent = !!included || rebase(old, now, applied(old, written.edits, 0, old.length)).result === "empty";
  const own = written.edits.map(([s, t]): [number, number] =>
    s === t ? [s, t] : [paragraphAt(old, s)?.[0] ?? s, paragraphAt(old, t - 1)?.[1] ?? t],
  );
  // Already in the parent, its change is one of these, so one that only touches it counts.
  const touches = (a: number, b: number, s: number, t: number) => (inParent ? a <= t && b >= s : a < t && b > s);
  const hit = drift.filter(([a, b]) => own.some(([s, t]) => touches(a, b, s, t))).map(([a, b]): [number, number] => [a, b]);
  const shift = (before: (a: number, b: number) => boolean): number =>
    drift.reduce((n, [a, b, added]) => (before(a, b) ? n + added.length - (b - a) : n), 0);
  return mergeRanges([...own, ...hit]).map(([s, t]) => {
    // Lines the parent put in at either edge of an included change are that change.
    const start = s + shift((a, b) => b <= s && !(inParent && a === s));
    if (inParent) return { docId, start, end: t + shift((a) => a <= t), ...(doc && { baseSha: doc.base.sha }) };
    // What the parent put in right after the range stays outside it.
    const end = s === t ? start : t + shift((a) => a < t);
    const mine = applied(old, written.edits, s, t);
    const merged = rebase(old.slice(s, t), now.slice(start, end), mine);
    const out = merged.result === "conflict" ? mine : merged.text;
    return { docId, start, end, ...(doc && { baseSha: doc.base.sha }), text: wordingOf(out, 0, out.length) };
  });
}

/**
 * The passages Edit opens on, over the documents the page shows changed. An amendment already in its parent differs from it in none,
 * and the changes its page shows are the parent's: it opens on the one `behind.included` says it addressed.
 */
export const openingSeeds = (set: SetSnapshot, p: SnapProposal, shown: readonly string[]): Seed[] => {
  const all = set.documents.map((d) => d.id);
  const mine = p.behind?.included;
  const ids = mine ? all.filter((id) => id in mine) : shown.length || p.behind?.result !== "empty" ? shown : all;
  return ids.flatMap((id) => editSeeds(set, p, id));
};

/**
 * The passages an edit of `parent` opens on to take in the wording of `amendment`, ticked as a source: the parent's own, and where the
 * amendment differs from it. Lines are those of the parent's text.
 */
export function acceptSeeds(set: SetSnapshot, parent: SnapProposal, amendment: SnapProposal): Seed[] {
  return set.documents.flatMap(({ id: docId, base }) => {
    const lines = splitlines(effectiveText(set, parent, docId));
    const amended = splitlines(effectiveText(set, amendment, docId));
    const edits = editsOf(lines, amended);
    const theirs = edits.map(([s, t, added]): [number, number] => {
      if (s < t) return [paragraphAt(lines, s)?.[0] ?? s, paragraphAt(lines, t - 1)?.[1] ?? t];
      // A new section is taken in only inside a passage, never at its edge.
      if (added.some((l) => HEADING.test(l))) return [Math.max(0, s - 2), Math.min(lines.length, s + 1)];
      return paragraphAt(lines, s) ?? (s > 0 ? paragraphAt(lines, s - 1) : null) ?? [s, s];
    });
    const own = changedSeeds(set, parent, docId).map((x): [number, number] => [x.start, x.end]);
    // Nothing stands below a new section at the document's end, so no passage can hold it inside: that one starts typed.
    const atEnd = edits.some(([s, t, added]) => s === t && s === lines.length && added.some((l) => HEADING.test(l)));
    return mergeInParagraphs(lines, [...own, ...theirs]).map(([start, end]) => {
      const seed: Seed = { docId, start, end, baseSha: base.sha };
      if (!atEnd || end !== lines.length) return seed;
      const from = edits.reduce((n, [s, t, added]) => (t <= start && s < start ? n + added.length - (t - s) : n), start);
      return { ...seed, text: wordingOf(amended, from, amended.length) };
    });
  });
}

/**
 * The lines `[a, b)` of a proposal's own text as they stood before its changes there (on the adopted text, or its parent's), for
 * "Remove this change". Null when it changes nothing in them.
 */
export function withoutChanges(before: readonly string[], text: readonly string[], [a, b]: readonly [number, number]): string[] | null {
  const out: string[] = [];
  let shift = 0;
  let at = a;
  let found = false;
  for (const [s, t, added] of editsOf([...before], [...text])) {
    const start = s + shift;
    const end = start + added.length;
    shift += added.length - (t - s);
    if (start < a || end > b) continue;
    out.push(...text.slice(at, start), ...before.slice(s, t));
    at = end;
    found = true;
  }
  return found ? [...out, ...text.slice(at, b)] : null;
}

/**
 * "Remove this change" on an edit: the lines of the proposal's own text to put back for the passage `gone`, `opened` being what the
 * editor opened on. Only an opened passage takes the proposal's change with it; dropping one added there drops what was typed.
 */
export function removalsOf(before: readonly string[], text: readonly string[], opened: readonly Seed[], gone: Seed) {
  return opened
    .filter((seed) => touches(seed, gone))
    .flatMap((seed) => {
      const lines = withoutChanges(before, text, [seed.start, seed.end]);
      return lines ? [{ seed, lines }] : [];
    });
}
