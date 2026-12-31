import { describe, expect, it } from "vitest";
import { adoptedDay, fittingSteps, onEarlierText, passagesToday, placesToday, restatedOn } from "./earlierText";
import { editsOf } from "./merge/difflib";
import { splitlines } from "./merge/merge";
import type { DrawnBlock } from "./drawn";
import type { SetSnapshot, SnapProposal } from "./snapshot";

const front = (adopted: string) => `---\ntitle: "Bylaws"\nadopted: "${adopted}"\n---\n`;
const OLD = `${front("2024-03-16")}# Bylaws

## Article IV – Meetings

### Sec. 3. Notice

Notice is posted for ten days.

### Sec. 5. Quorum

One-third is a quorum.
`;
const NOW = `${front("12 December 2026, special members' meeting")}# Bylaws

## Article IV – Meetings

### Sec. 3. Meetings Online

Meetings may be online.

### Sec. 4. Notice

Notice is posted for ten days and on the laundry room board.

### Sec. 5. Quorum

One-third is a quorum.
`;
const mine = OLD.replace("ten days", "fourteen days");
const written = { bylaws: { base: OLD, edits: editsOf(splitlines(OLD), splitlines(mine)) } };
const B = (over: object = {}) =>
  ({
    id: "B",
    number: 2,
    state: "open",
    status: "review",
    locked: false,
    revision: 1,
    wordingRevision: 1,
    edits: { bylaws: [] },
    behind: { onto: "adopted", result: "conflict", written },
    statusHistory: [],
    considerationHistory: [],
    stateHistory: [],
    ...over,
  }) as unknown as SnapProposal;
const setOf = (...proposals: SnapProposal[]) =>
  ({
    config: {
      statuses: [
        { id: "review", label: "Under review" },
        { id: "rec", label: "Recommended", decided: true, in_package: true },
      ],
      documents: [
        { id: "bylaws", title: "Bylaws" },
        { id: "rules", title: "House Rules" },
      ],
    },
    documents: [
      { id: "bylaws", base: { sha: "new", text: NOW } },
      { id: "rules", base: { sha: "r", text: "## Rule 1\n\nQuiet.\n" } },
    ],
    proposals,
  }) as unknown as SetSnapshot;
const words = (blocks: DrawnBlock[]) =>
  blocks
    .flatMap((b) => b.pieces)
    .flatMap((x) => (x.kind === "parts" ? x.parts : []))
    .flatMap((x) => x.tokens.map((t) => ("text" in t ? t.text : "")))
    .join("");

