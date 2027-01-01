import { isDecided, placedInPackage } from "./decision";
import { isNoChange } from "./minority";
import type { SetSnapshot, SnapProposal } from "./snapshot";

export type Selection = { ids: string[]; order?: [string, string]; blanks: Record<string, Record<string, string>>; present?: boolean };

// Route helpers (Route, parseHash, hashFor) live in ./route.ts.

// SPEC.md §5: only a withdrawn proposal is withdrawn. A folded amendment and one closed with its cycle are `state: "closed"`, never
// withdrawn. Overrides the status label for display and selection.
export function isWithdrawn(p: SnapProposal): boolean {
  return p.state === "withdrawn";
}

/** What a proposal is still measured against: nothing once withdrawn, decided against or closed (SPEC §19). A folded one may still say its parent has the wording. */
export function behindMark(set: SetSnapshot, p: SnapProposal): SnapProposal["behind"] {
  const done = isWithdrawn(p) || underDecidedAgainst(set, p) || (p.state === "closed" && !(p.folded && p.behind?.result === "empty"));
  return done ? undefined : p.behind;
}

/** Labels of cycles New term closed: those with a proposal closed with its cycle (state "closed" and not folded). The current label never is. */
const pastLabels = (set: SetSnapshot): Set<string> =>
  new Set(set.proposals.filter((p) => p.state === "closed" && !p.folded && p.cycle !== set.config.cycle).map((p) => p.cycle));

/**
 * The proposals the Proposals list shows for `cycle` (SPEC §11, past-cycle view). An earlier cycle is one New term closed: it shows its
 * proposals that are no longer open. The current cycle shows everything else, so a label the admin renamed mid-cycle in Committee
 * settings (open, withdrawn or folded proposals still carrying it) stays current work.
 */
export function cycleProposals(set: SetSnapshot, cycle: string): SnapProposal[] {
  const past = pastLabels(set);
  return cycle === set.config.cycle || !past.has(cycle)
    ? set.proposals.filter((p) => p.state === "open" || !past.has(p.cycle))
    : set.proposals.filter((p) => p.cycle === cycle && p.state !== "open");
}

/** The cycles a set's list can show: the current one first, then each one New term closed, the most recent first (by its highest proposal number). */
export function cyclesOf(set: SetSnapshot): string[] {
  const past = pastLabels(set);
  const last = new Map<string, number>();
  for (const p of set.proposals) if (past.has(p.cycle)) last.set(p.cycle, Math.max(last.get(p.cycle) ?? 0, p.number));
  return [set.config.cycle, ...[...last].sort((a, b) => b[1] - a[1]).map(([c]) => c)];
}

/** Proposals list filter: withdrawn appears only under Withdrawn. */
export function visibleProposals(proposals: SnapProposal[], filter: string): SnapProposal[] {
  if (filter === "all") return proposals.filter((p) => !isWithdrawn(p));
  if (filter === "withdrawn") return proposals.filter(isWithdrawn);
  return proposals.filter((p) => p.status === filter && !isWithdrawn(p));
}

/** Whether `test` holds for the proposal or anything it amends. */
function inLineage(byId: Map<string, SnapProposal>, id: string, test: (p: SnapProposal) => boolean): boolean {
  const seen = new Set<string>();
  let cur: string | undefined = id;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const proposal = byId.get(cur);
    if (proposal && test(proposal)) return true;
    cur = proposal?.parentId;
  }
  return false;
}

/**
 * What "All" leaves out of the list (SPEC §8): an open proposal decided against, and whatever is under one. "Decided" lists those the
 * committee decided, and a closed year keeps everything. `stays` names what is still live business though decided against.
 */
export function leftOutOfAll(set: SetSnapshot, stays: (p: SnapProposal) => boolean): Set<string> {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  const against = (p: SnapProposal) => p.state === "open" && decidedAgainst(set, p) && !stays(p);
  return new Set(set.proposals.filter((p) => !stays(p) && inLineage(byId, p.id, against)).map((p) => p.id));
}

/** Reject selections whose lineage includes a withdrawn proposal. */
export function dropWithdrawn(byId: Map<string, SnapProposal>, ids: string[]): { ids: string[]; dropped: string[] } {
  const kept: string[] = [];
  const dropped: string[] = [];
  for (const id of ids) (inLineage(byId, id, isWithdrawn) ? dropped : kept).push(id);
  return { ids: kept, dropped };
}

/** An item the committee decided against: a proposal decided and not in the package, or an amendment decided and not adopted. */
export const decidedAgainst = (set: SetSnapshot, p: SnapProposal): boolean => {
  const def = set.config.statuses.find((x) => x.id === p.status);
  return isDecided(set, p) && (p.parentId === undefined ? def?.in_package !== true : def?.enables_fold !== true);
};

