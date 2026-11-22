import { refusalText, saveWrite, send } from "./client";
import type { IdeaSelector, PassageList, PassageRecord } from "./passageIdeas";
import { mayComment, session } from "./session";

type Selector = IdeaSelector | { docId: string };
export async function loadPassages(set: string, selector: { docId: string }): Promise<PassageList | null>;
export async function loadPassages(set: string, selector: IdeaSelector): Promise<PassageRecord | null>;
export async function loadPassages(set: string, selector: Selector): Promise<PassageList | PassageRecord | null> {
  const who = session.get();
  if (!mayComment(who, set)) return null;
  const params = new URLSearchParams({ set });
  if ("docId" in selector) params.set("doc", selector.docId);
  else if ("ideaId" in selector) params.set("idea", selector.ideaId);
  else params.set("number", String(selector.number));
  const response = await fetch(`/api/passage-ideas?${params}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (session.get() !== who || response.redirected || [401, 403, 404].includes(response.status)) return null;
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
