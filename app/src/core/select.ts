import type { SetSnapshot, SnapProposal } from "./snapshot";

export type Selection = { ids: string[]; order?: [string, string]; blanks: Record<string, Record<string, string>>; present?: boolean };

// Route helpers (Route, parseHash, hashFor) live in ./route.ts.

// SPEC.md §5: only a withdrawn proposal is withdrawn. A folded amendment and one closed with its cycle are `state: "closed"`, never
// withdrawn. Overrides the status label for display and selection.
export function isWithdrawn(p: SnapProposal): boolean {
  return p.state === "withdrawn";
}

/** Proposals list filter: withdrawn appears only under Withdrawn. */
export function visibleProposals(proposals: SnapProposal[], filter: string): SnapProposal[] {
  if (filter === "all") return proposals.filter((p) => !isWithdrawn(p));
  if (filter === "withdrawn") return proposals.filter(isWithdrawn);
  return proposals.filter((p) => p.status === filter && !isWithdrawn(p));
}

/** Reject selections whose lineage includes a withdrawn proposal. */
export function dropWithdrawn(byId: Map<string, SnapProposal>, ids: string[]): { ids: string[]; dropped: string[] } {
  const eligible = (id: string) => {
    const seen = new Set<string>();
    let cur: string | undefined = id;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const proposal = byId.get(cur);
      if (proposal && isWithdrawn(proposal)) return false;
      cur = proposal?.parentId;
    }
    return true;
  };
  const kept: string[] = [];
  const dropped: string[] = [];
  for (const id of ids) (eligible(id) ? kept : dropped).push(id);
  return { ids: kept, dropped };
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
  return eligible.filter((id) => !eligible.some((other) => other !== id && isAncestor(byId, id, other)));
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

/** URL-sync notice: a link naming withdrawn proposals names them; a clean link clears the notice. */
export function withdrawnNoteFor(dropped: string[]): string[] {
  return [...dropped];
}

/** The selection narrowed to `ids`: blanks only for kept ids, `order` only while both its ids stay. */
export function restrictTo(sel: Selection, ids: string[]): Selection {
  const blanks = Object.fromEntries(Object.entries(sel.blanks).filter(([id]) => ids.includes(id)));
  const order = sel.order && sel.order.every((id) => ids.includes(id)) ? sel.order : undefined;
  return { ...sel, ids, blanks, order };
}

export const NO_PACKAGE = "No eligible open proposals are in a package status.";

/** Selectable open proposals in a package status, in proposal order. */
export function packageIds(set: SetSnapshot): string[] {
  const inPackage = new Set(set.config.statuses.filter((s) => s.in_package).map((s) => s.id));
  const candidates = set.proposals.filter((p) => p.state === "open" && inPackage.has(p.status));
  return dropWithdrawn(new Map(set.proposals.map((p) => [p.id, p])), candidates.map((p) => p.id)).ids;
}