/** Decided against, or an amendment under one that was: nothing of it is measured against the adopted text (SPEC §19). */
export const underDecidedAgainst = (set: SetSnapshot, p: SnapProposal): boolean =>
  inLineage(new Map(set.proposals.map((x) => [x.id, x])), p.id, (x) => decidedAgainst(set, x));

/**
 * The ids that can be selected (SPEC §8): not withdrawn or decided against anywhere up the lineage, and not itself closed (folded into its
 * parent, or closed with its cycle), nor a minority report that asks for no change. An id the loaded snapshot does not hold yet is kept.
 */
export function selectableIds(set: SetSnapshot, ids: string[]): string[] {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  return dropWithdrawn(byId, ids).ids.filter((id) => {
    const p = byId.get(id);
    return p?.state !== "closed" && !(p && isNoChange(p)) && !inLineage(byId, id, (x) => decidedAgainst(set, x));
  });
}

/** The competing versions still before the committee: selectable, and with no decision standing (SPEC §10, Notice). */
export function undecidedIds(set: SetSnapshot, ids: string[]): string[] {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  return selectableIds(set, ids).filter((id) => {
    const p = byId.get(id);
    return p !== undefined && !isDecided(set, p);
  });
}

/** What `p` competes with, declared on either side (SPEC §5). A minority report and the decision it answers are not a choice. */
export function competingIds(proposals: SnapProposal[], p: SnapProposal): string[] {
  const byId = new Map(proposals.map((x) => [x.id, x]));
  const declared = [...p.alternatives, ...proposals.filter((x) => x.alternatives.includes(p.id)).map((x) => x.id)];
  return [...new Set(declared)].filter((id) => byId.get(id)?.minorityReport?.for !== p.id && p.minorityReport?.for !== id);
}

export function isAncestor(byId: Map<string, SnapProposal>, id: string, other: string): boolean {
  const seen = new Set<string>();
  let cur = byId.get(other)?.parentId;
  while (cur && !seen.has(cur)) {
    if (cur === id) return true;
    seen.add(cur);
    cur = byId.get(cur)?.parentId;
  }
  return false;
}

export function selectedDescendant(byId: Map<string, SnapProposal>, ids: string[], ancestor: string): string | undefined {
  return ids.find((id) => isAncestor(byId, ancestor, id));
}

export function selectionForMerge(byId: Map<string, SnapProposal>, ids: string[]): string[] {
  const eligible = dropWithdrawn(byId, ids).ids;
  // An amendment whose parent already holds its wording adds nothing: selected with that parent, the change is the parent's (SPEC §5).
  const held = (id: string): boolean => {
    const p = byId.get(id);
    return p?.parentId !== undefined && p.behind?.result === "empty" && eligible.includes(p.parentId);
  };
  const merged = eligible.filter((id) => !held(id));
  return merged.filter((id) => !merged.some((other) => other !== id && isAncestor(byId, id, other)));
}

// SPEC.md §6: a selected child pulls in its ancestors; an ancestor selected
// alongside its own descendant is redundant, so only the child stays.
export function closeSelection(byId: Map<string, SnapProposal>, ids: string[]): string[] {
  const eligible = dropWithdrawn(byId, ids).ids;
  const ordered: string[] = [];
  const seen = new Set<string>();
  const emitWithAncestors = (id: string) => {
    const chain: string[] = [];
    let cur: string | undefined = id;
    while (cur && !seen.has(cur)) {
      chain.unshift(cur);
      cur = byId.get(cur)?.parentId;
    }
    for (const c of chain) {
      seen.add(c);
      ordered.push(c);
    }
  };
  for (const id of eligible) emitWithAncestors(id);
  const explicit = new Set(eligible);
  // Pulled-in ancestors stay ("included via #x"); only an explicitly selected
  // ancestor redundant with its own selected descendant drops out.
  return ordered.filter((id) => !explicit.has(id) || !ordered.some((other) => isAncestor(byId, id, other)));
}

/** The selection narrowed to `ids`: blanks only for kept ids, `order` only while both its ids stay. */
export function restrictTo(sel: Selection, ids: string[]): Selection {
  const blanks = Object.fromEntries(Object.entries(sel.blanks).filter(([id]) => ids.includes(id)));
  const order = sel.order && sel.order.every((id) => ids.includes(id)) ? sel.order : undefined;
  return { ...sel, ids, blanks, order };
}

export const NO_PACKAGE = "No open recommended proposal can be selected.";

/** Selectable open proposals in a package status, in proposal order. */
export function packageIds(set: SetSnapshot): string[] {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  const candidates = set.proposals.filter((p) => p.state === "open" && placedInPackage(set, p, byId));
  return dropWithdrawn(
    byId,
    candidates.map((p) => p.id),
  ).ids;
}
