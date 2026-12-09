import type { SuggestionRange } from "../passageIdeas";

export const SUGGESTION_DRAFTS = "librecanon:suggestion-drafts";

export type SuggestionDraft = {
  id: string;
  revision: number;
  excerpt: string;
  range: SuggestionRange;
  replacement: string;
  removal: boolean;
  needsReview: boolean;
};

export function readSuggestionDrafts(): Record<string, SuggestionDraft> {
  try {
    const data: unknown = JSON.parse(sessionStorage.getItem(SUGGESTION_DRAFTS) ?? "{}");
    if (!data || typeof data !== "object" || Array.isArray(data)) return {};
    return data as Record<string, SuggestionDraft>;
  } catch {
    return {};
  }
}

export function storeSuggestionDraft(key: string, draft?: SuggestionDraft) {
  try {
    const drafts = readSuggestionDrafts();
    if (draft) drafts[key] = draft;
    else delete drafts[key];
    sessionStorage.setItem(SUGGESTION_DRAFTS, JSON.stringify(drafts));
  } catch {
    /* A full or blocked store leaves the open draft usable. */
  }
}

export function clearSuggestionDrafts(owner: string, set: string) {
  try {
    const drafts = readSuggestionDrafts();
    const prefix = JSON.stringify([owner, set]).slice(0, -1) + ",";
    for (const key of Object.keys(drafts)) if (key.startsWith(prefix)) delete drafts[key];
    sessionStorage.setItem(SUGGESTION_DRAFTS, JSON.stringify(drafts));
  } catch {
    /* Storage may be disabled. */
  }
}
