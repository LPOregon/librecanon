import { refusalText, saveWrite } from "./client";
import { noteVersion } from "./passageUpdates";
import { forgetPrivateActivity } from "./proposalActivity";
import type {
  IdeaSelector,
  PassageList,
  PassageRecord,
  ReportTextDeclined,
  ReportTextWaiting,
  SuggestionRange,
  SuggestionWords,
  WordingSuggestion,
} from "./passageIdeas";
import { standing, loadSession, mayComment, session, settleSession } from "./session";

type Selector = IdeaSelector | { docId: string };
export async function loadPassages(set: string, selector: { docId: string }, current: () => boolean): Promise<PassageList | null>;
export async function loadPassages(set: string, selector: IdeaSelector, current: () => boolean): Promise<PassageRecord | null>;
export async function loadPassages(set: string, selector: Selector, current: () => boolean): Promise<PassageList | PassageRecord | null> {
  const who = session.get();
  if (!who || !mayComment(who, set)) return null;
  const readCurrent = () => session.get() === who && current();
  const params = new URLSearchParams({ set });
  if ("docId" in selector) params.set("doc", selector.docId);
  else if ("ideaId" in selector) params.set("idea", selector.ideaId);
  else params.set("number", String(selector.number));
  const response = await fetch(`/api/passage-ideas?${params}`, {
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  });
  // A session check in flight may be about to say this is someone else: neither show nor forget anything under the old name before it answers.
  await settleSession();
  if (!readCurrent()) return null;
  if (response.type === "opaqueredirect" || response.status === 401 || response.status === 403) {
    // Someone else's refusal forgets nothing: bring the tab up to date instead.
    const now = await standing(who);
    if (now === "other") {
      void loadSession();
      return null;
    }
    void forgetPrivateActivity(who, set, readCurrent, undefined, response.status === 403 || now === "same");
    return null;
  }
  if (response.status === 404) {
    if (!("docId" in selector)) void forgetPrivateActivity(who, set, readCurrent, "ideaId" in selector ? selector.ideaId : selector.number);
    return null;
  }
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json"))
    throw new Error("Couldn’t read the committee discussion.");
  const data = (await response.json()) as PassageList | PassageRecord;
  noteVersion(data.dataVersion);
  await settleSession();
  return readCurrent() ? data : null;
}

/** Whether the comment with this id is on the record with these words or with "other" ones (a copied tab shares the id); null when that could
 * not be told (refused, or the account changed on the way). */
export async function onRecord(set: string, ideaId: string, body: string): Promise<boolean | "other" | null> {
  const owner = session.get()?.activityOwner;
  if (!owner) return null;
  const response = await fetch(`/api/passage-ideas?${new URLSearchParams({ set, idea: ideaId })}`, {
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  });
  await settleSession();
  if (session.get()?.activityOwner !== owner) return null;
  if (response.status === 404) return false;
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return null;
  const { idea } = (await response.json()) as { idea?: { question?: unknown } | null };
  if (typeof idea?.question !== "string") return null;
  return idea.question === body.trim() || "other";
}

export async function savePassage(
  path: string,
  body: Record<string, unknown>,
  read: () => Promise<unknown>,
  confirmed?: () => void,
): Promise<string> {
  const out = await saveWrite((post) => post(path, body), confirmed, read);
  switch (out.kind) {
    case "saved":
      return "";
    case "saved-refresh-failed":
      return "Saved, but the page could not refresh. Reload to see it.";
    case "uncertain":
      return "The result could not be confirmed. Check the record before trying again.";
    case "refused":
      return refusalText(out.refusal);
    case "preflight-failed":
      return out.message;
  }
}

export class SuggestionActivityDenied extends Error {
  /** A real refusal (403, or a session found and still refused), not a sign-in that has only run out. */
  constructor(public refused = false) {
    super();
  }
}

