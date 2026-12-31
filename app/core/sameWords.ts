// Whether two proposals that change the same place say the same there (SPEC §5, On the page). Pure.
import type { Edit } from "./merge/difflib";
import type { SetSnapshot, SnapProposal } from "./snapshot";

/** Whether both edits replace the lines they share with the same ones; null when they share none. An edit that changes the number of lines says nothing line by line. */
function agree([a1, a2, a]: Edit, [b1, b2, b]: Edit): boolean | null {
  if (a1 === b1 && a2 === b2) return a.join("\n") === b.join("\n");
  const [from, to] = [Math.max(a1, b1), Math.min(a2, b2)];
  if (from >= to) return null;
  if (a.length !== a2 - a1 || b.length !== b2 - b1) return false;
  return a.slice(from - a1, to - a1).join("\n") === b.slice(from - b1, to - b1).join("\n");
}

/** `a` and `b` give every line both of them change the same words, so where they meet they are one change and not two. False when they meet nowhere. */
export function sameWords(set: SetSnapshot, a: SnapProposal, b: SnapProposal): boolean {
  const met = set.documents.flatMap(({ id }) =>
    (a.edits[id] ?? []).flatMap((x) =>
      (b.edits[id] ?? []).flatMap((y) => {
        const same = agree(x, y);
        return same === null ? [] : [same];
      }),
    ),
  );
  return met.length > 0 && met.every(Boolean);
}
