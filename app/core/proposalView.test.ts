import { expect, test } from "vitest";
import {
  clashWords,
  competingChoices,
  decidedTitle,
  eligibleStatuses,
  heldOver,
  ballotLabel,
  histMeta,
  latestRecorded,
  onForNextCall,
  readersLine,
  withdrawLine,
  withdrawAsk,
  stateWords,
} from "./proposalView";
import type { SnapProposal } from "./snapshot";
import type { SetSnapshot, StatusEntry } from "./snapshot";

const entry = (over: Partial<StatusEntry>) => ({ id: 1, status: "adopted", ...over }) as StatusEntry;

test("a status that names no role is the chair's; one that names members is theirs too; no role is offered nothing", () => {
  const set = {
    config: {
      statuses: [
        { id: "open", label: "Open", applies_to: ["proposal"] },
        { id: "parked", label: "Parked", applies_to: ["proposal"], roles: ["member", "chair"] },
        { id: "kept", label: "Kept", applies_to: ["proposal"], decided: true },
      ],
    },
  } as unknown as SetSnapshot;
  const ids = (role: string | undefined) => eligibleStatuses(set, undefined, role).all.map((s) => s.id);
  expect(ids("chair")).toEqual(["open", "parked", "kept"]);
  expect(ids("member")).toEqual(["parked"]);
  expect(ids("alternate")).toEqual([]);
  expect(ids(undefined)).toEqual([]);
});

test("a decided wording is titled with its date when it has one", () => {
  expect(decidedTitle(entry({}))).toBe("Wording decided");
  expect(decidedTitle(entry({ date: "2026-03-01" }))).toMatch(/^Wording decided .+/);
});

test("a history line lists who, when and which ballot, skipping what is missing", () => {
  expect(histMeta(entry({}))).toEqual([]);
  expect(histMeta(entry({ by: "Pat", ballot: "2" }))).toEqual(["Pat", "ballot 2"]);
  expect(histMeta(entry({ by: "Pat", ballot: "Email ballot 3" }))).toEqual(["Pat", "Email ballot 3"]);
});

test("the list's views: next call takes what is under consideration or held over", () => {
  const set = {
    config: { statuses: [{ id: "open" }, { id: "kept", decided: true }] },
    proposals: [] as SnapProposal[],
  } as unknown as SetSnapshot;
  const make = (over: Partial<SnapProposal>) => {
    const p = {
      id: "1",
      author: "Ann",
      state: "open",
      status: "open",
      locked: false,
      stateHistory: [],
      statusHistory: [],
      considerationHistory: [],
      ...over,
    } as unknown as SnapProposal;
    set.proposals.push(p);
    return p;
  };
  const mine = make({});
  make({ id: "1a", author: "Bo", parentId: "1" });
  const held = make({
    id: "2",
    author: "Bo",
    stateHistory: [{ id: "1", event: "held-over", by: "C", date: "2026-12-01", to: "2027-01-14", note: "numbers" }],
  });
  const considering = make({ id: "3", author: "Bo", locked: true });
  const decided = make({ id: "4", author: "Bo", locked: true, status: "kept", stateHistory: held.stateHistory });
  const restored = make({
    id: "5",
    author: "Bo",
    stateHistory: [...held.stateHistory, { id: "1", event: "restore", by: "C", date: "2026-12-02" }],
  });

  expect(onForNextCall(set, make({ id: "2a", parentId: "2" }))).toBe(true);
  expect(heldOver(set, held)).toEqual({ to: "2027-01-14", note: "numbers" });
  expect([decided, restored].map((p) => heldOver(set, p))).toEqual([null, null]);
  expect([mine, held, considering, decided, restored].map((p) => onForNextCall(set, p))).toEqual([false, true, true, false, false]);
});

test("the readers of a post follow the site's setting", () => {
  expect(readersLine("public")).toBe("Anyone can read this, with your name.");
  expect(readersLine("redacted")).toBe("Anyone can read this, without your name.");
  expect(withdrawAsk("private")).toContain("It stays in the record");
  for (const v of ["public", "redacted"] as const) expect(withdrawAsk(v)).toContain("Its words are hidden while anyone can read this site");
  expect(withdrawLine("private")).toBe("You can withdraw it, but it stays readable.");
  for (const v of ["public", "redacted"] as const)
    expect(withdrawLine(v)).toBe("You can withdraw it, which hides its words while anyone can read this site.");
  expect(readersLine("private")).toBe("Only people on this site’s sign-in list can read this, with your name.");
});