/** `author` only where the reader reviews the proposal. */
export type SuggestionActivity = {
  id: string;
  open: boolean;
  mine?: true;
  disposition: WordingSuggestion["disposition"];
  /** Put to the committee as an amendment, declined first or not. */
  offered?: true;
  /** One's own, declined. */
  words?: SuggestionWords;
  /** One's own, still waiting: where it is. */
  range?: SuggestionRange;
  author?: string;
};
type ActivityAnswer = {
  items: (Omit<SuggestionActivity, "id"> & { number: number; suggestionId: string })[];
  ownComments: number[];
  authorless?: number[];
  reportText?: ReportTextWaiting[];
  reportTextDeclined?: ReportTextDeclined[];
};
/** What the reader alone is told of the proposals asked about. */
export type PrivateActivity = {
  byNumber: Map<number, SuggestionActivity[]>;
  /** Ids of the comments they wrote. */
  ownComments: ReadonlySet<number>;
  /** For the set's chair: the open proposals with no author on the committee. */
  authorless?: ReadonlySet<number>;
  /** For the set's chair: the decisions with report text to accept. */
  reportText?: ReportTextWaiting[];
  /** The reader's own report text that the chair declined. */
  reportTextDeclined?: ReportTextDeclined[];
};

/** The suggested wording alone; `loadPrivateActivity` is the same read whole. */
export const loadSuggestionActivity = async (set: string, numbers: number[], signal: AbortSignal) =>
  (await loadPrivateActivity(set, numbers, signal))?.byNumber;

export async function loadPrivateActivity(set: string, numbers: number[], signal: AbortSignal): Promise<PrivateActivity | undefined> {
  const who = session.get();
  if (!mayComment(who, set)) return undefined;
  const requests = [];
  for (let from = 0; from < numbers.length; from += 50) {
    const params = new URLSearchParams({ set, numbers: numbers.slice(from, from + 50).join(",") });
    requests.push(
      fetch(`/api/passage-ideas/activity?${params}`, { cache: "no-store", redirect: "manual", signal })
        .then(async (response) => {
          if (response.type === "opaqueredirect" || response.status === 401 || response.status === 403)
            throw new SuggestionActivityDenied(response.status === 403);
          if (!response.ok || !response.headers.get("content-type")?.includes("application/json"))
            throw new Error("Couldn’t read suggested wording activity.");
          return { answer: (await response.json()) as ActivityAnswer };
        })
        .catch((error: unknown) => {
          // Surface a refusal immediately. Other failures wait for any outstanding refusal.
          if (error instanceof SuggestionActivityDenied) throw error;
          return { error };
        }),
    );
  }
  let answers: ActivityAnswer[];
  try {
    answers = (await Promise.all(requests)).map((batch) => {
      if ("error" in batch) throw batch.error;
      return batch.answer;
    });
  } catch (error) {
    // The caller forgets private activity on a refusal: only for the person who is still signed in.
    await settleSession();
    if (session.get() !== who) return undefined;
    if (error instanceof SuggestionActivityDenied) {
      const now = await standing(who!);
      if (now === "other") {
        void loadSession();
        return undefined;
      }
      error.refused ||= now === "same";
    }
    throw error;
  }
  await settleSession();
  if (session.get() !== who || signal.aborted) return undefined;
  // `open`: still awaiting pickup (not accepted, dismissed, withdrawn or offered as an amendment).
  const byNumber = new Map<number, SuggestionActivity[]>();
  for (const number of numbers) byNumber.set(number, []);
  for (const { number, suggestionId, open, ...rest } of answers.flatMap((a) => a.items))
    byNumber.get(number)?.push({ id: suggestionId, open: open === true, ...rest });
  return {
    byNumber,
    ownComments: new Set(answers.flatMap((a) => a.ownComments)),
    ...(answers.some((a) => a.authorless) && { authorless: new Set(answers.flatMap((a) => a.authorless ?? [])) }),
    ...(answers.some((a) => a.reportText) && { reportText: answers.flatMap((a) => a.reportText ?? []) }),
    ...(answers.some((a) => a.reportTextDeclined) && { reportTextDeclined: answers.flatMap((a) => a.reportTextDeclined ?? []) }),
  };
}
