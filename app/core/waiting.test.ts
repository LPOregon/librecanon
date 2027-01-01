import { expect, test } from "vitest";
import type { IdeaSummary } from "./passageIdeas";
import { ANONYMOUS } from "./redact";
import type { SetSnapshot, SnapProposal } from "./snapshot";
import {
  assignedNews,
  assignmentLine,
  withdrawnWith,
  isOwnComment,
  ownTag,
  ownSuggestions,
  reportTextWaiting,
  updatedProposals,
  waitingFor,
  waitingLine,
  waitingRows,
  withdrawalLine,
  withdrawnNews,
  withdrawWarning,
} from "./waiting";

const make = (over: Partial<SnapProposal>) =>
  ({
    id: "1",
    number: 1,
    state: "open",
    status: "open",
    locked: false,
    revision: 1,
    statusHistory: [],
    stateHistory: [],
    comments: [],
    edits: {},
    ...over,
  }) as unknown as SnapProposal;
const setOf = (...proposals: SnapProposal[]) =>
  ({
    documents: [],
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

test("a comment written before its proposal was decided, withdrawn or closed does not wait; one written after it does", () => {
  const c = (id: number, createdAt: string) => ({ id, by: "Wren", createdAt, body: "@Nat see" });
  const comments = [c(1, "2026-12-19T09:00:00Z"), c(2, "2026-12-21T09:00:00Z")];
  const ended = (event: "withdraw" | "cycle-closed", more = {}) => [{ id: "9", event, by: "C", date: "2026-12-20", ...more }];
  const set = setOf(
    make({ comments, state: "withdrawn", stateHistory: ended("withdraw") }),
    make({ id: "2", number: 2, comments, locked: true, status: "kept", statusHistory: [{ id: "8", status: "kept", date: "2026-12-20" }] }),
    // Closed later the same day than its date says: by the time it was recorded.
    make({ id: "3", number: 3, comments, state: "closed", stateHistory: ended("cycle-closed", { recordedAt: "2026-12-21T08:00:00Z" }) }),
    make({ id: "4", number: 4, comments, state: "closed", stateHistory: ended("cycle-closed", { recordedAt: "2026-12-21T10:00:00Z" }) }),
  );
  expect(waitingFor(set, nat, [], [], nothing, "2026-12-24").map((w) => "comment" in w && [w.proposal, w.comment])).toEqual([
    ["1", 2],
    ["2", 2],
    ["3", 2],
  ]);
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

test("a declined suggestion typed in since waits for nothing", () => {
  const set = {
    ...setOf(make({ edits: { d: [[0, 1, ["Dues are 50 dollars."]]] } })),
    documents: [{ id: "d", base: { sha: "s", text: "Dues are 40 dollars.\n" } }],
    baseTexts: {},
  } as unknown as SetSnapshot;
  const row = (suggestionId: string, replacement: string) => ({
    number: 1,
    suggestionId,
    open: false,
    mine: true as const,
    disposition: "dismissed" as const,
    words: { range: { docId: "d", sha: "s", start: 0, end: 1 }, excerpt: "Dues are 40 dollars.", replacement },
  });
  const rows = [row("in", "Dues are 50 dollars."), row("not-in", "Dues are 60 dollars.")];
  expect(waitingFor(set, nat, [], [], nothing, "2026-12-24", rows)).toEqual([{ kind: "declined", proposal: "1", suggestionId: "not-in" }]);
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

const gone = (id: string, by: string, over: Partial<SnapProposal> = {}) =>
  make({ state: "withdrawn", stateHistory: [{ id, event: "withdraw", by, date: "2026-12-20" }], ...over });
/** Taken by the withdrawal of a proposal above it (worker/lifecycle.ts writes the note). */
const along = (id: string, by: string, over: Partial<SnapProposal>, root = "1") =>
  gone(id, by, {
    ...over,
    stateHistory: [{ id, event: "withdraw", by, date: "2026-12-20", note: `Withdrawn with its parent, proposal ${root}` }],
  });

test("a withdrawal that took my amendment or suggestion with it waits until Done", () => {
  const set = setOf(
    gone("7", "Wren", { id: "1", number: 1, author: "Wren" }),
    along("8", "Wren", { id: "1.a1", number: 2, parentId: "1", author: "Nat" }),
    // Under a decided amendment, which stays: the line names the one that was withdrawn, not the parent.
    along("12", "Wren", { id: "1.a4.a1", number: 7, parentId: "1.a4", author: "Nat" }),
    along("9", "Nat", { id: "1.a2", number: 3, parentId: "1", author: "Nat" }),
    gone("10", "Wren", { id: "2", number: 4, author: "Wren" }),
    gone("11", "Nat", { id: "3", number: 5, author: "Nat" }),
    // Withdrawn on its own, before its parent was: it did not go with it.
    gone("6", "Chi", { id: "1.a3", number: 6, parentId: "1", author: "Nat" }),
  );
  const mine = { mine: true as const, open: true, disposition: "open" as const };
  const rows = [
    { number: 4, suggestionId: "a", ...mine },
    { number: 4, suggestionId: "b", ...mine },
    { number: 4, suggestionId: "c", ...mine, mine: undefined },
    { number: 5, suggestionId: "own-withdrawal", ...mine },
    { number: 1, suggestionId: "d", ...mine, open: false, disposition: "dismissed" as const },
  ];
  const waits = (left: (n: number) => string[] | undefined) => waitingFor(set, nat, [], [], nothing, "2026-12-26", rows, left);
  expect(waits(() => undefined)).toEqual([
    { kind: "amendment-gone", proposal: "1.a1", parent: "1", event: "8" },
    { kind: "amendment-gone", proposal: "1.a4.a1", parent: "1", event: "12" },
    { kind: "suggestion-gone", proposal: "2", event: "10" },
  ]);
  expect(waits((n) => (n === 2 ? ["8"] : n === 7 ? ["12"] : n === 4 ? ["10"] : undefined))).toEqual([]);
});

test("my idea filed by someone else waits until Done, and not once decided or withdrawn", () => {
  const set = setOf(
    make({ id: "1", number: 1 }),
    make({ id: "2", number: 2, status: "kept", locked: true }),
    make({ id: "3", number: 3, state: "withdrawn" }),
    make({ id: "4", number: 4 }),
  );
  const idea = (number: number, filedForYou?: true) =>
    ({
      ideaId: `i${number}`,
      title: "T",
      author: "Nat",
      resolvedAt: null,
      filed: { id: String(number), number },
      filedForYou,
    }) as unknown as IdeaSummary;
  const ideas = [idea(1, true), idea(2, true), idea(3, true), idea(4)];
  expect(waitingFor(set, nat, [], ideas, nothing, "2026-12-26")).toEqual([{ kind: "filed", proposal: "1" }]);
  expect(waitingFor(set, nat, [], ideas, nothing, "2026-12-26", [], () => ["filed"])).toEqual([]);
});

test("a withdrawn proposal I commented on, amended or suggested on is news once, and says by whom", () => {
  const comment = (by: string) => ({ comments: [{ id: 1, by, createdAt: "x", body: "b" }] });
  const edits = { edits: { d: [[0, 1, ["x"]]] } } as unknown as Partial<SnapProposal>;
  const of = (number: number, by: string, over: Partial<SnapProposal> = {}) =>
    gone(`e${number}`, by, { id: String(number), number, author: "Wren", ...edits, ...over });
  const set = setOf(
    of(1, "Wren", comment("Nat")),
    of(2, "Chi"),
    make({ id: "2.a1", number: 3, parentId: "2", author: "Nat" }),
    of(4, "Wren"),
    of(5, "Wren"),
    of(6, "Nat", comment("Nat")),
    of(7, "Wren", { ...comment("Nat"), edits: {} }),
  );
  const news = (seen: Record<number, { gone: string[] }> = {}, newest: number | undefined = 7) =>
    withdrawnNews(set, "d", nat, (n) => seen[n] ?? {}, newest, new Set([4])).map((p) => p.number);
  expect(news()).toEqual([1, 2, 4]);
  // Its author is told when someone else withdraws it, and never when they did.
  const mine = setOf(of(8, "Chi", { author: "Nat" }), of(9, "Nat", { author: "Nat" }));
  expect(withdrawnNews(mine, "d", nat, () => ({}), 9, new Set()).map((p) => p.number)).toEqual([8]);
  expect(news({ 1: { gone: ["e1"] }, 2: { gone: ["older"] } })).toEqual([2, 4]);
  // A first visit has seen everything there is.
  expect(withdrawnNews(set, "d", nat, () => ({}), undefined, new Set([4]))).toEqual([]);
  const line = (p: Partial<SnapProposal>, by: string) => withdrawalLine(gone("1", by, { id: "9", number: 9, author: "Wren", ...p }));
  expect(line({}, "Wren")).toBe("#9 was withdrawn by its author.");
  // The chair says why on someone else's draft (worker/lifecycle.ts); without that a new name may be a renamed author.
  const noted = gone("1", "Chi", { id: "9", number: 9, author: "Wren" });
  noted.stateHistory[0]!.note = "Superseded.";
  expect(withdrawalLine(noted)).toBe("#9 was withdrawn by the chair.");
  expect(line({}, "Wren Q")).toBe("#9 was withdrawn.");
  const under = along("1", "Chi", { id: "9", number: 9, author: "Wren", parentId: "8" }, "8");
  expect(withdrawalLine(under)).toBe("#9 was withdrawn with #8.");
  const below = along("1", "Chi", { id: "9", number: 9, author: "Wren", parentId: "8.a1" }, "8");
  expect(withdrawalLine(below)).toBe("#9 was withdrawn with #8.");
  // Alone, under a parent withdrawn later: the chair did it.
  expect(line({ parentId: "8" }, "Chi")).toBe("#9 was withdrawn.");
  expect(line({ author: "Committee member" }, "Committee member")).toBe("#9 was withdrawn.");
});

test("a withdrawal takes the open amendments below it, and the warning names only what there is", () => {
  const child = (id: string, parentId: string, over: Partial<SnapProposal> = {}) => make({ id, number: id.length, parentId, ...over });
  const top = make({});
  const set = setOf(
    top,
    child("1.a1", "1"),
    child("1.a2", "1", { state: "withdrawn" }),
    child("1.a2.a1", "1.a2"),
    child("1.a3", "1", { locked: true }),
  );
  expect(withdrawnWith(set, top).map((p) => p.id)).toEqual(["1.a1", "1.a2.a1"]);
  expect(withdrawWarning("1", ["1.a1"], 2)).toBe("Withdrawing #1 also withdraws amendment #1.a1 and closes 2 suggestions.");
  expect(withdrawWarning("1", ["1.a1", "1.a2"], 0)).toBe("Withdrawing #1 also withdraws amendments #1.a1 and #1.a2.");
  expect(withdrawWarning("1", [], 1)).toBe("Withdrawing #1 also closes 1 suggestion.");
  expect(withdrawWarning("1", [], 0)).toBeNull();
});

test("Yours lists a non-voting member's own suggestions, each with what became of it", () => {
  const set = setOf(
    make({ title: "Dues" }),
    make({ id: "2", number: 2, state: "withdrawn", title: "Quorum" }),
    make({ id: "3", number: 3, locked: true, status: "kept", title: "Libraries" }),
  );
  const row = (suggestionId: string, over: object = {}) => ({
    number: 1,
    suggestionId,
    open: true,
    mine: true as const,
    disposition: "open" as const,
    ...over,
  });
  const rows = [
    row("open"),
    row("taken", { disposition: "accepted" }),
    row("agreed", { disposition: "recorded" }),
    row("no", { disposition: "dismissed" }),
    row("asked", { disposition: "dismissed", offered: true }),
    row("back", { disposition: "withdrawn" }),
    row("gone", { number: 2 }),
    row("late", { number: 3 }),
    row("theirs", { mine: undefined, author: "Wren" }),
  ];
  const idea = (ideaId: string, over: object) =>
    ({ ideaId, title: ideaId, author: "Nat", resolvedAt: null, filed: null, ...over }) as unknown as IdeaSummary;
  const wording = { mine: true, changes: [{ docId: "d", baseSha: "s", text: "t" }] };
  const ideas = [
    idea("waits", wording),
    idea("closed-unfiled", { mine: true, worded: true, resolvedAt: "x" }),
    idea("filed", { filed: { id: "1", number: 1 }, filedForYou: true }),
    idea("filed-then-gone", { filed: { id: "2", number: 2 }, filedForYou: true }),
    // A question with no wording is not a suggestion, and another's idea is not mine.
    idea("question", { mine: true }),
    idea("another", { changes: wording.changes }),
  ];
  expect(ownSuggestions(set, rows, ideas).map((s) => [s.key, s.outcome])).toEqual([
    ["open", "open"],
    ["taken", "accepted into #1"],
    ["agreed", "accepted into #1"],
    ["no", "declined"],
    ["asked", "put to the committee"],
    ["back", "withdrawn"],
    ["gone", "closed with #2"],
    ["late", "closed with #3"],
    ["waits", "open"],
    ["closed-unfiled", "resolved"],
    ["filed", "accepted into #1"],
    ["filed-then-gone", "closed with #2"],
  ]);
  expect(ownSuggestions(set, [row("open")], [])[0]).toEqual({
    key: "open",
    to: { proposal: "1" },
    title: "Your suggested wording on #1",
    outcome: "open",
  });
  // For someone who can propose, only what still waits.
  expect(ownSuggestions(set, rows, ideas, true).map((s) => s.key)).toEqual(["open", "waits"]);
  // Written on a passage changed since: said to its author, who alone can suggest it again.
  const moved = ownSuggestions(set, [], ideas, true, new Set(["waits", "closed-unfiled"]));
  expect(moved.map((s) => [s.key, s.outcome])).toEqual([["waits", "no longer fits"]]);
});

test("the new author of an assigned proposal is told until it is marked seen", () => {
  const event = { id: "a1", event: "assigned" as const, by: "Chi", date: "2027-01-01" };
  const taken = make({ id: "8", number: 8, author: "Nat", edits: { d: [[0, 1, []]] }, stateHistory: [event] });
  const set = setOf(taken);
  const news = (seen: { gone?: string[] } = {}, who = nat) => assignedNews(set, "d", who, () => seen, 8).map((p) => p.number);
  expect(news()).toEqual([8]);
  expect(news({ gone: ["a1"] })).toEqual([]);
  // A first visit has seen everything; nobody else is the author; one who took it themselves needs no news.
  expect(assignedNews(set, "d", nat, () => ({}), undefined)).toEqual([]);
  expect(news({}, { name: "Wren", role: "member" })).toEqual([]);
  taken.stateHistory = [{ ...event, by: "Nat" }];
  expect(news()).toEqual([]);
  expect(assignmentLine(taken, "Chi")).toBe(`#8 ${taken.title} was assigned to you by Chi`);
});

const chair = { name: "Chi", role: "chair" };
const rowsOf = (set: SetSnapshot, who: { name: string; role: string }, more: Partial<Parameters<typeof waitingRows>[2]> = {}) =>
  waitingRows(set, who, { people: [], ideas: [], seen: nothing, today: "2026-12-30", ...more });

test("the author hears that their own needs updating or no longer fits, only while they can do something about it", () => {
  const behind = (result: "rebased" | "conflict", onto = "adopted") =>
    ({ behind: { onto, result, written: { d: { base: "a\n", edits: [[0, 1, ["b"]]] } } } }) as unknown as Partial<SnapProposal>;
  const mine = (id: string, number: number, more: Partial<SnapProposal>) => make({ id, number, author: "Nat", edits: { d: [] }, ...more });
  const set = setOf(
    mine("M", 1, behind("rebased")),
    mine("J", 2, behind("conflict")),
    mine("K", 3, { ...behind("conflict"), locked: true }), // its vote is open
    mine("L", 4, { ...behind("rebased"), author: "Wren" }),
    mine("N", 5, { ...behind("rebased"), state: "closed" }),
    mine("L.a1", 6, { ...behind("rebased", "L"), parentId: "L" }), // #L is updated first
    mine("Q", 7, {}),
    mine("Q.a1", 8, { ...behind("conflict", "Q"), parentId: "Q" }),
  );
  const rows = rowsOf(set, nat);
  expect(rows.map((w) => waitingLine(set, nat, w))).toEqual([
    "#M is on an earlier text",
    "#J no longer fits the adopted text",
    "#Q.a1 no longer fits #Q",
  ]);
  expect(set.proposals.slice(0, 3).map((p) => ownTag(set, p))).toEqual(["earlier text", "no longer fits", undefined]);
  expect(ownTag(set, make({ state: "withdrawn" }))).toBe("withdrawn");
  expect(rowsOf(set, { name: "Nat", role: "alternate" })).toEqual([]);
});

test("one whose words are in its parent waits for nobody, and Yours says so", () => {
  const set = setOf(
    make({ id: "M" }),
    make({ id: "M.a1", number: 2, parentId: "M", author: "Nat", behind: { onto: "M", result: "empty" } }),
  );
  expect(rowsOf(set, nat)).toEqual([]);
  expect(ownTag(set, set.proposals[1]!)).toBe("in #M");
});

test("the chair hears of an open proposal without an author, once the Worker says which", () => {
  const set = setOf(
    make({ id: "Z" }),
    make({ id: "Y", number: 2, state: "closed" }),
    make({ id: "X", number: 3, locked: true, status: "kept" }),
  );
  const authorless = new Set([1, 2, 3]);
  expect(rowsOf(set, chair, { authorless }).map((w) => waitingLine(set, chair, w))).toEqual(["#Z has no author on the committee"]);
  expect(rowsOf(set, chair)).toEqual([]);
  expect(rowsOf(set, nat, { authorless })).toEqual([]);
});

test("more than three held-over items due are one line, and each alone says it is due", () => {
  const held = (n: number) =>
    make({
      id: String(n),
      number: n,
      stateHistory: [{ id: String(n), event: "held-over", by: "C", date: "2026-12-01", to: "2026-12-30" }],
    });
  const lines = (n: number) => {
    const set = setOf(...Array.from({ length: n }, (_, i) => held(i + 1)), make({ id: "v", number: 99, locked: true }));
    return rowsOf(set, chair).map((w) => waitingLine(set, chair, w));
  };
  expect(lines(1)).toEqual(["#1 is due: held over to 30 Dec 2026", "#v: the vote is open"]);
  expect(lines(3)).toHaveLength(4);
  expect(lines(4)).toEqual(["4 held-over items are due", "#v: the vote is open"]);
});

test("a chair hears of a comment on the adopted text until it is answered, resolved or Done", () => {
  const text = "## 2. Shared Places\n\n### 2.2 The laundry\n\nOpen until nine.\n";
  const set = {
    ...setOf(),
    documents: [{ id: "d", base: { sha: "s", text } }],
    config: { ...setOf().config, documents: [{ id: "d", title: "House Rules", structure: { level1: "Part", level2: "Rule" } }] },
  } as unknown as SetSnapshot;
  const idea = (ideaId: string, over: object = {}) =>
    ({
      ideaId,
      title: "Could someone file this?",
      author: "Sam",
      at: "2026-12-29T10:00:00Z",
      resolvedAt: null,
      filed: null,
      anchor: { docId: "d", sha: "s", start: 4, end: 5 },
      ...over,
    }) as unknown as IdeaSummary;
  const ideas = [
    idea("open"),
    idea("answered", { replyCount: 1 }),
    idea("resolved", { resolvedAt: "x" }),
    idea("own", { author: "Chi" }),
    idea("wording", { changes: [{ docId: "d", baseSha: "s", text: "t" }] }),
    idea("names me", { mentionedAt: "2026-12-29T10:00:00Z" }),
    idea("moved", { anchor: { docId: "d", sha: "old", start: 4, end: 5 } }),
  ];
  const lines = (seen = nothing as { mentions: () => undefined; ideas: Record<string, string> }) =>
    rowsOf(set, chair, { ideas, seen })
      .filter((w) => w.kind === "comment")
      .map((w) => waitingLine(set, chair, w));
  expect(lines()).toEqual(["Sam commented on Rule 2.2", "Sam commented on “Could someone file this?”"]);
  expect(lines({ mentions: () => undefined, ideas: { open: "2026-12-29T10:00:00Z", moved: "2026-12-29T10:00:00Z" } })).toEqual([]);
  expect(rowsOf(set, nat, { ideas }).map((w) => w.kind)).toEqual(["idea-mention"]);
});

test("the reader's own comments are told by the Worker's marks, else by name, and never by a hidden one", () => {
  expect(isOwnComment({ id: 1, by: "Nat" }, "Nat")).toBe(true);
  expect(isOwnComment({ id: 1, by: ANONYMOUS }, ANONYMOUS)).toBe(false);
  expect(isOwnComment({ id: 1, by: ANONYMOUS }, "Nat", new Set([1]))).toBe(true);
  expect(isOwnComment({ id: 2, by: ANONYMOUS }, "Nat", new Set([1]))).toBe(false);
  expect(isOwnComment({ id: 2, by: "Nat" }, "Nat", new Set([1]))).toBe(true); // written since that was read
  const c = (id: number, body: string) => ({ id, by: ANONYMOUS, createdAt: "x", body });
  const set = setOf(make({ comments: [c(1, "@Nat see"), c(2, "Yes.")] }));
  expect(rowsOf(set, nat)).toHaveLength(1);
  expect(rowsOf(set, nat, { ownComments: new Set([2]) })).toEqual([]);
});

test("turns the quotation marks inside a quoted title into single ones", () => {
  const w = { kind: "unfiled", ideaId: "i", title: "1.2 Pets: “twelve” to “fifteen”", by: "Sam" } as const;
  expect(waitingLine({ proposals: [] } as unknown as SetSnapshot, { name: "Chris" }, w)).toBe(
    "Sam suggested wording for “1.2 Pets: ‘twelve’ to ‘fifteen’”",
  );
});

const clashing = (...proposals: Partial<SnapProposal>[]) =>
  ({
    config: {
      template: [{ heading: "Why", role: "rationale" }],
      statuses: [
        { id: "open", applies_to: ["proposal", "amendment"] },
        { id: "rec", applies_to: ["proposal"], decided: true, in_package: true },
        { id: "no", applies_to: ["proposal"], decided: true },
      ],
      documents: [{ id: "d", title: "Rules" }],
    },
    documents: [{ id: "d", base: { sha: "a", text: "## One\n\nQuiet at ten.\n\nPets allowed.\n" } }],
    proposals: proposals.map((over, i) => make({ number: i + 1, alternatives: [], blanks: {}, ...over })),
  }) as unknown as SetSnapshot;
const rewrites = (words: string) => ({ d: [[2, 3, [words]]] }) as unknown as SnapProposal["edits"];

test("another's proposal that cannot pass with one of mine waits for me, and for its author, until one of them is out", () => {
  const f = { id: "F", author: "Nat", edits: rewrites("Quiet at nine.") };
  const t = { id: "T", author: "Wren", edits: rewrites("Quiet at eight.") };
  const lines = (set: SetSnapshot, name: string) => rowsOf(set, { name, role: "member" }).map((w) => waitingLine(set, { name }, w));
  expect(lines(clashing(f, t), "Nat")).toEqual(["#T conflicts with your #F"]);
  expect(lines(clashing(f, t), "Wren")).toEqual(["#F conflicts with your #T"]);
  expect(lines(clashing(f, { ...t, status: "rec", locked: true }), "Nat")).toEqual(["#T conflicts with your #F"]);
  // Two of mine against one of theirs: one row. An amendment of theirs says nothing its parent has not.
  const mine2 = { ...f, id: "M", edits: rewrites("Quiet at one.") };
  const amendment = { id: "T.a1", parentId: "T", author: "Wren", edits: rewrites("Quiet at seven.") };
  expect(lines(clashing(f, mine2, t, amendment), "Nat")).toEqual(["#T conflicts with your #F and #M"]);
  for (const gone of [
    { ...t, state: "withdrawn" as const },
    { ...t, status: "no", locked: true },
    { ...t, author: "Nat" },
  ])
    expect(lines(clashing(f, gone), "Nat")).toEqual([]);
  // Mine decided: nothing left for me to do. A competing version I declared is no news to me.
  expect(lines(clashing({ ...f, status: "rec", locked: true }, t), "Nat")).toEqual([]);
  expect(lines(clashing({ ...f, alternatives: ["T"] }, t), "Nat")).toEqual([]);
  expect(rowsOf(clashing(f, t), { name: "Nat", role: "adviser" })).toEqual([]);
});

const edits = (quiet?: string, pets?: string) =>
  ({ d: [...(quiet ? [[2, 3, [quiet]]] : []), ...(pets ? [[4, 5, [pets]]] : [])] }) as unknown as SnapProposal["edits"];
const told = (...proposals: Partial<SnapProposal>[]) => {
  const set = clashing(...proposals);
  return rowsOf(set, nat).map((w) => waitingLine(set, nat, w));
};

test("an amendment of mine adds nothing where what it amends already conflicts", () => {
  const t = { id: "T", author: "Wren", edits: edits("Quiet at eight.") };
  const f = { id: "F", author: "Nat", edits: edits("Quiet at nine.") };
  const mine = { id: "F.a1", parentId: "F", author: "Nat", edits: edits("Quiet at seven.") };
  expect(told(f, mine, t)).toEqual(["#T conflicts with your #F"]);
  // On another's proposal that conflicts, the conflict is its author's to hear of; one my amendment brings itself is mine.
  const x = { id: "X", author: "Sam", edits: edits("Quiet at nine.") };
  const onX = { id: "X.a1", parentId: "X", author: "Nat", edits: edits("Quiet at seven.") };
  expect(told(x, onX, t)).toEqual([]);
  const pets = { ...x, edits: edits(undefined, "No pets.") };
  expect(told(pets, { ...onX, edits: edits("Quiet at seven.", "No pets.") }, t)).toEqual(["#T conflicts with your #X.a1"]);
});

test("an amendment of another's says only the conflicts what it amends does not", () => {
  const f = { id: "F", author: "Nat", edits: edits("Quiet at nine.") };
  const g = { id: "G", author: "Nat", edits: edits(undefined, "No pets.") };
  const t = { id: "T", author: "Wren", edits: edits("Quiet at eight.") };
  const child = { id: "T.a1", parentId: "T", author: "Wren", edits: edits("Quiet at eight.", "Two pets.") };
  expect(told(f, g, t, child)).toEqual(["#T conflicts with your #F", "#T.a1 conflicts with your #G"]);
});

test("report text waits for the chair, on the decision that stands and puts the proposal in the package", () => {
  const rec = (id: string) => ({ status: "rec", locked: true, statusHistory: [{ id, status: "rec" }] }) as Partial<SnapProposal>;
  const set = clashing(
    { id: "B", ...rec("1") },
    { id: "C" },
    { id: "D", ...rec("4") },
    { id: "E", ...rec("5"), state: "withdrawn" },
    { id: "B.a1", ...rec("6"), parentId: "B" },
    { id: "F", status: "no", locked: true, statusHistory: [{ id: "7", status: "no" }] } as Partial<SnapProposal>,
  );
  // D's text was written for a decision that no longer stands.
  const reportText = [
    ["B", 1],
    ["C", 2],
    ["D", 3],
    ["E", 5],
    ["B.a1", 6],
    ["F", 7],
  ].map(([proposal, decision]) => ({ proposal: proposal as string, decision: decision as number }));
  expect(reportTextWaiting(set, reportText)).toEqual(["B"]);
  expect(reportTextWaiting(set)).toEqual([]);
  expect(reportTextWaiting({ ...set, config: { ...set.config, template: [] } }, reportText)).toEqual([]);
  const rows = (role: string) =>
    waitingRows(set, { name: "Chris", role }, { people: [], ideas: [], seen: nothing, today: "2026-12-24", reportText }).filter(
      (w) => w.kind === "report-text",
    );
  expect(rows("chair").map((w) => waitingLine(set, { name: "Chris" }, w))).toEqual(["Report text for #B is waiting for you"]);
  expect(rows("member")).toEqual([]);
});

test("its writer hears that report text was declined, until Done or the decision no longer stands", () => {
  const rec = (id: string) => ({ status: "rec", locked: true, statusHistory: [{ id, status: "rec" }] }) as Partial<SnapProposal>;
  const set = clashing({ id: "B", ...rec("1") }, { id: "D", ...rec("4") }, { id: "E", ...rec("5"), state: "withdrawn" });
  // D's was written for a decision that no longer stands.
  const reportTextDeclined = [
    { proposal: "B", decision: 1, id: 11 },
    { proposal: "B", decision: 1, id: 12 },
    { proposal: "D", decision: 3, id: 13 },
    { proposal: "E", decision: 5, id: 14 },
  ];
  const rows = (role: string, left: number[] = []) =>
    waitingRows(
      set,
      { ...nat, role },
      { people: [], ideas: [], seen: nothing, today: "2026-12-24", reportTextDeclined, left: () => left },
    ).filter((w) => w.kind === "report-declined");
  // One row a proposal, whatever their role, and Done keeps each submission it covered.
  for (const role of ["member", "alternate", "chair"])
    expect(rows(role)).toEqual([{ kind: "report-declined", proposal: "B", ids: [11, 12] }]);
  expect(waitingLine(set, nat, rows("member")[0]!)).toBe("Your report text for #B was declined");
  expect(rows("member", [11])).toEqual([{ kind: "report-declined", proposal: "B", ids: [12] }]);
  expect(rows("member", [11, 12])).toEqual([]);
});
