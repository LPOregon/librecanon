// The line the set's people read while the chair's meeting is on (SPEC §5, Members' line). Pure.
import { isDecided, mannerText, standingDecision } from "./decision";
import { noteOf } from "./edit/inline";
import { fmtDate } from "./format";
import { lastOfResult, standingGroup } from "./meeting";
import { heldOver, standingState } from "./proposalView";
import type { Route } from "./route";
import type { SetSnapshot, SnapProposal } from "./snapshot";

/** Where the line leads: the item's own page for an amendment, whose note on Text is its proposal's, and for a change to no text; else its note. */
export function itemRoute(set: SetSnapshot, id: string): Route {
  const noted = set.proposals.find((p) => p.id === id)?.parentId === undefined ? noteOf(set, id) : undefined;
  if (!noted) return { kind: "proposal", set: set.id, id };
  return { kind: "text", set: set.id, note: noted.note, ...(noted.doc !== set.documents[0]!.id && { doc: noted.doc }) };
}

/** What the Decided filter of Proposals lists under `day`: the open proposals whose standing decision has that date. */
export const decidedOn = (set: SetSnapshot, day: string): number =>
  set.proposals.filter((p) => p.state === "open" && isDecided(set, p) && standingDecision(set, p)?.date === day).length;

/** `lead` before the item's title and `result` after it, or after the numbers of `together`, all that the one result was recorded for; `mark`: what the item's row and page say of it, null where they say it already. */
export type Standing = { lead: string; result: string; mark: string | null; together?: string[] };

/**
 * Where the item in the chair's bar stands, as its readers are told (SPEC §5, Members' line). The bar stays on an item once it is settled, so
 * the record says whether it is still before the committee: only the set's newest result, recorded `today`, is "just decided".
 */
export function itemStands(set: SetSnapshot, p: SnapProposal, today: string): Standing {
  const now = "Before the committee now";
  const decision = standingDecision(set, p);
  if (!decision) {
    const hold = heldOver(set, p);
    return hold && hold.to > today && standingState(p).at(-1)?.date === today
      ? { lead: `Held over until ${fmtDate(hold.to)}`, result: "", mark: null }
      : { lead: now, result: "", mark: now };
  }
  const def = set.config.statuses.find((s) => s.id === decision.status);
  const label = def?.label ?? decision.status;
  const last = lastOfResult(set, decision);
  const newest = set.proposals.every((x) => Number(standingDecision(set, x)?.id ?? 0) <= last);
  if (decision.date !== today || !newest) return { lead: now, result: label, mark: now };
  const together = standingGroup(set, decision);
  return {
    lead: "Just decided",
    // Of several, each may or may not read "as amended": said of none.
    result: [label, mannerText(together ? { ...decision, asAmended: undefined } : decision, def)].filter(Boolean).join(", "),
    mark: "Just decided",
    ...(together && { together }),
  };
}
