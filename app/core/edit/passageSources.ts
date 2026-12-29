// Pinned source revisions for the working passage (SPEC §9). A proposal ticked as a source is kept at the revision the member
// ticked, so a shared revision arriving from another member never changes the text under them. A newer one is offered for review and
// replaces the pinned one only when the member accepts exactly what they reviewed. Pure: no Svelte, no DOM, no requests.
import { dropWithdrawn } from "../select";
import { splitlines, type Edit } from "../merge/merge";
import type { SetSnapshot, SnapProposal } from "../snapshot";
import { wordingOf } from "./split";
import { applyEdits, wordedAt } from "./draft";
import { targetRange, touchesRange, type Offer } from "./workbench";

/** What a ticked proposal contributes to a merge, as it was when ticked. Everything else about it (title, status, who wrote it, whether it is left out) stays live. */
export type Pin = Pick<SnapProposal, "revision" | "wordingFrom" | "edits" | "blanks" | "parentId">;
export type Pins = Readonly<Record<string, Pin>>;

const pinOf = (p: SnapProposal): Pin => ({
  revision: p.revision,
  wordingFrom: wordedAt(p), // always there, or the live one would show through (`pinnedSet`)
  edits: p.edits,
  blanks: p.blanks,
  ...(p.parentId !== undefined && { parentId: p.parentId }),
});

/** The merge inputs of a proposal: what accepting a revision takes, and what makes two revisions the same. */
export const inputsKey = (p: Pin): string => JSON.stringify([wordedAt(p), p.edits, p.blanks, p.parentId ?? null]);

type Ranges = ReadonlyArray<{ docId: string; range: readonly [number, number] }>;
/** The part of a proposal that bears on these passages: its edits that touch them, its blanks and its parent. A title change or an edit elsewhere is not a change here. */
const relevantKey = (p: Pin, ranges: Ranges): string =>
  JSON.stringify([
    ranges.map(({ docId, range }) => (p.edits[docId] ?? []).filter((e) => touchesRange(e, range))),
    p.blanks,
    p.parentId ?? null,
  ]);

/** The pins for these selected ids: an existing pin is kept as it is, a new one is taken from the live record, an unselected one goes. */
export function pinSources(live: SetSnapshot, pins: Pins, ids: readonly string[]): Pins {
  const out: Record<string, Pin> = {};
  for (const id of ids) {
    const found = live.proposals.find((p) => p.id === id);
    const kept = pins[id] ?? (found && pinOf(found));
    if (kept) out[id] = kept;
  }
  const same = Object.keys(out).length === Object.keys(pins).length && Object.keys(out).every((id) => pins[id] === out[id]);
  return same ? pins : out;
}

/** The live set with each pinned proposal's merge inputs as they were pinned; the rest is live, so what a reader may see and whether a proposal is withdrawn or left out is always the live record's say. */
export function pinnedSet(live: SetSnapshot, pins: Pins): SetSnapshot {
  if (Object.keys(pins).length === 0) return live;
  return { ...live, proposals: live.proposals.map((p) => (pins[p.id] ? { ...p, ...pins[p.id]! } : p)) };
}

export type SourceUpdate = {
  id: string;
  pinnedRevision: number;
  availableRevision: number;
  /** What the review is of: accepting it checks the live record still has this key. */
  key: string;
  /** `changed`: a new version over the passage; `moved`: the new version does not change this passage; `withdrawn`: no longer eligible. */
  state: "changed" | "moved" | "withdrawn";
};

export function sourceUpdates(live: SetSnapshot, pins: Pins, ranges: Ranges): SourceUpdate[] {
  const byId = new Map(live.proposals.map((p) => [p.id, p]));
  const out: SourceUpdate[] = [];
  for (const [id, pin] of Object.entries(pins)) {
    const now = byId.get(id);
    if (!now || dropWithdrawn(byId, [id]).ids.length === 0) {
      out.push({ id, pinnedRevision: pin.revision, availableRevision: now?.revision ?? pin.revision, key: "", state: "withdrawn" });
      continue;
    }
    if (relevantKey(now, ranges) === relevantKey(pin, ranges)) continue;
    const touches = ranges.some(({ docId, range }) => (now.edits[docId] ?? []).some((e) => touchesRange(e, range)));
    out.push({
      id,
      pinnedRevision: pin.revision,
      availableRevision: now.revision,
      key: inputsKey(now),
      state: touches ? "changed" : "moved",
    });
  }
  return out;
}

/** Take the live revision of one source, if it is still the one that was reviewed (`key`); nothing else is touched. */
export function acceptSource(live: SetSnapshot, pins: Pins, id: string, key: string): { pins: Pins; accepted: boolean } {
  const byId = new Map(live.proposals.map((p) => [p.id, p]));
  const now = byId.get(id);
  if (!now || !pins[id] || dropWithdrawn(byId, [id]).ids.length === 0 || inputsKey(now) !== key) return { pins, accepted: false };
  return { pins: { ...pins, [id]: pinOf(now) }, accepted: true };
}

/** The member's blank picks for one source that its accepted revision still offers: a value it dropped is chosen again. */
export const keptPicks = (picks: Readonly<Record<string, string>>, defs: Pin["blanks"]): Record<string, string> =>
  Object.fromEntries(Object.entries(picks).filter(([name, v]) => Object.hasOwn(defs, name) && defs[name]!.candidates.includes(v)));

/** Offered proposals the member had not been shown when the editor opened. */
export const freshOffers = (offers: readonly Offer[], known: ReadonlySet<string>): string[] =>
  offers.filter((o) => !known.has(o.id)).map((o) => o.id);

/** A proposal's own wording over a range of the adopted lines: what its edits leave there. */
export function wordingOver(base: readonly string[], edits: readonly Edit[], range: readonly [number, number]): string {
  const lines = splitlines(applyEdits(base.join("\n"), edits));
  const [s, e] = targetRange(edits, range);
  return wordingOf(lines, s, e);
}
