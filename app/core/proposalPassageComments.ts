// "1 comment on Art. IV §5, the passage this changes" (SPEC §9): what the committee has said on the adopted text where a proposal changes it.
// A count and a link, never the words. Comments on adopted text are the committee's alone, so is how many there are (SPEC §20).
import { ownEdits } from "./citations";
import { articlesTouched, shortCite, subUnitOf } from "./compute";
import { passagesToday } from "./earlierText";
import { ownParent } from "./edit/draft";
import { splitlines, type Edit } from "./merge/merge";
import { placedOnText, type PassageAnchors } from "./passageIdeas";
import { docTitle } from "./proposalView";
import { mayComment, session } from "./session";
import type { SetSnapshot, SnapProposal } from "./snapshot";

export type PassageCommentLine = { doc: string; line: number; words: string };

const unitOf = (set: SetSnapshot, docId: string) => subUnitOf(set.config.documents.find((d) => d.id === docId)?.structure);
const citesIn = (set: SetSnapshot, docId: string, text: string[], edits: Edit[]): string[] => [
  ...new Set(
    articlesTouched(text, edits, unitOf(set, docId))
      .filter((t) => !t.added)
      .map(shortCite)
      .filter(Boolean),
  ),
];

/** Where `p` changes the text as it stands today, by document; an amendment's own changes only. */
function changed(set: SetSnapshot, p: SnapProposal): Array<{ docId: string; cites: string[] }> {
  if (p.state !== "open") return [];
  // One that no longer fits is cited where its passage stands now: its own lines are numbered on an earlier text.
  if (p.behind?.result === "conflict") return passagesToday(set, p);
  const parent = ownParent(set, p);
  return set.documents.flatMap((d) => {
    const base = splitlines(d.base.text);
    const edits = ownEdits(base, (p.edits[d.id] ?? []) as unknown as Edit[], parent?.edits[d.id] as unknown as Edit[] | undefined);
    const cites = citesIn(set, d.id, base, edits);
    return cites.length ? [{ docId: d.id, cites }] : [];
  });
}

/** One line for each place `p` changes that has a comment nobody has resolved. Suggested wording is not a comment. */
export function passageCommentLines(set: SetSnapshot, p: SnapProposal, lists: Record<string, PassageAnchors>): PassageCommentLine[] {
  const places = changed(set, p);
  const several = places.reduce((n, at) => n + at.cites.length, 0) > 1;
  return places.flatMap(({ docId, cites }) => {
    const doc = set.documents.find((d) => d.id === docId);
    const list = lists[docId];
    if (!doc || !list) return [];
    const text = splitlines(doc.base.text);
    const open = list.ideas
      .filter((i) => !i.resolvedAt && !i.filed && !i.changes?.length && !i.worded)
      .map((i) => placedOnText(i, docId, doc.base.sha, doc.base.text).anchor)
      .filter((a) => a.docId === docId && a.sha === doc.base.sha)
      .map((a) => ({ line: a.start, cites: citesIn(set, docId, text, [[a.start, a.end, []]]) }));
    const counted = new Set<object>();
    return cites.flatMap((cite) => {
      const here = open.filter((c) => !counted.has(c) && c.cites.includes(cite));
      here.forEach((c) => counted.add(c));
      if (!here.length) return [];
      const where = places.length > 1 ? `${cite} of ${docTitle(set, docId)}` : cite;
      const words = `${here.length} ${here.length === 1 ? "comment" : "comments"} on ${where}, ${several ? "a" : "the"} passage this changes`;
      return [{ doc: docId, line: Math.min(...here.map((c) => c.line)), words }];
    });
  });
}

/** Where the open comments on a document are, by the light read; nothing when it is refused or the account changed on the way. */
async function openComments(set: string, docId: string, current: () => boolean): Promise<PassageAnchors | null> {
  const who = session.get();
  const response = await fetch(`/api/passage-ideas?${new URLSearchParams({ set, doc: docId, brief: "1" })}`, {
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) return null;
  const list = (await response.json()) as PassageAnchors;
  return session.get() === who && current() ? list : null;
}

/** The lines for this reader: nothing is asked for, and nothing said, without a role in the set. */
export async function readPassageComments(set: SetSnapshot, p: SnapProposal, current: () => boolean): Promise<PassageCommentLine[]> {
  if (!mayComment(session.get(), set.id)) return [];
  const read = await Promise.all(changed(set, p).map(async ({ docId }) => [docId, await openComments(set.id, docId, current)] as const));
  return passageCommentLines(set, p, Object.fromEntries(read.flatMap(([docId, list]) => (list ? [[docId, list]] : []))));
}
