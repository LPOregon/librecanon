// Pure helpers for Proposals and Reports: the committee's report order, pairwise conflict counts, and the package the Report and Notice show (SPEC §5, §6, §8, §18; #10 slice 3, #26). No Svelte, no app state.
import { articlesTouched, combineSet, procedureFor, ruleRank } from "./compute";
import { standingDecision } from "./decision";
import type { Edit } from "./merge/merge";
import { splitlines } from "./merge/merge";
import { formalStatement } from "./notice";
import { isAncestor, isWithdrawn } from "./select";
import type { SetConfig, SetSnapshot, SnapProposal, StatusEntry } from "./snapshot";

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

const inPackage = (set: SetSnapshot): Set<string> => new Set(set.config.statuses.filter((s) => s.in_package).map((s) => s.id));

/** The committee's package: open, non-withdrawn proposals whose status is `in_package`, top-level ones in report order, each amendment right after its top-level ancestor. */
export function packageList(set: SetSnapshot): SnapProposal[] {
  const ids = inPackage(set);
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  // An item under a withdrawn or closed ancestor is out too (SPEC §5).
  const live = (p: SnapProposal): boolean => {
    for (let a = p.parentId ? byId.get(p.parentId) : undefined; a; a = a.parentId ? byId.get(a.parentId) : undefined) {
      if (a.state !== "open" || isWithdrawn(a)) return false;
    }
    return true;
  };
  const inPkg = (p: SnapProposal) => p.state === "open" && !isWithdrawn(p) && ids.has(p.status) && live(p);
  const top = (p: SnapProposal): SnapProposal => (p.parentId && byId.has(p.parentId) ? top(byId.get(p.parentId)!) : p);
  const tops = reportList({ ...set, proposals: set.proposals.filter((p) => !p.parentId && inPkg(p)) } as SetSnapshot);
  const kids = set.proposals.filter((p) => p.parentId && inPkg(p)).sort((a, b) => a.number - b.number);
  const under = (t: SnapProposal) => kids.filter((k) => top(k).id === t.id);
  const placed = new Set(tops.flatMap((t) => under(t).map((k) => k.id)));
  return [...tops.flatMap((t) => [t, ...under(t)]), ...kids.filter((k) => !placed.has(k.id))];
}

/** Missing report fields in the order the committee configured them. */
export function missingRequiredHeadings(template: SetConfig["template"], body: SnapProposal["body"]): string[] {
  return template.filter((field) => field.required && !body.some((section) => section.heading === field.heading && section.text.trim()))
    .map(({ heading }) => heading);
}

/** Run on the same package revisions the edition will freeze. Amendments use the parent's template. */
export function publicationFieldProblems(set: SetSnapshot): Array<{ id: string; headings: string[] }> {
  return packageList(set).flatMap((p) => {
    if (p.parentId) return [];
    const headings = missingRequiredHeadings(set.config.template, p.body);
    return headings.length ? [{ id: p.id, headings }] : [];
  });
}

/** The package members that are behind the current text: the Report and Notice refuse while any exist (committed text only, SPEC §8). */
export const behindInPackage = (set: SetSnapshot): SnapProposal[] => packageList(set).filter((p) => p.behind);

/** The title the set's configuration gives a document; its id when it gives none. */
export const docTitle = (set: SetSnapshot, id: string): string => set.config.documents.find((d) => d.id === id)?.title ?? id;

export type Passage = { doc: string; current: string[]; proposed: string[]; statement: string };
export type PackageEntry = {
  p: SnapProposal;
  decision: StatusEntry | null;
  procedure: { label: string; detail?: string } | null;
  passages: Passage[];
};

/** The standing decision, strictest amendment procedure and each edit with its formal statement (Notice, RONR 57:14). */
export function proposalEntry(set: SetSnapshot, p: SnapProposal): PackageEntry {
  const procs: { label: string; detail?: string }[] = [];
  const passages: Passage[] = [];
  for (const doc of set.documents) {
    const edits = (p.edits[doc.id] ?? []) as unknown as Edit[];
    if (edits.length === 0) continue;
    const lines = splitlines(doc.base.text);
    procs.push(procedureFor(set, doc.id, articlesTouched(lines, edits)));
    const title = set.documents.length > 1 ? docTitle(set, doc.id) : null;
    // An edit that changes nothing (after a rebase, or an unchanged save) states no amendment.
    for (const edit of edits) {
      const [start, end, proposed] = edit;
      const current = lines.slice(start, end);
      if (current.length === proposed.length && current.every((line, i) => line === proposed[i])) continue;
      passages.push({ doc: doc.id, current, proposed, statement: formalStatement(lines, edit, title) });
    }
  }
  const top = procs.sort((a, b) => ruleRank(set, a.label) - ruleRank(set, b.label))[0];
  return { p, decision: standingDecision(set, p), procedure: top?.label ? top : null, passages };
}

export function packageEntries(set: SetSnapshot): PackageEntry[] {
  return packageList(set).map((p) => proposalEntry(set, p));
}
