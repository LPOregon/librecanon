import { refusalText, saveWrite, send } from "./client";
import { forgetPrivateActivity } from "./proposalActivity";
import type { IdeaSelector, PassageList, PassageRecord } from "./passageIdeas";
import { mayComment, session } from "./session";

type Selector = IdeaSelector | { docId: string };
export async function loadPassages(set: string, selector: { docId: string }): Promise<PassageList | null>;
export async function loadPassages(set: string, selector: IdeaSelector): Promise<PassageRecord | null>;
export async function loadPassages(set: string, selector: Selector): Promise<PassageList | PassageRecord | null> {
  const who = session.get();
  if (!who || !mayComment(who, set)) return null;
  const params = new URLSearchParams({ set });
  if ("docId" in selector) params.set("doc", selector.docId);
  else if ("ideaId" in selector) params.set("idea", selector.ideaId);
  else params.set("number", String(selector.number));
  const response = await fetch(`/api/passage-ideas?${params}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (session.get() !== who) return null;
  if (response.redirected || response.status === 401 || response.status === 403) {
    void forgetPrivateActivity(who, set);
    return null;
  }
  if (response.status === 404) {
    if (!("docId" in selector)) void forgetPrivateActivity(who, set, "ideaId" in selector ? selector.ideaId : selector.number);
    return null;
  }
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("Couldn’t read the committee discussion.");
  const data = await response.json() as PassageList | PassageRecord;
  return session.get() === who ? data : null;
}

export async function savePassage(path: string, body: Record<string, unknown>, read: () => Promise<unknown>, confirmed?: () => void): Promise<string> {
  const out = await saveWrite(() => send(path, body), confirmed, read);
  switch (out.kind) {
    case "saved": return "";
    case "saved-refresh-failed": return "Saved. Retry the record read.";
    case "uncertain": return "The result could not be confirmed. Check the record before trying again.";
    case "refused": return refusalText(out.refusal);
    case "preflight-failed": return out.message;
  }
}

export class SuggestionActivityDenied extends Error {}

export async function loadSuggestionActivity(set: string, numbers: number[], signal: AbortSignal) {
  const who = session.get();
  if (!mayComment(who, set)) return undefined;
  const requests = [];
  for (let from = 0; from < numbers.length; from += 50) {
    const params = new URLSearchParams({ set, numbers: numbers.slice(from, from + 50).join(",") });
    requests.push(fetch(`/api/passage-ideas/activity?${params}`, { cache: "no-store", signal }).then(async (response) => {
      if (response.redirected || response.status === 401 || response.status === 403) throw new SuggestionActivityDenied();
      if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("Couldn’t read wording suggestion activity.");
      return await response.json() as { number: number; suggestionId: string }[];
    }));
  }
  const results = (await Promise.all(requests)).flat();
  if (session.get() !== who || signal.aborted) return undefined;
  const byNumber = new Map<number, string[]>();
  for (const number of numbers) byNumber.set(number, []);
  for (const result of results) byNumber.get(result.number)?.push(result.suggestionId);
  return byNumber;
}
