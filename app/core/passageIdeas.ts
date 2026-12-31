import type { Lock } from "./deriveState";

/** How a proposal filed for someone else credits them in its `origin`; redaction drops an origin that begins with it. */
export const SUGGESTED_BY = "Suggested by ";

export const IDEA_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export type PassageRange = { docId: string; sha: string; start: number; end: number };
export type SuggestionRange = PassageRange & ({ startColumn: number; endColumn: number } | { startColumn?: never; endColumn?: never });
export type IdeaSelector = { ideaId: string } | { number: number };

/**
 * What a passage thread quotes (SPEC §9): the words selected, else the anchored passage's first line cut to about 200 characters at a
 * word. A paragraph is one source line; sentence ends are not sought, since "Sec. 3." and "Art. IV" would read as ones.
 */
export function threadQuote(idea: { quote?: string; excerpt: string }): string {
  if (idea.quote) return idea.quote;
  const text = idea.excerpt.trim();
  const line = text.split("\n", 1)[0]!;
  if (line.length <= 200) return line.length < text.length ? `${line} …` : line;
  const space = line.lastIndexOf(" ", 200);
  return `${line.slice(0, space > 100 ? space : 200)} …`;
}
/** An idea's title on its folded card (SPEC §9). One made from a longer comment stops at 120 characters: cut back to a word, and marked. */
export function foldedTitle(title: string): string {
  if (title.length < 118 || /[…”"]$/.test(title)) return title;
  const space = title.lastIndexOf(" ");
  return `${(space > 60 ? title.slice(0, space) : title).replace(/[\s,;:.]+$/, "")}…`;
}
/** Text as a reader sees it, for comparing a selection with its Markdown source: link targets, inline markup and spacing dropped. */
const readable = (text: string): string =>
  text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^#+\s*/gm, "")
    .replace(/[*_`~\\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
/** True when the words a person selected (`quote`) are in the anchored passage `excerpt` (SPEC §9), whatever the spacing and inline markup. */
export const quoteWithin = (quote: string, excerpt: string): boolean => {
  const words = readable(quote);
  return words !== "" && readable(excerpt).includes(words);
};
/** Where the passage a comment was made on reads now: its old line, or the one other place (an import moves lines); else nowhere. */
export function passageLines(current: string, start: number, excerpt: string): [number, number] | null {
  const words = excerpt.replace(/^\n+|\s+$/g, "").split("\n");
  const lines = current.split("\n");
  const at = lines.flatMap((_, i) => (words.every((line, j) => lines[i + j] === line) ? [i] : []));
  const line = at.includes(start) ? start : at.length === 1 ? at[0]! : null;
  return words[0] === "" || line === null ? null : [line, line + words.length];
}
/** Whether the passage a comment was made on still reads the same. */
export const passageStands = (current: string, start: number, excerpt: string): boolean => passageLines(current, start, excerpt) !== null;
/** A comment made on an earlier text whose passage still reads the same is one on the current text, at the lines it has now (SPEC §9). */
export function placedOnText<T extends Pick<IdeaSummary, "anchor" | "earlierExcerpt">>(
  idea: T,
  docId: string,
  sha: string,
  current: string,
): T {
  const { anchor, earlierExcerpt, ...rest } = idea;
  if (anchor.sha === sha || anchor.docId !== docId || earlierExcerpt === undefined) return idea;
  const at = passageLines(current, anchor.start, earlierExcerpt);
  return at ? ({ ...rest, anchor: { docId, sha, start: at[0], end: at[1] } } as unknown as T) : idea;
}
type PassageDraft = {
  title: string;
  sections: { heading: string; text: string }[];
  blanks: Record<string, { label: string; candidates: string[] }>;
  alternatives: string[];
  condition?: string;
  changes: { docId: string; baseSha: string; text: string }[];
};
export type IdeaSummary = {
  ideaId: string;
  anchor: PassageRange;
  title: string;
  author: string;
  /** When it was written. */
  at: string;
  resolvedAt: string | null;
  /** The newest committee-only comment naming the reader that someone else wrote, from the list read only (absent when none). */
  mentionedAt?: string;
  mentionedBy?: string;
  /** The words the person selected, when they selected some. */
  quote?: string;
  earlierExcerpt?: string;
  /** Replies by people with a role, from the list read only (absent when none). */
  replyCount?: number;
  filed: { id: string; number: number } | null;
  /** The reader wrote it and someone else filed it (list read only): by fingerprint, so it holds where names are hidden or changed. */
  filedForYou?: true;
  /** The reader wrote it and it is unfiled (list read only): by fingerprint. */
  mine?: true;
  /** The unfiled wording for this document, from the list read only; a resolved idea has `worded` instead. */
  changes?: { docId: string; baseSha: string; text: string }[];
  /** A resolved idea that holds wording, which only its full record carries. */
  worded?: true;
  /** An idea with no wording: its newest open wording suggestion, from the list read only, so the card can show the change. */
  suggestion?: { range: SuggestionRange; replacement: string };
};
type IdeaRevision = { revision: number; editor: string; reason: string; at: string; draft: PassageDraft };
export type IdeaDetail = IdeaSummary & {
  question: string;
  excerpt: string;
  resolvedBy: string | null;
  revision: number;
  draft: PassageDraft;
  revisions: IdeaRevision[];
};
export type IdeaReply = { replyId: string; author: string; body: string; at: string };
/** What a suggestion put where: enough to tell whether it stands there now (`suggestionStands`). */
export type SuggestionWords = Pick<WordingSuggestion, "range" | "excerpt" | "replacement">;
export type WordingSuggestion = {
  suggestionId: string;
  sourceRev: number;
  range: SuggestionRange;
  excerpt: string;
  replacement: string;
  author: string;
  at: string;
  /** `recorded`: the chair used it in agreed wording (SPEC §9); the author's own accept is `accepted`. */
  disposition: "open" | "accepted" | "dismissed" | "recorded" | "withdrawn";
  /** The reader wrote it (fingerprint match in the Worker); absent otherwise. */
  mine?: true;
  reviewedBy: string | null;
  reviewedAt: string | null;
  appliedRev: number | null;
  /** Accepted, and the words it put in were taken out after: the first revision that did it. */
  rewordedRev?: number;
  offeredId: string | null;
  /** Written on a document its target does not change, whose text has changed since; absent otherwise. */
  moved?: true;
};
export type PassageRecord = {
  dataVersion: number;
  idea: IdeaDetail | null;
  revision: number;
  /** The oldest revision with `revision`'s wording: a suggestion from any revision in between is on the current wording (SPEC §5). */
  wordingFrom: number;
  pendingDraft?: PassageDraft;
  lock: Lock;
  /** Who filed it, to this reader; null when the chair answers for it: no signed-in person filed it, or whoever did, the reader
   *  included, is no longer a member or the chair here. */
  proposer: "self" | "other" | null;
  /** May write an idea's wording and accept suggestions: the author, or the set's chair where none can answer (SPEC §9). */
  canEdit: boolean;
  /** Set while an amendment below is under consideration: no suggestion can be accepted until it is decided (SPEC §9). */
  amendmentPending?: true;
  /** The text this wording, or wording it amends, was written on has changed: none can be suggested or accepted until it is updated (SPEC §5). */
  behind?: true;
  canDismiss: boolean;
  /** May file this idea as a proposal: its author, or the set's chair (SPEC §9). */
  canFile: boolean;
  /** Filing would put the proposal under the reader's own name: its writer cannot propose. */
  filedUnderFiler?: true;
  canResolve: boolean;
  /** The reader wrote this idea: by account, since two people may share a name. */
  mine?: true;
  canSuggest: boolean;
  /** The adopted texts this idea's revisions were written on that are no longer the current ones, by hash; absent when none. */
  earlierTexts?: Record<string, string>;
  replies: IdeaReply[];
  suggestions: WordingSuggestion[];
};
/** Whether a suggestion was written on the wording that stands: only `relate`, `title` and `condition` revisions may have come since (SPEC §5). */
export const onWording = (
  record: Pick<PassageRecord, "wordingFrom" | "revision">,
  s: Pick<WordingSuggestion, "sourceRev" | "moved">,
): boolean => !s.moved && s.sourceRev >= record.wordingFrom && s.sourceRev <= record.revision;
/** Why whoever may accept suggestions can accept none now (SPEC §9); "" when they can. */
export const acceptWaits = (record: Pick<PassageRecord, "amendmentPending" | "behind">): string =>
  record.behind
    ? "This can’t be accepted: the text it was written on has changed."
    : record.amendmentPending
      ? "This can be accepted once the amendment under consideration is decided."
      : "";
/** Whether the reader may accept a suggestion now, placed on the wording as it reads (SPEC §9). */
export const placeable = (record: Pick<PassageRecord, "canEdit" | "amendmentPending" | "behind">): boolean =>
  record.canEdit && !acceptWaits(record);
/** Whether the reader is offered to accept `s` as it was written; one on earlier wording is placed on this one first (SPEC §9). */
export const acceptable = (
  record: Pick<PassageRecord, "canEdit" | "amendmentPending" | "behind" | "wordingFrom" | "revision">,
  s: Pick<WordingSuggestion, "sourceRev" | "moved">,
): boolean => placeable(record) && onWording(record, s);
/** Some of an unfiled idea's wording was written on an adopted text that has changed since; `shaOf` gives a document's current hash. */
export const outdatedIdea = (idea: Pick<IdeaDetail, "draft">, shaOf: (docId: string) => string | undefined): boolean =>
  idea.draft.changes.some((c) => shaOf(c.docId) !== c.baseSha);
/** A document as the idea's wording leaves it; `adopted` is its adopted text. */
export const ideaText = (record: Pick<PassageRecord, "idea" | "pendingDraft">, docId: string, adopted: string): string =>
  (record.pendingDraft ?? record.idea?.draft)?.changes.find((change) => change.docId === docId)?.text ?? adopted;
/** Whether the reader is offered to file the idea as a proposal (SPEC §9). */
export const fileable = (
  record: Pick<PassageRecord, "canFile">,
  idea: Pick<IdeaDetail, "draft" | "resolvedAt" | "filed">,
  shaOf: (docId: string) => string | undefined,
): boolean => record.canFile && !idea.filed && !idea.resolvedAt && idea.draft.changes.length > 0 && !outdatedIdea(idea, shaOf);
/** The light read (`brief=1`): where the open comments on a document are, and nothing they say. A whole `PassageList` is one too. */
export type PassageAnchors = {
  dataVersion: number;
  ideas: Pick<IdeaSummary, "anchor" | "earlierExcerpt" | "resolvedAt" | "filed" | "changes" | "worded">[];
};
/** A decision with report text waiting for the chair to accept (SPEC §5), by proposal id and `status_events.id`; the chair alone is told. */
export type ReportTextWaiting = { proposal: string; decision: number };
/** The reader's own report text the chair declined: the reader alone is told. `id`: the submission. */
export type ReportTextDeclined = ReportTextWaiting & { id: number };
/** `earlierTexts`: the texts open wording in the list was written on that are no longer the adopted one, by hash; absent when none. */
export type PassageList = { dataVersion: number; ideas: IdeaSummary[]; earlierTexts?: Record<string, string> };

/** Whether an idea's stored draft is the one sent as `sent` (its JSON), for a save whose answer was lost. */
export const savedAsSent = (saved: object, sent: string, openedTitle: string): boolean => {
  // A title sent as it was opened is one the Worker may have remade from the new wording (SPEC §9).
  const { title } = JSON.parse(sent) as { title: string };
  return JSON.stringify(title === openedTitle ? { ...saved, title } : saved) === sent;
};
