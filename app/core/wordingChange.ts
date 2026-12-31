// What a proposal's own wording gained between two of its revisions (SPEC §5, §9): each revision's change against the text it was written
// on, never the two whole texts, which would show what an import changed as the proposal's own. Pure.
import { rebaseProposal } from "./compute";
import type { Revision } from "./revisions";

type Change = {
  docId: string;
  baseSha: string;
  text: string;
  /** The text it was written on, where that is no longer the adopted one. */ base?: string;
};
/** One revision as `GET /api/proposal-wording?from=&to=` answers it. */
export type FiledRevision = { changes: Change[]; blanks: unknown };

/**
 * `same`: both on one text, `before` against `after`. `apart`: the passage itself was changed between them, so each is shown on its own
 * text. `unread`: they stand on different texts and one of those is not at hand.
 */
export type WordingChange = { docId: string } & (
  | { kind: "same"; before: string; after: string }
  | { kind: "apart"; parts: [{ base: string; text: string }, { base: string; text: string }] }
  | { kind: "unread" }
);

/** `textOf`: a text by document and hash, where the page holds it. Documents whose change is the same in both are left out. */
export function wordingChanges(
  before: FiledRevision,
  after: FiledRevision,
  textOf: (docId: string, sha: string) => string | undefined,
): WordingChange[] {
  const baseOf = (c: Change) => c.base ?? textOf(c.docId, c.baseSha);
  const ids = [...new Set([...before.changes, ...after.changes].map((c) => c.docId))];
  return ids.flatMap((docId): WordingChange[] => {
    const [old, next] = [before, after].map((r) => r.changes.find((c) => c.docId === docId));
    const compared = (a: string, b: string): WordingChange[] => (a === b ? [] : [{ docId, kind: "same", before: a, after: b }]);
    if (old && next && old.baseSha === next.baseSha) return compared(old.text, next.text);
    const [was, now] = [old && baseOf(old), next && baseOf(next)];
    if ((old && was === undefined) || (next && now === undefined)) return [{ docId, kind: "unread" }];
    // A document only one of them changes stands unchanged in the other.
    if (!old) return compared(now!, next!.text);
    if (!next) return compared(old.text, was!);
    const placed = rebaseProposal(was!, now!, old.text);
    if (placed.result === "conflict")
      return [
        {
          docId,
          kind: "apart",
          parts: [
            { base: was!, text: old.text },
            { base: now!, text: next.text },
          ],
        },
      ];
    return compared(placed.result === "empty" ? now! : placed.text!, next.text);
  });
}

/**
 * The two revisions a title is held against (SPEC §9): the one it was last written in and the newest; null where the wording has not been
 * changed since.
 */
export function titleSpan(list: readonly Revision[]): [from: number, to: number] | null {
  const at = Math.max(
    0,
    list.findLastIndex((r) => r.reason === "title" || r.was !== undefined),
  );
  const later = list.slice(at + 1);
  if (!later.some((r) => !r.same && ["edit", "fold", "agree"].includes(r.reason))) return null;
  return [list[at]!.rev, later.at(-1)!.rev];
}
