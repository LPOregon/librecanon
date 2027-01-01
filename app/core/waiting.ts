// The lines above the text: what someone else put to this person, and what changed since their last visit (SPEC §9, §10). Pure.
import { changesIn } from "./docLabel";
import { isDecided, placedInPackage, standingDecision } from "./decision";
import { effectiveText, ownParent } from "./edit/draft";
import { drawnProposals, listed } from "./edit/inline";
import { suggestionStands } from "./edit/suggestionTarget";
import { toDecide } from "./meeting";
import { namesReader } from "./mentions";
import { splitlines } from "./merge/merge";
import { articlesTouched, subUnitOf } from "./compute";
import { fmtDate } from "./format";
import {
  foldedTitle,
  type IdeaSummary,
  type ReportTextDeclined,
  type ReportTextWaiting,
  type SuggestionWords,
  type WordingSuggestion,
} from "./passageIdeas";
import { editable, updatable } from "./proposalActions";
import { lastAssignment, lastWithdrawal, updatedSince, wentWith, type Seen } from "./proposalActivity";
import { foldState, heldOver, inParent, placeCite } from "./proposalView";
import { ANONYMOUS } from "./redact";
import { conflictMap } from "./report";
import { underDecidedAgainst } from "./select";
import type { SetSnapshot, SnapComment, SnapProposal } from "./snapshot";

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

/** When nothing more was to be done about it: the decision that stands, or how it closed. Null while it is before the committee. */
function settledAt(set: SetSnapshot, p: SnapProposal): string | null {
  if (p.state === "open") return isDecided(set, p) ? (standingDecision(set, p)?.date ?? "") : null;
  const last = p.stateHistory.findLast((e) => e.event === "withdraw" || e.event === "fold" || e.event === "cycle-closed");
  return last?.recordedAt ?? last?.date ?? "";
}

/**
 * Whether the reader wrote this comment. `own`: the ids the Worker says are theirs (by fingerprint), read with their private activity, which
 * may be older than the comment. The name tells as well, except where names are hidden and every author reads the same.
 */
export const isOwnComment = (c: Pick<SnapComment, "id" | "by">, name: string | undefined, own?: ReadonlySet<number>): boolean =>
  (c.id !== undefined && own?.has(c.id) === true) || (c.by === name && c.by !== ANONYMOUS);

