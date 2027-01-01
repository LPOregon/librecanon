// "Goes with" (SPEC §5 Relationships): proposals the committee takes together. A proposal is in one group at most, so each of them names
// the same others. The app says it and evaluates nothing: no status, selection or order follows from it. Pure.
import { dependsParts } from "./dependsOn";
import { standingWords } from "./passageMates";
import { takenInto } from "./proposalView";
import { closeSelection, competingIds, selectableIds } from "./select";
import type { SetSnapshot, SnapProposal } from "./snapshot";

/** The most proposals one group holds, withdrawn ones counted. */
export const MAX_TIED = 20;

/** The proposal and what it goes with, by id. */
const groupOf = (p: SnapProposal): string[] => [p.id, ...(p.goesWith ?? [])];

/** `#4`, `#4 and #7`, `#4, #7 and #9`. */
const numbered = (ids: readonly string[]): string => {
  const all = ids.map((id) => `#${id}`);
  return all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
};

/** What `p` goes with as a line that is cut, linked and given its standings as a Depends on line is (`dependsParts`, `conditionWords`); "" for nothing. */
export const goesWithLine = (p: Pick<SnapProposal, "goesWith">): string => numbered(p.goesWith ?? []);

/** What the history says of a change: who `p` goes with now, or whom it was taken out from among. */
export function goesWithNote(now: readonly string[], before: readonly string[]): string {
  const note = now.length ? `Now with ${numbered(now)}` : `No longer with ${numbered(before)}`;
  // Ids come from an import too and may be long: the note stays one line a backup takes back.
  const count = now.length || before.length;
  return note.length <= 500 ? note : `${now.length ? "Now" : "No longer"} with ${count} other ${count === 1 ? "proposal" : "proposals"}`;
}

/**
 * The newest change of what `p` goes with, 0 for none. Every change writes an event on each proposal whose group it changes, so the higher
 * of two proposals' numbers tells the Worker which groups the reader saw.
 */
export const lastTie = (p: Pick<SnapProposal, "stateHistory">): number =>
  p.stateHistory.reduce((last, e) => (e.event === "goes-with" ? Math.max(last, Number(e.id)) : last), 0);

const byIds = (set: SetSnapshot, ids: readonly string[]): SnapProposal[] => set.proposals.filter((p) => ids.includes(p.id));

const mayJoin = (p: SnapProposal): boolean => p.parentId === undefined && p.state === "open" && !p.minorityReport;

/** Everyone who would end up together if `p` and `q` were tied, by number. */
export const tiedTogether = (set: SetSnapshot, p: SnapProposal, q: SnapProposal): SnapProposal[] =>
  byIds(set, [...groupOf(p), ...groupOf(q)]);

/** What can be tied to `p` by somebody `own` holds for, of `p` or of the other one (SPEC §5): `own` is true of everything for the chair. */
export function tieChoices(set: SetSnapshot, p: SnapProposal, own: (q: SnapProposal) => boolean): SnapProposal[] {
  if (!mayJoin(p)) return [];
  const all = own(p);
  return set.proposals.filter((q) => {
    if (q.id === p.id || !mayJoin(q) || p.goesWith?.includes(q.id) || !(all || own(q))) return false;
    const together = tiedTogether(set, p, q);
    const ids = new Set(together.map((x) => x.id));
    return together.length <= MAX_TIED && !together.some((x) => competingIds(set.proposals, x).some((id) => ids.has(id)));
  });
}

/** Its state lets `p` be taken out of its group: nothing of a closed cycle changes. Whose it is, is the caller's to check. */
export const leavable = (set: SetSnapshot, p: SnapProposal): boolean =>
  !!p.goesWith?.length && byIds(set, groupOf(p)).every((q) => q.state !== "closed");

/** The groups among `rows`, each with its rows in the order given; a proposal that goes with nothing is in none. */
export function tieGroups(rows: readonly SnapProposal[]): SnapProposal[][] {
  const groups = new Map<string, SnapProposal[]>();
  for (const p of rows) {
    if (!p.goesWith?.length) continue;
    const key = groupOf(p).sort()[0]!;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  return [...groups.values()];
}

type Companion = {
  id: string;
  standing: string;
  /** It can be added to the selection, and neither it nor what it amends competes with what is selected or could be added beside it. */ selectable: boolean;
};
/** `via`: whether the Depends on line of `p` names them, or `p` goes with them. */
export type Unselected = { p: SnapProposal; via: "depends" | "goes"; missing: Companion[] };

/**
 * What the selected proposals name that is not selected (SPEC §8 Combined): first each one's Depends on line, then each group once, without
 * what that proposal's line has named already. What a selected amendment pulls in is selected, and an amendment whose words its parent holds is in
 * its parent.
 */
export function unselectedCompanions(set: SetSnapshot, ids: readonly string[]): Unselected[] {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  const chosen = new Set(closeSelection(byId, [...ids]));
  // A proposal whose own amendment is ticked beside it is in through the amendment (`closeSelection` keeps the amendment alone).
  for (const id of [...chosen]) for (let up = byId.get(id)?.parentId; up && !chosen.has(up); up = byId.get(up)?.parentId) chosen.add(up);
  const isIn = (id: string): boolean => {
    const p = byId.get(id);
    return chosen.has(id) || (p?.parentId !== undefined && (p.folded || takenInto(set, p) !== undefined) && isIn(p.parentId));
  };
  const known = new Set(byId.keys());
  const out: Array<Omit<Unselected, "missing"> & { missing: string[] }> = [];
  const named = new Map<string, string[]>();
  const among = set.proposals.filter((p) => chosen.has(p.id));
  for (const p of among) {
    if (p.condition === undefined) continue;
    const missing = [...new Set(dependsParts(p.condition, known).flatMap((part) => part.id ?? []))].filter(
      (id) => id !== p.id && !isIn(id),
    );
    named.set(p.id, missing);
    if (missing.length) out.push({ p, via: "depends", missing });
  }
  for (const [p] of tieGroups(among)) {
    const missing = p!.goesWith!.filter((id) => byId.has(id) && !isIn(id) && !named.get(p!.id)?.includes(id));
    if (missing.length) out.push({ p: p!, via: "goes", missing });
  }
  // Adding them must not put two competing versions together: which of those to take is the reader's own to choose.
  // What an amendment amends comes in with it, so that is judged too; one that cannot be added stands in nobody's way.
  const brings = (id: string | undefined): string[] => (id === undefined || chosen.has(id) ? [] : [id, ...brings(byId.get(id)?.parentId)]);
  const open = new Set(
    selectableIds(
      set,
      out.flatMap((u) => u.missing),
    ),
  );
  const all = new Set([...chosen, ...[...open].flatMap(brings)]);
  const companion = (id: string): Companion => ({
    id,
    standing: standingWords(set, byId.get(id)!),
    selectable: open.has(id) && !brings(id).some((x) => competingIds(set.proposals, byId.get(x)!).some((other) => all.has(other))),
  });
  return out.map((u) => ({ ...u, missing: u.missing.map(companion) }));
}
