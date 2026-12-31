// What the Proposals list and Combined say about a selection and its rows (SPEC §8). Pure.
import { isDecided, voteOpen } from "./decision";
import { listed } from "./edit/inline";
import { isNoChange } from "./minority";
import { decidedAgainst, isWithdrawn, underDecidedAgainst } from "./select";
import type { SetSnapshot, SnapProposal } from "./snapshot";

/** Whether an earlier decision, since reconsidered, recommended it. */
const wasRecommended = (set: SetSnapshot, p: SnapProposal): boolean =>
  p.statusHistory.some((e) => e.reconsiders === undefined && set.config.statuses.find((s) => s.id === e.status)?.in_package === true);

/** Why one that can no longer be selected left the selection, as said of one and of several. */
function whyLeft(set: SetSnapshot, p: SnapProposal): [string, string] {
  if (isWithdrawn(p)) return ["it was withdrawn", "they were withdrawn"];
  if (p.folded) return [`it was folded into #${p.parentId}`, `they were folded into #${p.parentId}`];
  if (p.state === "closed") return ["it is closed", "they are closed"];
  if (decidedAgainst(set, p)) {
    if (p.parentId) return ["it was decided against", "they were decided against"];
    return wasRecommended(set, p)
      ? ["it is no longer recommended", "they are no longer recommended"]
      : ["it was not recommended", "they were not recommended"];
  }
  if (underDecidedAgainst(set, p)) return ["the proposal it amends was decided against", "the proposals they amend were decided against"];
  if (isNoChange(p)) return ["it asks for no change", "they ask for no change"];
  return ["the proposal it amends was withdrawn", "the proposals they amend were withdrawn"];
}

/** "#Q left the selection: it was not recommended.", one sentence for each reason. */
export function leftSelectionWords(set: SetSnapshot, ids: readonly string[]): string {
  const byReason = new Map<string, { many: string; ids: string[] }>();
  for (const id of ids) {
    const p = set.proposals.find((x) => x.id === id);
    if (!p) continue;
    const [one, many] = whyLeft(set, p);
    const group = byReason.get(one) ?? { many, ids: [] };
    group.ids.push(id);
    byReason.set(one, group);
  }
  return [...byReason].map(([one, g]) => `${listed(g.ids)} left the selection: ${g.ids.length === 1 ? one : g.many}.`).join(" ");
}

export const noLongerFits = (ids: string[]): string =>
  ids.length === 1
    ? `${listed(ids)} no longer fits the adopted text. Its author or the chair updates it before it can be combined.`
    : `${listed(ids)} no longer fit the adopted text. Their authors or the chair update them before they can be combined.`;

/** What Combined says on arriving by "Read in context": only what can be combined is said to be showing. */
export function arrivalWords(read: readonly string[], misfits: readonly string[]): string {
  const shown = read.filter((id) => !misfits.includes(id));
  const out = read.filter((id) => misfits.includes(id));
  return [
    shown.length ? `Showing ${listed(shown)} in the combined text. It is now your selection.` : "",
    out.length ? noLongerFits(out) : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Where a competing version stands, said beside its number: "" while there is nothing to say. */
export function rivalStanding(set: SetSnapshot, q: SnapProposal): string {
  if (isWithdrawn(q)) return "withdrawn";
  if (isDecided(set, q)) return (set.config.statuses.find((s) => s.id === q.status)?.label ?? q.status).toLowerCase();
  return voteOpen(set, q)?.toLowerCase() ?? "";
}