export function waitingFor(
  set: SetSnapshot,
  who: { name: string; role: string | undefined },
  people: readonly { name: string; role?: string }[],
  ideas: readonly IdeaSummary[],
  seen: { mentions(number: number): readonly (string | number)[] | undefined; ideas: Record<string, string> },
  today: string,
  suggestions: readonly SuggestionRow[] = [],
  left: (number: number) => readonly (string | number)[] | undefined = () => undefined,
  own?: ReadonlySet<number>,
): Waiting[] {
  const out: Waiting[] = [];
  const mine = (c: SnapComment) => isOwnComment(c, who.name, own);
  for (const p of set.proposals) {
    // A decision answers what was asked before it; what is written after it, on a closed proposal too, still names somebody.
    const settled = settledAt(set, p);
    const done = new Set(seen.mentions(p.number));
    // Commenting there answers whatever came before it (SPEC §9).
    const answered = Math.max(0, ...p.comments.map((c) => (mine(c) && c.withdrawnAt === undefined ? (c.id ?? 0) : 0)));
    for (const c of p.comments)
      if (
        c.id !== undefined &&
        c.id > answered &&
        !done.has(c.id) &&
        c.withdrawnAt === undefined &&
        !mine(c) &&
        (settled === null || c.createdAt >= settled) &&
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

/**
 * A row of "Waiting for you" (SPEC §9): `waitingFor`'s, what waits on the state of the reader's own proposals, another's proposal that
 * conflicts with one of them (`proposal`; `yours` are the reader's) or, for a chair, what waits on
 * proposals without an author and comments on the adopted text. `due`: more than three held-over items come due, as one row.
 */
export type WaitingRow =
  | Waiting
  | { kind: "earlier-text" | "no-longer-fits" | "no-author" | "report-text"; proposal: string }
  | { kind: "due"; count: number }
  | { kind: "conflict"; proposal: string; yours: string[] }
  | { kind: "report-declined"; proposal: string; ids: number[] }
  | { kind: "comment"; ideaId: string; title: string; by: string; at: string; place: string };

/** A title in quotation marks: those it has itself become single ones. */
const quoted = (title: string): string => `“${foldedTitle(title).replace(/[“"]([^“”"]*)[”"]/g, "‘$1’")}”`;

/** Where on today's text an adopted-text comment stands ("Rule 2.2"), or its own first words where that cannot be told. */
export function ideaPlaceWords(set: SetSnapshot, idea: Pick<IdeaSummary, "anchor" | "title">): string {
  const doc = set.documents.find((d) => d.id === idea.anchor.docId);
  const { start, end, sha } = idea.anchor;
  const unit = subUnitOf(set.config.documents.find((d) => d.id === idea.anchor.docId)?.structure);
  const [at] = doc && doc.base.sha === sha ? articlesTouched(splitlines(doc.base.text), [[start, end, []]], unit) : [];
  return (at && placeCite(at)) || quoted(idea.title);
}

/** A question or remark on the adopted text by somebody else, open and not wording to file. */
export const isRemark = (i: IdeaSummary, name: string): boolean =>
  !i.mine && i.author !== name && !i.filed && !i.resolvedAt && !i.changes?.length && !i.worded;

/** What of `p`, its reader's own, keeps it from going on: only while its author can do something about it. */
function ownBehind(set: SetSnapshot, p: SnapProposal): "earlier-text" | "no-longer-fits" | undefined {
  if (inParent(set, p)) return undefined;
  if (updatable(set, p)) return "earlier-text";
  return p.behind?.result === "conflict" && editable(set, p) && !underDecidedAgainst(set, p) ? "no-longer-fits" : undefined;
}

/**
 * The others' proposals, still to decide or recommended, that cannot pass with one of the reader's own undecided ones: one row each,
 * worked out from the text, gone when the conflict goes. One the reader declared their own a competing version of is not told them.
 */
function conflicting(set: SetSnapshot, name: string): WaitingRow[] {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  const above = (id: string): string[] => {
    const parent = byId.get(id)?.parentId;
    return parent === undefined ? [] : [parent, ...above(parent)];
  };
  const known = new Map<string, readonly string[]>();
  const clashes = (id: string): readonly string[] => {
    const hit = known.get(id) ?? conflictMap(set, id).get(id) ?? [];
    known.set(id, hit);
    return hit;
  };
  const found = new Map<string, string[]>();
  for (const p of set.proposals) {
    if (p.author !== name || p.state !== "open" || isDecided(set, p) || inParent(set, p)) continue;
    for (const id of clashes(p.id)) {
      const q = byId.get(id)!;
      if (q.author === name || p.alternatives.includes(id) || !(toDecide(set, q) || placedInPackage(set, q, byId))) continue;
      // Where what an amendment of mine amends conflicts too, that is said of my proposal, or is its author's to hear.
      if (above(p.id).some((a) => clashes(a).includes(id))) continue;
      found.set(id, [...(found.get(id) ?? []), p.id]);
    }
  }
  // An amendment of another's carries its parent's conflicts: it says only those its parent's row does not.
  return [...found].flatMap(([proposal, mine]): WaitingRow[] => {
    const said = new Set(above(proposal).flatMap((a) => found.get(a) ?? []));
    const yours = mine.filter((id) => !said.has(id));
    return yours.length ? [{ kind: "conflict", proposal, yours }] : [];
  });
}

export function waitingRows(
  set: SetSnapshot,
  who: { name: string; role: string | undefined },
  read: {
    people: readonly { name: string; role?: string }[];
    /** The open document's adopted-text comments, placed on today's text where they can be. */
    ideas: readonly IdeaSummary[];
    seen: Parameters<typeof waitingFor>[4];
    /** The reader's own day, YYYY-MM-DD. */
    today: string;
    suggestions?: readonly SuggestionRow[];
    left?: (number: number) => readonly (string | number)[] | undefined;
    /** Numbers of the open proposals with no author on the committee, which only the Worker can tell. */
    authorless?: ReadonlySet<number> | undefined;
    /** Ids of the reader's own comments, as the Worker tells them. */
    ownComments?: ReadonlySet<number> | undefined;
    /** Decisions with report text to accept, as the Worker tells the chair. */
    reportText?: readonly ReportTextWaiting[] | undefined;
    /** The reader's own report text the chair declined, as the Worker tells them alone. */
    reportTextDeclined?: readonly ReportTextDeclined[] | undefined;
  },
): WaitingRow[] {
  const { people, ideas, seen, today, suggestions, left, authorless, ownComments, reportText, reportTextDeclined } = read;
  const base = waitingFor(set, who, people, ideas, seen, today, suggestions, left, ownComments);
  const due = base.filter((w) => w.kind === "held-over-due").length;
  const at = base.findIndex((w) => w.kind === "held-over-due");
  const rows: WaitingRow[] =
    due > 3
      ? base.flatMap((w, i): WaitingRow[] => (w.kind !== "held-over-due" ? [w] : i === at ? [{ kind: "due", count: due }] : []))
      : base;
  // Where names are hidden the reader's own are not told apart.
  const proposes = who.role === "member" || who.role === "chair";
  const own = [
    ...set.proposals.flatMap((p): WaitingRow[] => {
      const kind = p.author === who.name && proposes ? ownBehind(set, p) : undefined;
      return kind ? [{ kind, proposal: p.id }] : [];
    }),
    ...(proposes ? conflicting(set, who.name) : []),
    ...declinedText(set, reportTextDeclined, left),
  ];
  if (who.role !== "chair") return [...rows, ...own];
  const named = new Set(rows.flatMap((w) => ("ideaId" in w ? [w.ideaId] : [])));
  return [
    ...rows,
    ...own,
    ...set.proposals
      .filter((p) => authorless?.has(p.number) && p.state === "open" && !p.minorityReport && !isDecided(set, p) && !inParent(set, p))
      .map((p): WaitingRow => ({ kind: "no-author", proposal: p.id })),
    ...reportTextWaiting(set, reportText).map((proposal): WaitingRow => ({ kind: "report-text", proposal })),
    ...ideas
      .filter((i) => isRemark(i, who.name) && !i.replyCount && !named.has(i.ideaId) && i.at > (seen.ideas[i.ideaId] ?? ""))
      .map((i): WaitingRow => ({
        kind: "comment",
        ideaId: i.ideaId,
        title: i.title,
        by: i.author,
        at: i.at,
        place: ideaPlaceWords(set, i),
      })),
  ];
}

/** The words of a row. */
export function waitingLine(set: SetSnapshot, who: { name: string }, w: WaitingRow): string {
  if (w.kind === "mention") return `${w.by} named you in a comment on #${w.proposal}`;
  if (w.kind === "idea-mention") return `${w.by} named you in a comment on ${quoted(w.title)}`;
  if (w.kind === "unfiled") return `${w.by} suggested wording for ${quoted(w.title)}`;
  if (w.kind === "comment") return `${w.by} commented on ${w.place}`;
  if (w.kind === "due") return `${w.count} held-over items are due`;
  if (w.kind === "conflict") return `#${w.proposal} conflicts with your ${listed(w.yours)}`;
  if (w.kind === "report-text") return `Report text for #${w.proposal} is waiting for you`;
  if (w.kind === "report-declined") return `Your report text for #${w.proposal} was declined`;
  const p = set.proposals.find((x) => x.id === w.proposal);
  const id = `#${w.proposal}`;
  const onto = p?.behind && p.behind.onto !== "adopted" ? `#${p.behind.onto}` : "the adopted text";
  switch (w.kind) {
    case "suggestion":
      return `${w.by === who.name ? "You" : w.by} suggested a change to ${p?.author === who.name ? "your " : ""}${id}`;
    // The row does not say who declined: the author or the chair could have.
    case "declined":
      return `Your suggestion on ${id} was declined`;
    case "filed":
      return `Your idea was filed as ${id}`;
    case "amendment-gone":
      return `Your amendment ${id} was withdrawn with #${w.parent}`;
    case "suggestion-gone":
      return `${id} was withdrawn with your suggestion on it`;
    case "vote-open":
      return `${id}: the vote is open`;
    case "held-over-due":
      return `${id} is due: held over to ${fmtDate((p && heldOver(set, p)?.to) ?? "")}`;
    case "earlier-text":
      return `${id} is on an earlier text`;
    case "no-longer-fits":
      return `${id} no longer fits ${onto}`;
    case "no-author":
      return `${id} has no author on the committee`;
    case "not-folded":
      return `${id} is adopted and not yet folded into #${p && ownParent(set, p)?.id}`;
  }
}

/** Whether report text written for `decision` can still go into the Report: it stands, and puts the proposal in the package. */
function takesText(set: SetSnapshot, p: SnapProposal, decision: number): boolean {
  if (p.parentId !== undefined || p.minorityReport !== undefined || p.state !== "open") return false;
  if (!set.config.template.some((t) => t.role === "rationale")) return false;
  const stands = standingDecision(set, p);
  return String(decision) === stands?.id && set.config.statuses.find((s) => s.id === stands.status)?.in_package === true;
}

/**
 * The proposals with report text waiting for the chair (SPEC §5), by number: those of `waiting`, which the Worker tells the chair alone,
 * whose text was written for the decision that still stands.
 */
export function reportTextWaiting(set: SetSnapshot, waiting: readonly ReportTextWaiting[] = []): string[] {
  if (!waiting.length) return [];
  return set.proposals
    .filter((p) => waiting.some((w) => w.proposal === p.id && takesText(set, p, w.decision)))
    .sort((a, b) => a.number - b.number)
    .map((p) => p.id);
}

/** One row for each proposal where the reader's report text was declined and they have not pressed Done on it. */
function declinedText(
  set: SetSnapshot,
  declined: readonly ReportTextDeclined[] = [],
  left?: (number: number) => readonly (string | number)[] | undefined,
): WaitingRow[] {
  if (!declined.length) return [];
  return set.proposals.flatMap((p): WaitingRow[] => {
    const done = new Set(left?.(p.number));
    const ids = declined.filter((d) => d.proposal === p.id && !done.has(d.id) && takesText(set, p, d.decision)).map((d) => d.id);
    return ids.length ? [{ kind: "report-declined", proposal: p.id, ids }] : [];
  });
}

/** The state "Yours" says beside one's own proposal, in the words of "Waiting for you"; undefined where there is nothing to say. */
export function ownTag(set: SetSnapshot, p: SnapProposal): string | undefined {
  if (p.state === "withdrawn") return "withdrawn";
  const parent = inParent(set, p);
  if (parent) return `in #${parent}`;
  const kind = ownBehind(set, p);
  return kind && { "earlier-text": "earlier text", "no-longer-fits": "no longer fits" }[kind];
}

/** The proposals the text shows that changed since this browser last saw them, or were filed after `newest` and not opened yet. */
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
export const withdrawnWith = (set: SetSnapshot, p: SnapProposal): SnapProposal[] =>
  set.proposals
    .filter((c) => c.parentId === p.id)
    .flatMap((c) => [...(c.state === "open" && !c.locked ? [c] : []), ...withdrawnWith(set, c)]);

/** What may be named as the replacement when `p` is withdrawn (SPEC §5): open proposals, and an amendment's siblings, that do not go with it. */
export function replacements(set: SetSnapshot, p: SnapProposal): SnapProposal[] {
  const going = new Set(withdrawnWith(set, p).map((c) => c.id));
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

const MOVED = "no longer fits";
/** A row of "Yours": a suggestion the reader made and what became of it (SPEC §9). */
export type OwnSuggestion = { key: string; to: { proposal: string } | { ideaId: string }; title: string; outcome: string };

/**
 * `openOnly`: for someone who can propose, whose list is their proposals: only what still waits for an answer.
 * `moved`: the ideas whose wording was written on a passage changed since, which only their author can suggest again.
 */
export function ownSuggestions(
  set: SetSnapshot,
  suggestions: readonly SuggestionRow[],
  ideas: readonly IdeaSummary[],
  openOnly = false,
  moved: ReadonlySet<string> = new Set(),
): OwnSuggestion[] {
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
    // Not its title: the proposal is somebody else's, and what became of the suggestion is not what became of it.
    out.push({ key: s.suggestionId, to: { proposal: p.id }, title: `Your suggested wording on #${p.id}`, outcome });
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
      out.push({
        key: i.ideaId,
        to: { ideaId: i.ideaId },
        title: i.title,
        outcome: i.resolvedAt ? "resolved" : moved.has(i.ideaId) ? MOVED : "open",
      });
  }
  return openOnly ? out.filter((s) => s.outcome === "open" || s.outcome === MOVED) : out;
}
