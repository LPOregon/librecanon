// The line the set's people read while the chair's meeting is on (SPEC §5, Members' line). Pure.
import { isDecided, standingDecision } from "./decision";
import { noteOf } from "./edit/inline";
import type { Route } from "./route";
import type { SetSnapshot } from "./snapshot";

/** Where the line leads: the item's own page for an amendment, whose note on Text is its proposal's, and for a change to no text; else its note. */
export function itemRoute(set: SetSnapshot, id: string): Route {
  const noted = set.proposals.find((p) => p.id === id)?.parentId === undefined ? noteOf(set, id) : undefined;
  if (!noted) return { kind: "proposal", set: set.id, id };
  return { kind: "text", set: set.id, note: noted.note, ...(noted.doc !== set.documents[0]!.id && { doc: noted.doc }) };
}

/** What the Decided filter of Proposals lists under `day`: the open proposals whose standing decision has that date. */
export const decidedOn = (set: SetSnapshot, day: string): number =>
  set.proposals.filter((p) => p.state === "open" && isDecided(set, p) && standingDecision(set, p)?.date === day).length;
