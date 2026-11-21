// Pure helpers for Proposals: the committee's report order and pairwise conflict counts (SPEC §5, §6; #10 slice 3). No Svelte, no app state.
import { combineSet } from "./compute";
import { isAncestor, isWithdrawn } from "./select";
import type { SetSnapshot, SnapProposal } from "./snapshot";

/** Open top-level proposals in the committee's report order: listed ids first as listed, the rest by number. Never inferred from kind or size. */
export function reportList(set: SetSnapshot): SnapProposal[] {
  const open = set.proposals.filter((p) => p.state === "open" && !p.parentId && !isWithdrawn(p));
  const listed = Array.isArray(set.config.report_order) ? (set.config.report_order as string[]) : [];
  const byId = new Map(open.map((p) => [p.id, p]));
  const first = listed.flatMap((id) => byId.get(id) ?? []);
  const seen = new Set(first.map((p) => p.id));
  return [...first, ...open.filter((p) => !seen.has(p.id)).sort((a, b) => a.number - b.number)];
}

/** A copy of `order` with `id` swapped with its neighbour; unchanged at either end or when absent. */
export function moveId(order: string[], id: string, by: -1 | 1): string[] {
  const i = order.indexOf(id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= order.length) return [...order];
  const out = [...order];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

/** For each open, non-withdrawn proposal, the other such proposals it hard-conflicts with when combined (an ancestor and its descendant are never combined). */
export function conflictMap(set: SetSnapshot): Map<string, string[]> {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  const open = set.proposals.filter((p) => p.state === "open" && !isWithdrawn(p));
  const map = new Map<string, string[]>(open.map((p) => [p.id, []]));
  // shortcut: O(n²) pairwise merges, fine to ~50 open proposals; if #16's scale check shows more, prefilter by touched line ranges.
  for (let i = 0; i < open.length; i++) {
    for (let j = i + 1; j < open.length; j++) {
      const a = open[i]!.id;
      const b = open[j]!.id;
      if (isAncestor(byId, a, b) || isAncestor(byId, b, a)) continue;
      if (combineSet(set, [a, b]).status !== "conflict") continue;
      map.get(a)!.push(b);
      map.get(b)!.push(a);
    }
  }
  return map;
}

/** Conflicting pairs, each counted once. */
export const conflictPairs = (map: Map<string, string[]>): number => [...map.values()].reduce((n, l) => n + l.length, 0) / 2;

/** True when `id` is not selected and conflicts with a selected proposal. */
export const conflictsWith = (map: Map<string, string[]>, id: string, selected: string[]): boolean =>
  !selected.includes(id) && (map.get(id) ?? []).some((o) => selected.includes(o));
