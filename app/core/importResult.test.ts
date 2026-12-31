import { expect, it } from "vitest";
import { movedSaid, proposalsSaid, wordingMoved } from "./importResult";
import type { IdeaSummary } from "./passageIdeas";
import type { SetSnapshot, SnapProposal } from "./snapshot";

const p = (number: number, over: Partial<SnapProposal> = {}): SnapProposal =>
  ({
    id: `P${number}`,
    number,
    revision: 1,
    state: "open",
    status: "draft",
    edits: {},
    comments: [],
    statusHistory: [],
    stateHistory: [],
    considerationHistory: [],
    ...over,
  }) as unknown as SnapProposal;
const set = (...proposals: SnapProposal[]) =>
  ({ id: "s", config: { statuses: [], documents: [] }, documents: [], proposals }) as unknown as SetSnapshot;
const behind = (result: "rebased" | "conflict") => ({ behind: { onto: "adopted", result } }) as Partial<SnapProposal>;
const restated = { revision: 2, restatedAt: "2026-12-30T10:00:00Z" };

it("counts what the import restated and what it no longer fits, and leaves out what stood so before", () => {
  const before = set(p(1), p(2), p(3), p(4), p(5, behind("conflict")), p(6, restated));
  const now = set(p(1, restated), p(2, restated), p(3, restated), p(4, behind("conflict")), p(5, behind("conflict")), p(6, restated));
  expect(proposalsSaid(before, now)).toBe("3 open proposals restated, 1 no longer fits.");
  expect(proposalsSaid(before, set(p(1, restated), p(2, behind("rebased"))))).toBe("1 open proposal restated, 1 still on an earlier text.");
  expect(proposalsSaid(set(p(1), p(2)), set(p(1, behind("conflict")), p(2, behind("conflict"))))).toBe("2 open proposals no longer fit.");
  expect(proposalsSaid(before, before)).toBe("");
  expect(proposalsSaid(set(p(1)), set(p(1, { ...restated, state: "closed" })))).toBe("");
});

it("counts each comment and suggestion on changed wording once, and none on wording that stayed", () => {
  const OLD = "# Rules\n## One\nA quiet house.\n\nDogs are allowed.\n\nBikes go in the shed.\n";
  const NEW = OLD.replace("quiet", "calm").replace("Dogs", "Cats");
  const idea = (n: number, start: number, end: number, excerpt: string, over: Partial<IdeaSummary> = {}) =>
    ({
      ideaId: String(n),
      author: "Sam",
      anchor: { docId: "r", sha: "old", start, end },
      earlierExcerpt: excerpt,
      ...over,
    }) as unknown as IdeaSummary;
  const suggested = { changes: [{ docId: "r", baseSha: "old", text: OLD.replace("A quiet", "A very quiet") }] };
  const ideas = [
    idea(1, 2, 3, "A quiet house."),
    idea(2, 2, 5, "A quiet house.\n\nDogs are allowed."),
    idea(3, 6, 7, "Bikes go in the shed."),
    idea(4, 2, 3, "A quiet house.", suggested),
    idea(5, 2, 3, "A quiet house.", { resolvedAt: "2026-12-30" }),
  ];
  expect(wordingMoved(ideas, "r", { sha: "new", previousSha: "old", previous: OLD }, NEW)).toEqual({ comments: 2, suggestions: 1 });
});

it("says the counts in words", () => {
  expect(movedSaid({ comments: 2, suggestions: 1 })).toBe("2 comments and 1 suggestion were on wording that changed.");
  expect(movedSaid({ comments: 1, suggestions: 0 })).toBe("1 comment was on wording that changed.");
  expect(movedSaid({ comments: 0, suggestions: 2 })).toBe("2 suggestions were on wording that changed.");
  expect(movedSaid({ comments: 0, suggestions: 0 })).toBe("");
});
