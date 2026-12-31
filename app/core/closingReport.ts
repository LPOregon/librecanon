// The committee's recommendations as a year's closing report prints them (SPEC §19): every one, in the wording it was decided on, with what
// became of it. New term imports the published text before it closes the year, so the live report has already let the adopted ones go. Pure.
import { placedAnew, placedInPackage, standingDecision } from "./decision";
import { closedWording } from "./proposalView";
import { packageList, packageWordingProblem, proposalEntry, type PackageEntry } from "./report";
import type { SetSnapshot, SnapProposal } from "./snapshot";

export type DecidedEntry = PackageEntry & {
  /** What became of it at the close, in words. */ outcome: string;
  /** By document id: the text its wording was decided on. */ bases?: Record<string, string>;
};

/** The set with every recommendation still in its package, those whose wording the adopted text now holds included. */
export function decidedSet(set: SetSnapshot): SetSnapshot {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  return {
    ...set,
    proposals: set.proposals.map((p) => {
      if (p.behind?.onto !== "adopted" || p.behind.result !== "empty" || !placedInPackage(set, p, byId)) return p;
      const { behind: _held, ...rest } = p;
      return rest;
    }),
  };
}

/** One recommendation on the text its wording was decided on. */
function decidedEntry(set: SetSnapshot, p: SnapProposal): PackageEntry {
  const wording = new Map(closedWording(set, p).map((w) => [w.docId, w]));
  const wordingProblem =
    packageWordingProblem(set, p) ??
    // A document taken out of the set since: its passages cannot be placed.
    ([...wording.keys()].some((id) => !set.documents.some((d) => d.id === id)) ? "Exact wording unavailable" : undefined);
  const { behind, restatedAt, ...rest } = p;
  // Restated on a text that was not kept: what is printed is the wording as decided, and the entry says so.
  const decision = standingDecision(set, p);
  const asDecided = !!behind && !(behind.written ?? behind.included) && !!decision && placedAnew(p, decision);
  const shown: SnapProposal = {
    ...rest,
    ...(restatedAt !== undefined && !asDecided && { restatedAt }),
    edits: Object.fromEntries([...wording].map(([id, w]) => [id, w.edits])),
  };
  const then: SetSnapshot = {
    ...set,
    documents: set.documents.map((d) => {
      const base = wording.get(d.id)?.base;
      return base === undefined ? d : { ...d, base: { ...d.base, text: base } };
    }),
    proposals: set.proposals.map((x) => (x.id === p.id ? shown : x)),
  };
  const entry = proposalEntry(then, shown);
  return wordingProblem ? { ...entry, wordingProblem, procedure: null, passages: [] } : entry;
}

/** The closing report's recommendations in report order. `outcomeOf`: what the close noted for a proposal. */
export function decidedEntries(set: SetSnapshot, outcomeOf: (p: SnapProposal) => string): DecidedEntry[] {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  return packageList(decidedSet(set)).map(({ id }) => {
    const p = byId.get(id)!;
    return {
      ...decidedEntry(set, p),
      outcome: outcomeOf(p),
      bases: Object.fromEntries(closedWording(set, p).map((w) => [w.docId, w.base])),
    };
  });
}
