// "Since your last visit" (SPEC §9): what is new to this browser above the text, each said once, and the marks that say it was. Pure but for
// the marks, which are the `librecanon:activity:` values of proposalActivity.ts.
import { latestClose, yearClosedLine } from "./closedYear";
import { changesIn } from "./docLabel";
import { ownParent } from "./edit/draft";
import { adoptedNote } from "./documentChanges";
import type { IdeaSummary } from "./passageIdeas";
import {
  changesSince,
  ideasReadHere,
  isNewIdea,
  markActivity,
  markIdeasRead,
  markSet,
  markVisit,
  readActivity,
  readIdeaMentions,
  readSetMarks,
  RESTATED,
  type Seen,
  type SetMarks,
  updatedSince,
} from "./proposalActivity";
import { inParent } from "./proposalView";
import type { SetSnapshot, SnapProposal } from "./snapshot";
import {
  assignedNews,
  assignmentLine,
  assignmentOf,
  ideaPlaceWords,
  isRemark,
  updatedProposals,
  withdrawalLine,
  withdrawnNews,
  type WaitingRow,
} from "./waiting";

type Reader = { name: string; role: string | undefined };
/** Beside the event ids of `gone`: that its words are in its parent was told. */
const TAKEN = "taken";

/** Marks a proposal as seen: opened, or passed over with "Mark all as seen". Everything said once about it is told. */
export function markSeen(owner: string | undefined, set: SetSnapshot, p: SnapProposal) {
  markVisit(owner, set.id, p);
  if (inParent(set, p)) markActivity(owner, set.id, p.number, "gone", [TAKEN]);
}

/** "Mark all as seen" on the Proposals list, for rows drawn as updated: how many of them are marked seen now, 0 where this browser keeps
 *  nothing. One that another tab marked first counts: what was asked for is so. */
export function markListed(owner: string | undefined, set: SetSnapshot, list: readonly SnapProposal[]): number {
  for (const p of list) markSeen(owner, set, p);
  return list.filter((p) => !updatedSince(readActivity(owner, set.id, p.number), p)).length;
}

/**
 * Records where the reader starts from, so that a later change counts (SPEC §9). On the first visit: every proposal as it stands, the last
 * close, the adopted texts, the role. Afterwards only what has no mark yet, which is therefore never news: one's own proposal filed since,
 * a mark an older value lacks. `ideas`: once the open document's comments have been read. Writes nothing when all of it is there.
 */
export function recordStart(
  owner: string | undefined,
  set: SetSnapshot,
  who: Reader,
  ideas?: { docId: string; list: readonly IdeaSummary[] },
) {
  if (!owner || who.role === undefined) return;
  const marks = readSetMarks(owner, set.id);
  if (marks.newest === undefined) for (const p of set.proposals) markSeen(owner, set, p);
  else
    for (const p of set.proposals)
      if (p.number > marks.newest && p.author === who.name && !readActivity(owner, set.id, p.number).visit) {
        // As it was filed: what others wrote or recorded before this browser first saw it is news.
        const status = set.config.statuses.find((s) => s.default)?.id ?? p.status;
        markVisit(owner, set.id, { number: p.number, revision: p.revision, status, comments: [] });
      }
  markSet(owner, set.id, {
    newest: marks.newest ?? Math.max(0, ...set.proposals.map((p) => p.number)),
    role: marks.role ?? who.role,
    closed: marks.closed ?? latestClose(set)?.event ?? 0,
    texts: { ...Object.fromEntries(set.documents.map((d) => [d.id, d.base.sha])), ...marks.texts },
  });
  if (ideas && !ideasReadHere(readIdeaMentions(owner, set.id), ideas.docId)) markIdeasRead(owner, set.id, ideas.docId, newestOf(ideas));
}

/** The time of the newest comment on the document; "0", before any, for none. */
const newestOf = ({ docId, list }: { docId: string; list: readonly IdeaSummary[] }): string =>
  list.reduce((last, i) => (i.anchor.docId === docId && i.at > last ? i.at : last), "0");

/** `line` is the link's words; `what`, where there is any, says what happened to it and follows it ("2 new comments"). */
export type News = { key: string; line: string; what?: string } & (
  | { kind: "proposal"; p: SnapProposal }
  | { kind: "comment"; ideaId: string; docId: string; at: string }
  | { kind: "text"; docId: string; sha: string }
  | { kind: "closed"; cycle: string; event: number }
);

/** Amendments of the reader's whose words another person's proposal has taken in, until told once. On the parent's document. */
const takenNews = (set: SetSnapshot, docId: string, who: Reader, seenOf: (number: number) => Seen): News[] =>
  set.proposals.flatMap((p): News[] => {
    const parent = p.author === who.name && inParent(set, p) ? ownParent(set, p) : undefined;
    if (!parent || parent.author === who.name || seenOf(p.number).gone?.includes(TAKEN)) return [];
    return changesIn(parent)[docId]?.length
      ? [{ key: `taken:${p.id}`, kind: "proposal", p, line: `#${p.id}: #${parent.id} now has your wording.` }]
      : [];
  });

