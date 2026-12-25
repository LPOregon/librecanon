// The lines above the text: what someone else put to this person, and what changed since their last visit (SPEC §9, §10). Pure.
import { isDecided } from "./decision";
import { drawnProposals } from "./edit/inline";
import { namesReader } from "./mentions";
import type { IdeaSummary } from "./passageIdeas";
import { updatedSince, type Seen } from "./proposalActivity";
import { foldState, heldOver } from "./proposalView";
import type { SetSnapshot, SnapProposal } from "./snapshot";

export type Waiting =
  | { kind: "mention"; proposal: string; comment: number; by: string }
  | { kind: "idea-mention"; ideaId: string; title: string; by: string }
  | { kind: "vote-open" | "held-over-due" | "not-folded"; proposal: string };

export function waitingFor(
  set: SetSnapshot,
  who: { name: string; role: string | undefined },
  people: readonly { name: string }[],
  ideas: readonly IdeaSummary[],
  seen: { mentions(number: number): readonly (string | number)[] | undefined; ideas: Record<string, string> },
  today: string,
): Waiting[] {
  const out: Waiting[] = [];
  for (const p of set.proposals) {
    // Read marks go at sign-out, so without this every old mention would come back at the next sign-in.
    if (p.state !== "open" || isDecided(set, p)) continue;
    const read = new Set(seen.mentions(p.number));
    for (const c of p.comments)
      if (c.id !== undefined && !read.has(c.id) && c.withdrawnAt === undefined && c.by !== who.name && namesReader(c.body, who, people))
        out.push({ kind: "mention", proposal: p.id, comment: c.id, by: c.by });
  }
  // shortcut: a mention on another document's adopted text shows when that document is open; add a set-wide read if people miss them
  for (const i of ideas)
    if (i.mentionedAt && !i.resolvedAt && i.mentionedAt > (seen.ideas[i.ideaId] ?? ""))
      out.push({ kind: "idea-mention", ideaId: i.ideaId, title: i.title, by: i.mentionedBy ?? i.author });
  if (who.role !== "chair") return out;
  for (const p of set.proposals) {
    if (p.state !== "open") continue;
    if (p.locked && !isDecided(set, p)) out.push({ kind: "vote-open", proposal: p.id });
    const held = heldOver(set, p);
    if (held && held.to <= today) out.push({ kind: "held-over-due", proposal: p.id });
    const children = set.proposals.filter((c) => c.parentId === p.id);
    for (const c of foldState(set, children).unfolded) out.push({ kind: "not-folded", proposal: c.id });
  }
  return out;
}

/** The proposals the text shows that changed since this browser last opened them, or were filed after `newest` and not opened yet. */
export function updatedProposals(
  set: SetSnapshot,
  docId: string,
  seenOf: (number: number) => Seen,
  newest: number | undefined,
): SnapProposal[] {
  return drawnProposals(set, docId).filter((p) => {
    const seen = seenOf(p.number);
    return seen.visit ? updatedSince(seen, p) : newest !== undefined && p.number > newest;
  });
}
