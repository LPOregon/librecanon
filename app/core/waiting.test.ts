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

test("a comment naming me waits until Done, unless it is mine or withdrawn", () => {
  const c = (id: number, over = {}) => ({ id, by: "Wren", createdAt: "x", body: "@Nat see", ...over });
  const set = setOf(make({ comments: [c(1, { by: "Nat" }), c(2), c(3, { withdrawnAt: "y" }), c(4), c(5, { body: "no one" })] }));
  expect(waitingFor(set, nat, [], [], { mentions: () => [4], ideas: {} }, "2026-12-24")).toEqual([
    { kind: "mention", proposal: "1", comment: 2, by: "Wren" },
  ]);
});

test("my own later comment answers a mention; an earlier or withdrawn one does not", () => {
  const c = (id: number, over = {}) => ({ id, by: "Wren", createdAt: "x", body: "@Nat see", ...over });
  const waits = (...comments: ReturnType<typeof c>[]) =>
    waitingFor(setOf(make({ comments })), nat, [], [], nothing, "2026-12-24").map((w) => "comment" in w && w.comment);
  expect(waits(c(1), c(2, { by: "Nat", body: "Yes." }))).toEqual([]);
  expect(waits(c(1, { by: "Nat", body: "First." }), c(2))).toEqual([2]);
  expect(waits(c(1), c(2, { by: "Nat", withdrawnAt: "y" }))).toEqual([1]);
});

test("a comment on a proposal that is withdrawn or decided does not wait", () => {
  const comments = [{ id: 1, by: "Wren", createdAt: "x", body: "@Nat see" }];
  const set = setOf(make({ comments, state: "withdrawn" }), make({ id: "2", number: 2, comments, locked: true, status: "kept" }));
  expect(waitingFor(set, nat, [], [], nothing, "2026-12-24")).toEqual([]);
});

test("an adopted-text comment naming me waits while newer than what I pressed Done on, and not resolved or filed", () => {
  const idea = (ideaId: string, over: Partial<IdeaSummary>) =>
    ({ ideaId, title: "T", author: "Wren", resolvedAt: null, ...over }) as IdeaSummary;
  const ideas = [
    idea("new", { mentionedAt: "2026-12-02" }),
    idea("seen", { mentionedAt: "2026-12-01" }),
    idea("done", { mentionedAt: "2026-12-02", resolvedAt: "2026-12-03" }),
    idea("filed", { mentionedAt: "2026-12-02", filed: { id: "4", number: 4 } }),
    idea("plain", {}),
  ];
  const seen = { mentions: () => undefined, ideas: { new: "2026-12-01", seen: "2026-12-01" } };
  expect(waitingFor(setOf(), nat, [], ideas, seen, "2026-12-24")).toEqual([
    { kind: "idea-mention", ideaId: "new", title: "T", by: "Wren", at: "2026-12-02" },
  ]);
});

test("the chair also has open votes, held-over items come due and adopted amendments not folded", () => {
  const held = (to: string) => [{ id: "1", event: "held-over" as const, by: "C", date: "2026-12-01", to }];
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

test("an open suggestion on a proposal I review waits; mine waits only once declined, until offered or left", () => {
  const row = (suggestionId: string, over: object = {}) => ({
    number: 1,
    suggestionId,
    open: true,
    disposition: "open" as const,
    ...over,
  });
  const declined = { mine: true as const, open: false, disposition: "dismissed" as const };
  const rows = [
    row("new", { author: "Wren" }),
    row("not-mine-to-answer"),
    row("own-open", { mine: true }),
    // Mine, on a proposal whose author left: as the chair I am the one who answers.
    row("own-to-answer", { mine: true, author: "Nat" }),
    row("answered", { author: "Wren", open: false, disposition: "accepted" }),
    row("no", declined),
    row("asked", { ...declined, offered: true as const }),
    row("left", declined),
    row("other-declined", { ...declined, mine: undefined }),
    row("gone", { author: "Wren", number: 2 }),
    row("decided", { author: "Wren", number: 3 }),
    row("in a vote", { author: "Wren", number: 4 }),
    row("no-amendment", { ...declined, number: 5 }),
  ];
  const set = setOf(
    make({}),
    make({ id: "2", number: 2, state: "withdrawn" }),
    make({ id: "3", number: 3, locked: true, status: "kept" }),
    make({ id: "4", number: 4, locked: true }),
    make({ id: "1.a1", number: 5, parentId: "1" }),
  );
  const wait = (left: string[]) => waitingFor(set, nat, [], [], nothing, "2026-12-24", rows, () => left);
  expect(wait(["left"])).toEqual([
    { kind: "suggestion", proposal: "1", suggestionId: "new", by: "Wren" },
    { kind: "suggestion", proposal: "1", suggestionId: "own-to-answer", by: "Nat" },
    { kind: "declined", proposal: "1", suggestionId: "no" },
    { kind: "declined", proposal: "1.a1", suggestionId: "no-amendment" },
  ]);
  expect(wait(["left", "no", "no-amendment"])).toHaveLength(2);
});

test("unfiled wording waits for the chair only", () => {
  const idea = (ideaId: string, over: Partial<IdeaSummary> = {}) =>
    ({ ideaId, title: "T", author: "Wren", resolvedAt: null, filed: null, changes: [{}], ...over }) as unknown as IdeaSummary;
  const ideas = [
    idea("new"),
    idea("no-wording", { changes: undefined }),
    idea("filed", { filed: { id: "1", number: 1 } }),
    idea("done", { resolvedAt: "x" }),
    idea("own", { author: "Nat" }),
  ];
  expect(waitingFor(setOf(), { name: "Nat", role: "chair" }, [], ideas, nothing, "2026-12-24")).toEqual([
    { kind: "unfiled", ideaId: "new", title: "T", by: "Wren" },
  ]);
  expect(waitingFor(setOf(), nat, [], ideas, nothing, "2026-12-24")).toEqual([]);
  // A voting member files their own; only wording from someone who cannot is the chair's to finish.
  const from = (role: string) =>
    waitingFor(setOf(), { name: "Nat", role: "chair" }, [{ name: "Wren", role }], ideas, nothing, "2026-12-24");
  expect(from("member")).toEqual([]);
  for (const role of ["alternate", "nonvoting"]) expect(from(role)).toHaveLength(1);
});

test("a redacted record hides who answered, so only this browser's Done mark clears the mention", () => {
  const c = (id: number, body: string) => ({ id, by: "Anonymous", createdAt: "x", body });
  const set = setOf(make({ comments: [c(1, "@Nat see"), c(2, "Yes.")] }));
  expect(waitingFor(set, nat, [], [], nothing, "2026-12-24")).toHaveLength(1);
  expect(waitingFor(set, nat, [], [], { mentions: () => [1], ideas: {} }, "2026-12-24")).toEqual([]);
});