/** Everything under "Since your last visit" on the document shown, in the order it is listed. Empty before the first visit is recorded. */
export function newsFor(
  set: SetSnapshot,
  docId: string,
  who: Reader,
  read: {
    seenOf: (number: number) => Seen;
    marks: SetMarks;
    /** `readIdeaMentions`. */
    seenIdeas: Record<string, string>;
    /** The document's adopted-text comments, placed on today's text where they can be. */
    ideas: readonly IdeaSummary[];
    /** Numbers of the proposals the reader suggested wording on. */
    suggestedOn: ReadonlySet<number>;
    /** What is said under "Waiting for you", and so not again. */
    waiting?: readonly WaitingRow[];
  },
): News[] {
  const { seenOf, marks, seenIdeas, ideas, suggestedOn, waiting = [] } = read;
  const newest = marks.newest;
  if (newest === undefined) return [];
  const doc = set.documents.find((d) => d.id === docId);
  const out: News[] = [];

  const told = marks.texts?.[docId];
  if (doc?.changed && told !== undefined && told !== doc.base.sha) {
    const note = adoptedNote(doc.base.text)?.replace(/\.$/, "");
    out.push({ key: `text:${docId}`, kind: "text", docId, sha: doc.base.sha, line: `The adopted text changed${note ? `: ${note}` : ""}.` });
  }
  const close = latestClose(set);
  if (close && marks.closed !== undefined && close.event > marks.closed)
    out.push({ key: `closed:${close.event}`, kind: "closed", ...close, line: yearClosedLine(set, close.cycle) });

  const seen = new Set<string>();
  const add = (p: SnapProposal, line: string, what?: string) => {
    if (seen.has(p.id) || waiting.some((w) => coversNews(w, p))) return;
    seen.add(p.id);
    out.push({ key: `p:${p.id}`, kind: "proposal", p, line, ...(what && { what }) });
  };
  for (const p of assignedNews(set, docId, who, seenOf, newest)) add(p, assignmentLine(p, assignmentOf(p, who, seenOf(p.number))!.by));
  out.push(...takenNews(set, docId, who, seenOf));
  for (const p of updatedProposals(set, docId, seenOf, newest)) {
    const before = seenOf(p.number);
    const what = before.visit ? changesSince(set, before, p).join(", ") : "new";
    // The same change on a newer text: an import does it to many at once and says so once itself, so only its author is told of each.
    if (p.author === who.name ? !before.visit : what === RESTATED) continue;
    add(p, `#${p.id} ${p.title}`, what);
  }
  for (const p of withdrawnNews(set, docId, who, seenOf, newest, suggestedOn)) add(p, withdrawalLine(p));

  const listed = new Set(waiting.flatMap((w) => ("ideaId" in w ? [w.ideaId] : [])));
  for (const i of ideas)
    if (i.anchor.docId === docId && isRemark(i, who.name) && !listed.has(i.ideaId) && isNewIdea(seenIdeas, i))
      out.push({
        key: `idea:${i.ideaId}`,
        kind: "comment",
        ideaId: i.ideaId,
        docId,
        at: i.at,
        line: `New comment on ${ideaPlaceWords(set, i)}`,
      });
  return out;
}

/** Whether a row of "Waiting for you" already says that `p` was withdrawn. */
export const coversNews = (w: WaitingRow, p: SnapProposal): boolean =>
  (w.kind === "suggestion-gone" && w.proposal === p.id) || (w.kind === "amendment-gone" && (w.proposal === p.id || w.parent === p.id));

/** Marks one line as told: its link was followed, or "Mark all as seen" was pressed. */
export function markNews(owner: string | undefined, set: SetSnapshot, n: News) {
  if (n.kind === "proposal") markSeen(owner, set, n.p);
  else if (n.kind === "comment") markIdeasRead(owner, set.id, n.docId, n.at, n.ideaId);
  else if (n.kind === "closed") markSet(owner, set.id, { closed: n.event });
  else markSet(owner, set.id, { texts: { ...readSetMarks(owner, set.id).texts, [n.docId]: n.sha } });
}

/** "Mark all as seen" on the lines listed. The comments are marked by the time of the newest, not one by one. */
export function markAllNews(owner: string | undefined, set: SetSnapshot, news: readonly News[]) {
  for (const n of news) if (n.kind !== "comment") markNews(owner, set, n);
  const comments = news.flatMap((n) => (n.kind === "comment" ? [n] : []));
  for (const { docId } of comments)
    markIdeasRead(
      owner,
      set.id,
      docId,
      comments.reduce((last, c) => (c.docId === docId && c.at > last ? c.at : last), "0"),
    );
}

const NOW: Record<string, string> = {
  chair: "You are the chair now: you can record what the committee decides.",
  member: "You are a member now: you can propose changes and comment.",
  alternate: "You are an alternate now: you can comment and suggest wording.",
  nonvoting: "You are a non-voting member now: you can comment and suggest wording.",
};

/**
 * The line above the text when the role read is not the one this browser last told the reader; null on a first visit, for the same role, and
 * without a role, which the page says in its own words. The mark stays then, so a role taken away and given back is no news.
 */
export const roleNotice = (marks: SetMarks, role: string | undefined): string | null =>
  role !== undefined && marks.role !== undefined && marks.role !== role ? (NOW[role] ?? null) : null;

/** "Done" on that line. */
export const markRole = (owner: string | undefined, set: string, role: string) => markSet(owner, set, { role });

/** What Contents says beside an article: that proposals changed, not the text. */
export const updatedWords = (n: number): string => `${n} ${n === 1 ? "proposal" : "proposals"} updated`;