test("latest recorded is the highest event id of any kind, whatever dates were given", () => {
  const set = { config: { statuses: [{ id: "adopted", label: "Adopted" }] } } as unknown as SetSnapshot;
  const make = (id: string, over: Partial<SnapProposal>) =>
    ({ id, statusHistory: [], considerationHistory: [], stateHistory: [], ...over }) as unknown as SnapProposal;
  const voted = make("5", { statusHistory: [entry({ id: "20", date: "2026-12-20" })] });
  const label = (...ps: SnapProposal[]) => {
    const last = latestRecorded(set, ps);
    return last && [last.p.id, last.label, last.date];
  };
  expect(label()).toBeUndefined();
  expect(label(voted)).toEqual(["5", "Adopted", "2026-12-20"]);
  const held = make("7", { stateHistory: [{ id: "21", event: "held-over", by: "Chair", date: "2026-12-01", to: "2099-01-14" }] });
  expect(label(held, voted)).toEqual(["7", "Held over", "2026-12-01"]);
  const fixed = make("5", {
    statusHistory: [entry({ id: "20", corrections: [{ id: "22", date: "2026-12-21" }] as unknown as StatusEntry["corrections"] })],
  });
  expect(label(held, fixed)).toEqual(["5", "Count corrected", "2026-12-21"]);
});

// "Books are free." and "Loans last a week." are one paragraph under the Libraries plank.
const PLANKS = "## Rules\n### Libraries\nBooks are free.\nLoans last a week.\n\n### Parks\nParks open at dawn.\n";
const planks = (proposals: Array<[id: string, edits: unknown[], more?: object]>) =>
  ({
    documents: [{ id: "b", base: { text: PLANKS } }],
    config: { statuses: [], documents: [{ id: "b", structure: { level1: "Article", level2: "Plank" } }] },
    proposals: proposals.map(([id, edits, more]) => ({
      id,
      edits: { b: edits },
      alternatives: [],
      state: "open",
      statusHistory: [],
      ...more,
    })),
  }) as unknown as SetSnapshot;

test("a conflict says what the other proposal does at this place, in the document's own heading words", () => {
  const says = (mine: unknown[], theirs: unknown[]) => {
    const set = planks([
      ["1", mine],
      ["2", theirs],
    ]);
    return clashWords(set, "1", "2");
  };
  const mine = [[2, 3, ["Books are cheap."]]];
  expect(says(mine, [[2, 4, []]])).toBe("strikes this paragraph");
  expect(says(mine, [[2, 3, ["Books cost a penny."]]])).toBe("rewrites this paragraph");
  // One sentence of the paragraph goes; the paragraph does not.
  expect(says(mine, [[2, 3, []]])).toBe("rewrites this paragraph");
  expect(says(mine, [[1, 5, []]])).toBe("strikes this plank");
  expect(says([[1, 5, []]], [[4, 4, ["Fines are waived."]]])).toBe("adds after this paragraph");
  expect(says([[2, 4, ["Books are cheap."]]], [[3, 3, ["Fines are waived."]]])).toBe("rewrites this paragraph");
});

test("competing versions are chosen from proposals that change the same place, and those already ticked", () => {
  const set = planks([
    ["1", [[2, 3, ["Books are cheap."]]]],
    ["same-plank", [[3, 4, ["Loans last a month."]]]],
    ["other-plank", [[6, 7, ["Parks open at noon."]]]],
    ["ticked", [[6, 7, ["Parks open at night."]]]],
    ["amendment", [[2, 3, ["Books are dear."]]], { parentId: "same-plank" }],
    ["closed", [[2, 3, ["Books are gone."]]], { state: "closed" }],
  ]);
  expect(competingChoices(set, set.proposals[0]!, ["ticked"]).map((x) => x.id)).toEqual(["same-plank", "ticked"]);
  // Two new planks at the same point compete for that place, whatever each calls itself.
  const added = planks([
    ["1", [[7, 7, ["### Trees", "Plant them."]]]],
    ["2", [[7, 7, ["### Rivers", "Clean them."]]]],
  ]);
  expect(competingChoices(added, added.proposals[0]!, []).map((x) => x.id)).toEqual(["2"]);
});

test("a proposal in conflict competes by the heading it was written under, never by a line number of the earlier text", () => {
  const written = (base: string, edits: unknown[]) => ({
    behind: { onto: "adopted", result: "conflict", written: { b: { base, edits } } },
  });
  const set = planks([
    ["1", [], written("## Rules\n### Libraries\nBooks were free.\n", [[2, 3, ["Books are cheap."]]])],
    ["same-plank", [[3, 4, ["Loans last a month."]]]],
    ["2", [], written("Older.\n".repeat(7), [[7, 7, ["### Trees", "Plant them."]]])],
    ["added-there-now", [[7, 7, ["### Rivers", "Clean them."]]]],
  ]);
  expect(competingChoices(set, set.proposals[0]!, []).map((x) => x.id)).toEqual(["same-plank"]);
  expect(competingChoices(set, set.proposals[2]!, []).map((x) => x.id)).not.toContain("added-there-now");
});

test("a fold names the proposal it folded into", () => {
  expect(stateWords({ parentId: "4.0" } as SnapProposal, "fold")).toBe("Folded into #4.0");
  expect(stateWords({} as SnapProposal, "withdraw")).toBe("Withdrawn");
});

test('a name is shown as typed, and "ballot" goes before a bare number only', () => {
  expect(["7", "email", "Committee meeting 3 Dec", "Email ballot 3"].map(ballotLabel)).toEqual([
    "ballot 7",
    "email",
    "Committee meeting 3 Dec",
    "Email ballot 3",
  ]);
});
