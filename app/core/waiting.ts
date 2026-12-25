// The lines above the text: what someone else put to this person, and what changed since their last visit (SPEC §9, §10). Pure.
import { isDecided } from "./decision";
import { drawnProposals } from "./edit/inline";
import { namesReader } from "./mentions";
import type { IdeaSummary, WordingSuggestion } from "./passageIdeas";
import { updatedSince, type Seen } from "./proposalActivity";
import { foldState, heldOver } from "./proposalView";
import type { SetSnapshot, SnapProposal } from "./snapshot";

export type Waiting =
  | { kind: "mention"; proposal: string; comment: number; by: string }
  | { kind: "idea-mention"; ideaId: string; title: string; by: string; at: string }
  | { kind: "vote-open" | "held-over-due" | "not-folded"; proposal: string }
  | { kind: "suggestion"; proposal: string; suggestionId: string; by: string }
  | { kind: "declined"; proposal: string; suggestionId: string }
  | { kind: "unfiled"; ideaId: string; title: string; by: string };

/** The fields read from a suggestion activity row (`loadSuggestionActivity`). */
type SuggestionRow = {
  number: number;
  suggestionId: string;
  open: boolean;
  mine?: true;
  disposition: WordingSuggestion["disposition"];
  offered?: true;
  /** Present on proposals the reader reviews. */
  author?: string;
};

export function waitingFor(
  set: SetSnapshot,
  who: { name: string; role: string | undefined },
  people: readonly { name: string; role?: string }[],
  ideas: readonly IdeaSummary[],
  seen: { mentions(number: number): readonly (string | number)[] | undefined; ideas: Record<string, string> },
  today: string,
  suggestions: readonly SuggestionRow[] = [],
  left: (number: number) => readonly (string | number)[] | undefined = () => undefined,
): Waiting[] {
  const out: Waiting[] = [];
  for (const p of set.proposals) {
    if (p.state !== "open" || isDecided(set, p)) continue;
    const done = new Set(seen.mentions(p.number));
    // Commenting there answers whatever came before it (SPEC §9).
    const answered = Math.max(0, ...p.comments.map((c) => (c.by === who.name && c.withdrawnAt === undefined ? (c.id ?? 0) : 0)));
    for (const c of p.comments)
      if (
        c.id !== undefined &&
        c.id > answered &&
        !done.has(c.id) &&
        c.withdrawnAt === undefined &&
        c.by !== who.name &&
        namesReader(c.body, who, people)
      )
        out.push({ kind: "mention", proposal: p.id, comment: c.id, by: c.by });
  }
  // shortcut: a mention on another document's adopted text shows when that document is open; add a set-wide read if people miss them
  for (const i of ideas)
    if (i.mentionedAt && !i.resolvedAt && !i.filed && i.mentionedAt > (seen.ideas[i.ideaId] ?? ""))
      out.push({ kind: "idea-mention", ideaId: i.ideaId, title: i.title, by: i.mentionedBy ?? i.author, at: i.mentionedAt });
  for (const s of suggestions) {
    const p = set.proposals.find((x) => x.number === s.number);
    if (!p || p.state !== "open" || isDecided(set, p)) continue;
    const at = { proposal: p.id, suggestionId: s.suggestionId };
    if (s.mine && s.disposition !== "open") {
      if (s.disposition === "dismissed" && !s.offered && !left(p.number)?.includes(s.suggestionId)) out.push({ kind: "declined", ...at });
    } else if (s.open && s.disposition === "open" && s.author !== undefined && !p.locked)
      // Not while a vote is open: nobody can accept or decline it then. One's own is here when its reader is also the one who answers.
      out.push({ kind: "suggestion", ...at, by: s.author });
  }
  if (who.role !== "chair") return out;
  // A member's own unfiled wording is theirs to file.
  const files = new Set(people.filter((x) => x.role === "member" || x.role === "chair").map((x) => x.name));
  for (const i of ideas)
    if (i.changes?.length && !i.filed && !i.resolvedAt && i.author !== who.name && !files.has(i.author))
      out.push({ kind: "unfiled", ideaId: i.ideaId, title: i.title, by: i.author });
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
