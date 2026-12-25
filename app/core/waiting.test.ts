import { expect, test } from "vitest";
import type { IdeaSummary } from "./passageIdeas";
import type { SetSnapshot, SnapProposal } from "./snapshot";
import { updatedProposals, waitingFor } from "./waiting";

const make = (over: Partial<SnapProposal>) =>
  ({
    id: "1",
    number: 1,
    state: "open",
    status: "open",
    locked: false,
    revision: 1,
    stateHistory: [],
    comments: [],
    edits: {},
    ...over,
  }) as unknown as SnapProposal;
const setOf = (...proposals: SnapProposal[]) =>
  ({
    config: {
      statuses: [
        { id: "open", applies_to: ["proposal", "amendment"] },
        { id: "kept", applies_to: ["proposal", "amendment"], decided: true, enables_fold: true },
      ],
    },
    proposals,
  }) as unknown as SetSnapshot;
const nat = { name: "Nat", role: "member" };
const nothing = { mentions: () => undefined, ideas: {} };

test("a comment naming me waits until seen, unless it is mine or withdrawn", () => {
  const c = (id: number, over = {}) => ({ id, by: "Wren", createdAt: "x", body: "@Nat see", ...over });
  const set = setOf(make({ comments: [c(1), c(2, { by: "Nat" }), c(3, { withdrawnAt: "y" }), c(4), c(5, { body: "no one" })] }));
  expect(waitingFor(set, nat, [], [], { mentions: () => [4], ideas: {} }, "2026-12-24")).toEqual([
    { kind: "mention", proposal: "1", comment: 1, by: "Wren" },
  ]);
});

test("a comment on a proposal that is withdrawn or decided does not wait", () => {
  const comments = [{ id: 1, by: "Wren", createdAt: "x", body: "@Nat see" }];
  const set = setOf(make({ comments, state: "withdrawn" }), make({ id: "2", number: 2, comments, locked: true, status: "kept" }));
  expect(waitingFor(set, nat, [], [], nothing, "2026-12-24")).toEqual([]);
});

test("an adopted-text comment naming me waits while newer than what I saw and not resolved", () => {
  const idea = (ideaId: string, over: Partial<IdeaSummary>) =>
    ({ ideaId, title: "T", author: "Wren", resolvedAt: null, ...over }) as IdeaSummary;
  const ideas = [
    idea("new", { mentionedAt: "2026-12-02" }),
    idea("seen", { mentionedAt: "2026-12-01" }),
    idea("done", { mentionedAt: "2026-12-02", resolvedAt: "2026-12-03" }),
    idea("plain", {}),
  ];
  const seen = { mentions: () => undefined, ideas: { new: "2026-12-01", seen: "2026-12-01" } };
  expect(waitingFor(setOf(), nat, [], ideas, seen, "2026-12-24")).toEqual([
    { kind: "idea-mention", ideaId: "new", title: "T", by: "Wren" },
  ]);
});

test("the chair also has open votes, held-over items come due and adopted amendments not folded", () => {
  const held = (to: string) => [{ event: "held-over" as const, by: "C", date: "2026-12-01", to }];
  const set = setOf(
    make({ id: "1", locked: true }),
    make({ id: "1a", parentId: "1", locked: true, status: "kept" }),
    make({ id: "2", stateHistory: held("2026-12-24") }),
    make({ id: "3", stateHistory: held("2026-12-25") }),
    make({ id: "4", locked: true, state: "withdrawn" }),
  );
  expect(waitingFor(set, { name: "Nat", role: "chair" }, [], [], nothing, "2026-12-24")).toEqual([
    { kind: "vote-open", proposal: "1" },
    { kind: "not-folded", proposal: "1a" },
    { kind: "held-over-due", proposal: "2" },
  ]);
  expect(waitingFor(set, nat, [], [], nothing, "2026-12-24")).toEqual([]);
});

test("updated proposals are the drawn ones changed since this browser opened them; a new one counts, a first visit does not", () => {
  const edits = { d: [[0, 1, ["x"]]] } as SnapProposal["edits"];
  const set = setOf(
    make({ id: "1", number: 1, revision: 2, edits }),
    make({ id: "2", number: 2, edits }),
    make({ id: "3", number: 3, revision: 2 }),
  );
  const visit: [number, string, number, number] = [1, "open", 0, 0];
  const late = setOf(make({ id: "4", number: 4, edits }));
  expect(updatedProposals(late, "d", () => ({}), 3).map((p) => p.id)).toEqual(["4"]);
  expect(updatedProposals(late, "d", () => ({}), undefined)).toEqual([]);
  expect(updatedProposals(set, "d", (n) => (n === 2 ? {} : { visit }), 2).map((p) => p.id)).toEqual(["1"]);
});
