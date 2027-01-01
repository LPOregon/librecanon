// The next meeting's list (SPEC §5, §8): the agenda a meeting started now would have, and what is put off past it. Pure.
import { agendaOf, toDecide } from "./meeting";
import { citesOf, heldNow } from "./proposalView";
import type { SetSnapshot, SnapProposal, Snapshot } from "./snapshot";

export type NextMeeting = { items: SnapProposal[]; later: Array<{ p: SnapProposal; to: string; note?: string | undefined }> };

/** `items`: the bar's agenda in its order. `later`: held over to a later day and not on it, the soonest first. `today`: the instance's day. */
export function nextMeeting(set: SetSnapshot, today: string, snap?: Snapshot): NextMeeting {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  const items = agendaOf(set, today, snap).map((id) => byId.get(id)!);
  const later = set.proposals
    .flatMap((p) => {
      const held = !items.includes(p) && toDecide(set, p) && heldNow(set, p, today);
      return held ? [{ p, ...held }] : [];
    })
    .sort((a, b) => a.to.localeCompare(b.to) || a.p.number - b.p.number);
  return { items, later };
}

/** "Copy list": one line an item, to paste into an email: "#J · Quiet hours end at 7 · Rule 1.1". */
export const nextMeetingText = (set: SetSnapshot, items: readonly SnapProposal[]): string =>
  items.map((p) => [`#${p.id}`, p.title, citesOf(set, p).join("; ")].filter(Boolean).join(" · ")).join("\n");
