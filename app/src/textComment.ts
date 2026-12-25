// The one comment being written on the adopted text (SPEC §9). Its id is made when the box opens and kept until a send is answered, so
// pressing Post again after a lost answer, or after a reload, cannot save it twice.
import type { WriteRequest } from "../core/client";
import type { SetSnapshot } from "../core/snapshot";
import { readCommentDrafts, storeCommentDraft, textComment, type TextComment } from "../core/state";

const keyOf = (owner: string, set: string) => JSON.stringify([owner, set, "text"]);

function put(c: TextComment): void {
  textComment.set(c);
  storeCommentDraft(keyOf(c.owner, c.set), JSON.stringify(c));
}

export function openComment(
  set: SetSnapshot,
  at: { doc: string; start: number; end: number; quote?: string | undefined },
  owner: string,
): TextComment | null {
  const baseSha = set.documents.find((d) => d.id === at.doc)?.base.sha;
  if (!baseSha) return null;
  const { quote, ...place } = at;
  const c: TextComment = { owner, set: set.id, ...place, baseSha, ...(quote && { quote }), ideaId: crypto.randomUUID(), body: "" };
  put(c);
  return c;
}

/** After a reload: this tab's comment for this person and set, if there is one. */
export function restoreComment(owner: string | undefined, set: string): TextComment | null {
  if (!owner) return null;
  try {
    const c = JSON.parse(readCommentDrafts()[keyOf(owner, set)] ?? "null") as TextComment | null;
    return c && c.owner === owner && c.set === set && typeof c.body === "string" && typeof c.ideaId === "string" ? c : null;
  } catch {
    return null;
  }
}

/** Changes the open comment, only while it is still the one named. */
export function patchComment(
  ideaId: string,
  patch: Pick<TextComment, "body"> | Pick<TextComment, "sent" | "again"> | Pick<TextComment, "ideaId" | "sent" | "again">,
): void {
  const c = textComment.get();
  if (c?.ideaId === ideaId) put({ ...c, ...patch });
}

export function forgetComment(c: TextComment): void {
  if (textComment.get()?.ideaId === c.ideaId) textComment.set(null);
  if (restoreComment(c.owner, c.set)?.ideaId === c.ideaId) storeCommentDraft(keyOf(c.owner, c.set), undefined);
}

/** The first `max` characters, never half of a pair. */
export const cutText = (text: string, max: number): string => text.slice(0, max).replace(/[\ud800-\udbff]$/, "");

/** The comment's first line names it in lists. The Worker refuses these breaks in a title, and `\s` does not cover them all. */
export const titleOf = (body: string): string => {
  const lines = body.split("\n").map((line) => line.replace(/[\s\u001c-\u001e\u0085]+/g, " ").trim());
  return cutText(lines.find(Boolean) ?? "", 120).trim();
};

export function posting(c: TextComment): WriteRequest {
  const { set, ideaId, doc: docId, baseSha: sha, start, end, quote } = c;
  const question = c.body.trim();
  return (post) =>
    post("/api/passage-ideas", {
      set,
      ideaId,
      title: titleOf(question),
      question,
      ...(quote && { quote }),
      anchor: { docId, sha, start, end },
    });
}
