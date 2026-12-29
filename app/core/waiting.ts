// The lines above the text: what someone else put to this person, and what changed since their last visit (SPEC §9, §10). Pure.
import { changesIn } from "./docLabel";
import { isDecided } from "./decision";
import { effectiveText } from "./edit/draft";
import { drawnProposals, listed } from "./edit/inline";
import { suggestionStands } from "./edit/suggestionTarget";
import { namesReader } from "./mentions";
import type { IdeaSummary, SuggestionWords, WordingSuggestion } from "./passageIdeas";
import { lastAssignment, lastWithdrawal, updatedSince, wentWith, type Seen } from "./proposalActivity";
import { foldState, heldOver } from "./proposalView";
import { ANONYMOUS } from "./redact";
import type { SetSnapshot, SnapProposal } from "./snapshot";

export type Waiting =
  | { kind: "mention"; proposal: string; comment: number; by: string }
  | { kind: "idea-mention"; ideaId: string; title: string; by: string; at: string }
  | { kind: "vote-open" | "held-over-due" | "not-folded"; proposal: string }
  | { kind: "suggestion"; proposal: string; suggestionId: string; by: string }
  | { kind: "declined"; proposal: string; suggestionId: string }
  | { kind: "unfiled"; ideaId: string; title: string; by: string }
  | { kind: "filed"; proposal: string }
  | { kind: "amendment-gone"; proposal: string; parent: string; event: string }
  | { kind: "suggestion-gone"; proposal: string; event: string };

