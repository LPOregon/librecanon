import type { SnapProposal } from "./snapshot";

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

/** Combine selection: withdrawn cannot be selected; the caller notices `dropped`. */
export function dropWithdrawn(
  byId: Map<string, SnapProposal>,
  ids: string[],
): { ids: string[]; dropped: string[] } {
  const dropped = ids.filter((id) => {
    const p = byId.get(id);
    return p !== undefined && isWithdrawn(p);
  });
  return { ids: ids.filter((id) => !dropped.includes(id)), dropped };
}
// SPEC.md §6: a selected child pulls in its ancestors; an ancestor selected
// alongside its own descendant is redundant, so only the child stays.
export function closeSelection(byId: Map<string, SnapProposal>, ids: string[]): string[] {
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
  for (const id of ids) emitWithAncestors(id);
  const explicit = new Set(ids);
  const isAncestorOfAnother = (id: string) =>
    ordered.some((other) => {
      let cur = byId.get(other)?.parentId;
      while (cur) {
        if (cur === id) return true;
        cur = byId.get(cur)?.parentId;
      }
      return false;
    });
  // Pulled-in ancestors stay ("included via #x"); only an explicitly selected
  // ancestor redundant with its own selected descendant drops out.
  return ordered.filter((id) => !explicit.has(id) || !isAncestorOfAnother(id));
}

/** URL-sync notice: a link naming withdrawn proposals names them; a clean link clears the notice. */
export function withdrawnNoteFor(dropped: string[]): string[] {
  return [...dropped];
}