describe("passagesToday", () => {
  it("gives the passage as it is adopted now, with the number it has today", () => {
    const [today, ...rest] = passagesToday(setOf(B()), B());
    expect(rest).toEqual([]);
    expect(today!.cites).toEqual(["Art. IV §4"]);
    expect(today!.passages.map(words)).toEqual(["Notice is posted for ten days and on the laundry room board."]);
  });

  it("reads an amendment's in the wording it amends", () => {
    const parent = B({
      id: "A",
      behind: undefined,
      edits: { bylaws: editsOf(splitlines(NOW), splitlines(NOW.replace("ten days", "nine days"))) },
    });
    const child = B({ id: "A.a1", parentId: "A" });
    expect(words(passagesToday(setOf(parent, child), child)[0]!.passages[0]!)).toContain("nine days and on the laundry room board");
  });

  it("has a passage without blocks where it left the text, and nothing for one that fits", () => {
    const set = setOf(B());
    set.documents[0]!.base.text = NOW.replace(/### Sec\. 3[^]*?(?=### Sec\. 5)/, "");
    expect(passagesToday(set, B())[0]).toMatchObject({ cites: [], passages: [[]] });
    expect(passagesToday(set, B({ behind: { onto: "adopted", result: "rebased" } }))).toEqual([]);
  });
});

it("finds a settled proposal's place in each document it changes", () => {
  const rules = "## Rule 1\n\nQuiet.\n";
  const p = B({
    behind: undefined,
    state: "closed",
    edits: {
      bylaws: editsOf(splitlines(NOW), splitlines(NOW.replace("ten days", "nine days"))),
      rules: editsOf(splitlines(rules), splitlines("## Rule 1\n\nLoud.\n")),
    },
  });
  const set = setOf(p);
  expect(placesToday(set, p)).toEqual([
    { doc: "bylaws", line: splitlines(NOW).findIndex((l) => l.startsWith("Notice is posted")) },
    { doc: "rules", line: 2 },
  ]);
});

describe("fittingSteps", () => {
  const decision = { id: "5", status: "rec", boundRev: 1, wording: { boundRev: 1, baseShas: { bylaws: "old" }, blanks: {}, edits: null } };
  const back = { id: "6", status: "review", reconsiders: "5" };
  const next = (over: object) => {
    const p = B(over);
    const got = fittingSteps(setOf(p), p);
    return got && got.steps[got.next];
  };
  it("names the next step and who takes it, from the first to the last", () => {
    expect(next({ status: "rec", locked: true, statusHistory: [decision] })).toBe("The chair chooses Reopen.");
    expect(next({ locked: true, statusHistory: [decision, back] })).toMatch(/^The chair chooses Close the vote/);
    expect(next({ statusHistory: [decision, back] })).toBe("Its author chooses Update and fits the wording by hand.");
    expect(next({ statusHistory: [decision, back], behind: undefined, revision: 2, wordingRevision: 2 })).toMatch(/^The chair records/);
  });
  it("is silent once it is decided again, where it was never decided, and where the decision stood on today's text", () => {
    expect(next({})).toBeNull();
    expect(
      next({
        behind: undefined,
        revision: 2,
        wordingRevision: 2,
        status: "rec",
        locked: true,
        statusHistory: [decision, back, { ...decision, id: "7", boundRev: 2 }],
      }),
    ).toBeNull();
    const here = { ...decision, wording: { ...decision.wording, baseShas: { bylaws: "new" } } };
    expect(next({ behind: undefined, revision: 2, wordingRevision: 2, statusHistory: [here, back] })).toBeNull();
    expect(next({ behind: undefined, statusHistory: [decision, back] })).toBeNull();
    expect(next({ status: "rec", locked: true, statusHistory: [decision], passedFirst: "2026" })).toBeNull();
    expect(next({ state: "closed", statusHistory: [decision, back] })).toBeNull();
  });
  it("lets Reports name what was decided on the earlier text apart from what only has to be updated", () => {
    const decided = B({ status: "rec", locked: true, statusHistory: [decision] });
    const open = B({ id: "C", number: 3 });
    expect(onEarlierText(setOf(decided, open), [decided, open])).toEqual({
      toFit: [{ p: decided, next: "The chair chooses Reopen." }],
      toUpdate: [open],
    });
  });
  it("ends in a withdrawal where the earlier wording cannot be read", () => {
    const p = B({ status: "rec", locked: true, statusHistory: [decision], behind: { onto: "adopted", result: "conflict" } });
    expect(fittingSteps(setOf(p), p)!.steps.at(-1)).toMatch(/withdraws it/);
  });
});

it("reads the day out of the adopted line, and names it only where one day is meant", () => {
  expect(adoptedDay(OLD)).toBe("16 Mar 2024");
  expect(adoptedDay(NOW)).toBe("12 Dec 2026");
  expect(adoptedDay(OLD.replace("2024-03-16", "Office binder, tab 1"))).toBeUndefined();
  expect(adoptedDay("No front matter.\n")).toBeUndefined();
  const edits = { bylaws: [[1, 2, ["x"]]], rules: [] as unknown[] };
  const p = B({ behind: undefined, edits });
  expect(restatedOn(setOf(p), p)).toBe("the adopted text of 12 Dec 2026");
  const both = B({ behind: undefined, edits: { ...edits, rules: [[1, 2, ["x"]]] } });
  expect(restatedOn(setOf(both), both)).toBe("the adopted text");
  expect(restatedOn(setOf(p), B({ parentId: "A" }))).toBe("#A");
});
