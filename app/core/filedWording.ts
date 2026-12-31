// The reads of a proposal's filed revisions (SPEC §5, §10): the list of them, and the wording of two. Both are open as the snapshot is.
import type { Revision } from "./revisions";
import { publicRead } from "./sample";
import type { SetSnapshot } from "./snapshot";
import type { FiledRevision } from "./wordingChange";

const ask = (params: Record<string, string>) =>
  fetch(publicRead(`/api/proposal-wording?${new URLSearchParams(params)}`), {
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  });

export async function loadRevisions(set: string, number: number): Promise<Revision[]> {
  const response = await ask({ revisions: "1", set, number: String(number) });
  if (!response.ok) throw new Error();
  return (await response.json()) as Revision[];
}

/** The two revisions, or "denied" where the sign-in no longer reads them. */
export async function loadFiled(set: string, number: number, from: number, to: number): Promise<[FiledRevision, FiledRevision] | "denied"> {
  const response = await ask({ set, number: String(number), from: String(from), to: String(to) });
  if (response.type === "opaqueredirect" || response.status === 401 || response.status === 403) return "denied";
  if (!response.ok) throw new Error();
  const [before, after] = (await response.json()) as FiledRevision[];
  if (!before || !after) throw new Error();
  return [before, after];
}

/** A text by document and hash, where the snapshot carries it: today's, or one a decision was taken on. */
export const heldText =
  (set: SetSnapshot) =>
  (docId: string, sha: string): string | undefined => {
    const now = set.documents.find((d) => d.id === docId)?.base;
    return now?.sha === sha ? now.text : set.baseTexts?.[sha];
  };