/** The fields read from a suggestion activity row (`loadSuggestionActivity`). */
type SuggestionRow = {
  number: number;
  suggestionId: string;
  open: boolean;
  mine?: true;
  disposition: WordingSuggestion["disposition"];
  offered?: true;
  /** The reader's own, declined: what was suggested, to tell whether it has been typed in since. */
  words?: SuggestionWords;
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
  for (const i of ideas) {
    const p = i.filedForYou && set.proposals.find((x) => x.number === i.filed?.number);
    if (p && p.state === "open" && !isDecided(set, p) && !left(p.number)?.includes("filed")) out.push({ kind: "filed", proposal: p.id });
  }
  for (const s of suggestions) {
    const p = set.proposals.find((x) => x.number === s.number);
    if (!p || p.state !== "open" || isDecided(set, p)) continue;
    const at = { proposal: p.id, suggestionId: s.suggestionId };
    if (s.mine && s.disposition !== "open") {
      // Typed into the place it was suggested for, it reads "Accepted" on the proposal (SPEC §9) and waits for nothing.
      const stands =
        s.words && suggestionStands(effectiveText(set, p, s.words.range.docId), s.words.range, s.words.excerpt, s.words.replacement);
      if (s.disposition === "dismissed" && !s.offered && !stands && !left(p.number)?.includes(s.suggestionId))
        out.push({ kind: "declined", ...at });
    } else if (s.open && s.disposition === "open" && s.author !== undefined && !p.locked)
      // Not while a vote is open: nobody can accept or decline it then. One's own is here when its reader is also the one who answers.
      out.push({ kind: "suggestion", ...at, by: s.author });
  }
  for (const p of set.proposals) {
    const done = left(p.number);
    const event = lastWithdrawal(p);
    if (!event || event.by === who.name || done?.includes(event.id)) continue;
    const root = wentWith(event);
    if (p.parentId && p.author === who.name && root) out.push({ kind: "amendment-gone", proposal: p.id, parent: root, event: event.id });
    if (suggestions.some((s) => s.number === p.number && s.mine && s.open && s.disposition === "open"))
      out.push({ kind: "suggestion-gone", proposal: p.id, event: event.id });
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

/** Withdrawn proposals this person wrote (the chair withdrew it), commented on, amended or suggested on, not yet seen here (SPEC §10).
 * A first visit has seen them. */
export function withdrawnNews(
  set: SetSnapshot,
  docId: string,
  who: { name: string },
  seenOf: (number: number) => Seen,
  newest: number | undefined,
  suggestedOn: ReadonlySet<number>,
): SnapProposal[] {
  if (newest === undefined) return [];
  return set.proposals.filter((p) => {
    const event = lastWithdrawal(p);
    if (!event || !p.edits[docId]?.length || event.by === who.name || seenOf(p.number).gone?.includes(event.id)) return false;
    return (
      p.author === who.name ||
      p.comments.some((c) => c.by === who.name) ||
      set.proposals.some((c) => c.parentId === p.id && c.author === who.name) ||
      suggestedOn.has(p.number)
    );
  });
}

/** The event by which someone else gave this person the open proposal, until it has been told here (SPEC §10). */
export function assignmentOf(p: SnapProposal, who: { name: string }, seen: Seen) {
  const event = lastAssignment(p);
  return p.state === "open" && p.author === who.name && event && event.by !== who.name && !seen.gone?.includes(event.id)
    ? event
    : undefined;
}

/** Proposals given to this person, on this document's page or, with no wording, on every page. A first visit has seen them. */
export function assignedNews(
  set: SetSnapshot,
  docId: string,
  who: { name: string },
  seenOf: (number: number) => Seen,
  newest: number | undefined,
): SnapProposal[] {
  if (newest === undefined) return [];
  return set.proposals.filter((p) => {
    const changes = changesIn(p);
    const here = changes[docId]?.length || !Object.values(changes).some((edits) => edits.length);
    return !!here && !!assignmentOf(p, who, seenOf(p.number));
  });
}

export const assignmentLine = (p: SnapProposal, by: string) => `#${p.id} ${p.title} was assigned to you by ${by}`;

export function withdrawalLine(p: SnapProposal): string {
  const gone = `#${p.id} was withdrawn`;
  // Where names are hidden, author and actor read alike whoever acted.
  const event = lastWithdrawal(p);
  if (p.author !== ANONYMOUS && event?.by === p.author) return `${gone} by its author.`;
  const root = wentWith(event);
  if (p.parentId && root) return `${gone} with #${root}.`;
  // The chair's note is required on another's draft; without one, a different name may be the author renamed since.
  return p.author !== ANONYMOUS && event?.note ? `${gone} by the chair.` : `${gone}.`;
}

/** What withdrawing this proposal takes with it (worker/lifecycle.ts): every open amendment below it that is not before a vote or decided. */
export const goesWith = (set: SetSnapshot, p: SnapProposal): SnapProposal[] =>
  set.proposals.filter((c) => c.parentId === p.id).flatMap((c) => [...(c.state === "open" && !c.locked ? [c] : []), ...goesWith(set, c)]);

/** What may be named as the replacement when `p` is withdrawn (SPEC §5): open proposals, and an amendment's siblings, that do not go with it. */
export function replacements(set: SetSnapshot, p: SnapProposal): SnapProposal[] {
  const going = new Set(goesWith(set, p).map((c) => c.id));
  return set.proposals.filter(
    (q) => q.state === "open" && q.id !== p.id && (q.parentId === undefined || q.parentId === p.parentId) && !going.has(q.id),
  );
}

/** The withdraw sheet's line naming that; null when nothing goes with it. */
export function withdrawWarning(id: string, amendments: readonly string[], suggestions: number): string | null {
  const parts: string[] = [];
  if (amendments.length) parts.push(`withdraws ${amendments.length === 1 ? "amendment" : "amendments"} ${listed([...amendments])}`);
  if (suggestions) parts.push(`closes ${suggestions} ${suggestions === 1 ? "suggestion" : "suggestions"}`);
  return parts.length ? `Withdrawing #${id} also ${parts.join(" and ")}.` : null;
}

/** A row of "Yours" for someone who cannot propose: a suggestion they made and what became of it (SPEC §9). */
export type OwnSuggestion = { key: string; to: { proposal: string } | { ideaId: string }; title: string; outcome: string };

export function ownSuggestions(set: SetSnapshot, suggestions: readonly SuggestionRow[], ideas: readonly IdeaSummary[]): OwnSuggestion[] {
  const out: OwnSuggestion[] = [];
  const byNumber = new Map(set.proposals.map((p) => [p.number, p]));
  for (const s of suggestions) {
    const p = s.mine && byNumber.get(s.number);
    if (!p) continue;
    const taken =
      s.disposition === "accepted" ||
      s.disposition === "recorded" ||
      (s.words && suggestionStands(effectiveText(set, p, s.words.range.docId), s.words.range, s.words.excerpt, s.words.replacement));
    const outcome = taken
      ? `accepted into #${p.id}`
      : s.disposition === "withdrawn"
        ? "withdrawn"
        : s.offered
          ? "put to the committee"
          : s.disposition === "dismissed"
            ? "declined"
            : p.state !== "open" || isDecided(set, p)
              ? `closed with #${p.id}`
              : "open";
    out.push({ key: s.suggestionId, to: { proposal: p.id }, title: `#${p.id} ${p.title}`, outcome });
  }
  // Wording sent from the adopted text is an idea until someone files it: filed, it is a proposal.
  for (const i of ideas) {
    if (i.filed) {
      const p = i.filedForYou && byNumber.get(i.filed.number);
      if (p)
        out.push({
          key: i.ideaId,
          to: { proposal: p.id },
          title: `#${p.id} ${p.title}`,
          outcome: p.state === "open" ? `accepted into #${p.id}` : `closed with #${p.id}`,
        });
    } else if (i.mine && (i.changes?.length || i.worded))
      out.push({ key: i.ideaId, to: { ideaId: i.ideaId }, title: i.title, outcome: i.resolvedAt ? "resolved" : "open" });
  }
  return out;
}
