import type { Lock } from "./deriveState";

export const IDEA_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export type PassageRange = { docId: string; sha: string; start: number; end: number };
export type SuggestionRange = PassageRange & ({ startColumn: number; endColumn: number } | { startColumn?: never; endColumn?: never });
export type IdeaSelector = { ideaId: string } | { number: number };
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
  resolvedAt: string | null;
  earlierExcerpt?: string;
  /** Replies by people with a role, from the list read only (absent when none). */
  replyCount?: number;
  filed: { id: string; number: number } | null;
  /** The unfiled wording for this document, from the list read only. */
  changes?: { docId: string; baseSha: string; text: string }[];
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
export type WordingSuggestion = {
  suggestionId: string;
  sourceRev: number;
  range: SuggestionRange;
  excerpt: string;
  replacement: string;
  author: string;
  at: string;
  /** `recorded`: the chair used it in agreed wording (SPEC §9); the author's own accept is `accepted`. */
  disposition: "open" | "accepted" | "dismissed" | "recorded";
  reviewedBy: string | null;
  reviewedAt: string | null;
  appliedRev: number | null;
  offeredId: string | null;
};
export type PassageRecord = {
  dataVersion: number;
  idea: IdeaDetail | null;
  revision: number;
  currentRevision: number;
  pendingDraft?: PassageDraft;
  lock: Lock;
  /** May write an idea's wording and accept suggestions: the author, or the set's chair where there is none (SPEC §9). */
  canEdit: boolean;
  canDismiss: boolean;
  /** May file this idea as a proposal: its author, or the set's chair (SPEC §9). */
  canFile: boolean;
  canResolve: boolean;
  canSuggest: boolean;
  replies: IdeaReply[];
  suggestions: WordingSuggestion[];
};
export type PassageList = { dataVersion: number; ideas: IdeaSummary[] };
