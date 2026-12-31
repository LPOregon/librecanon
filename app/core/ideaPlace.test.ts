import { describe, expect, it } from "vitest";
import { placeChange, placedDraft, placeIdea, sketchOf, suggestedAgain, todaysPassages } from "./ideaPlace";
import type { DrawnBlock } from "./drawn";
import type { IdeaSummary } from "./passageIdeas";

const front = (adopted: string) => `---\ntitle: "Bylaws"\nadopted: "${adopted}"\n---\n`;
const OLD = `${front("2026")}# Bylaws

## Article I. Name

### Sec. 1. Name

The name is the Court.

## Article II. Board

### Sec. 1. Seats

There are ten seats.
Each lasts a year.

### Sec. 2. Notice

Notice is posted for ten days.
`;
const SUGGESTED = OLD.replace("ten seats", "fifteen seats");
/** An import that leaves the seats alone. */
const ELSEWHERE = OLD.replace("2026", "2027").replace("The name is the Court.", "The name is the Larkspur Court.\nIt is a cooperative.");
/** One that rewrites the very sentence. */
const SAME = OLD.replace("2026", "2027").replace("ten seats", "twelve seats");

const change = { docId: "bylaws", baseSha: "old", text: SUGGESTED };
const words = (blocks: DrawnBlock[]) =>
  blocks
    .flatMap((b) => b.pieces)
    .flatMap((p) => (p.kind === "parts" ? p.parts : []))
    .map((p) => `${p.change === "same" ? "" : p.change === "del" ? "-" : "+"}${p.tokens.map((t) => ("text" in t ? t.text : "")).join("")}`)
    .join("|");
const drawn = (placed: ReturnType<typeof placeChange>) =>
  placed.state === "unknown" ? [] : sketchOf("i", placed.base, placed.text).parts.map((p) => words(p.blocks));

describe("placeChange", () => {
  it("places wording on today's text when its passage still reads the same, and draws only that passage", () => {
    const placed = placeChange(change, { sha: "new", text: ELSEWHERE }, { old: OLD });
    expect(placed).toEqual({ docId: "bylaws", state: "fits", base: ELSEWHERE, text: ELSEWHERE.replace("ten seats", "fifteen seats") });
    const [only, ...rest] = drawn(placed);
    expect(rest).toEqual([]);
    expect(only).toContain("-ten");
    expect(only).toContain("+fifteen");
    expect(only).not.toMatch(/Larkspur|adopted|title/);
  });

  it("says the passage was changed, and shows the earlier paragraph and today's, nothing else", () => {
    const placed = placeChange(change, { sha: "new", text: SAME }, { old: OLD });
    expect(placed).toMatchObject({ state: "changed", base: OLD, text: SUGGESTED });
    expect(drawn(placed)).toHaveLength(1);
    expect(drawn(placed)[0]).not.toMatch(/adopted|Notice/);
    const { passages } = todaysPassages(placed, SAME);
    expect(passages.map(words)).toEqual(["There are twelve seats.|Each lasts a year."]);
  });

  it("knows wording today's text already has, and wording whose earlier text is not at hand", () => {
    expect(placeChange(change, { sha: "new", text: SUGGESTED.replace("2026", "2027") }, { old: OLD }).state).toBe("included");
    expect(placeChange(change, { sha: "new", text: SAME }, {}).state).toBe("unknown");
    expect(placeChange({ ...change, baseSha: "constructor" }, { sha: "new", text: SAME }, {}).state).toBe("unknown");
    expect(placeChange(change, undefined, { old: OLD }).state).toBe("unknown");
  });

  it("draws an empty passage today where the paragraph has left the text", () => {
    const gone = OLD.replace("There are ten seats.\nEach lasts a year.\n\n", "");
    const placed = placeChange(change, { sha: "new", text: gone }, { old: OLD });
    expect(placed.state).toBe("changed");
    expect(todaysPassages(placed, gone).passages).toEqual([[]]);
    expect(suggestedAgain(placed, gone)).toBeNull();
  });
});

it("makes the draft filing would store: placed where it fits, as written where it does not, left out where the text says it", () => {
  const draft = { title: "t", sections: [], blanks: {}, alternatives: [], changes: [change] };
  const on = (text: string) => placedDraft(draft, () => ({ sha: "new", text }), { old: OLD }).changes;
  expect(on(ELSEWHERE)).toEqual([{ docId: "bylaws", baseSha: "new", text: ELSEWHERE.replace("ten seats", "fifteen seats") }]);
  expect(on(SAME)).toEqual([change]);
  expect(on(SUGGESTED)).toEqual([]);
});

it("suggests again on today's paragraph with the words suggested for the earlier one", () => {
  const at = suggestedAgain(placeChange(change, { sha: "new", text: SAME }, { old: OLD }), SAME)!;
  expect(SAME.split("\n").slice(at.start, at.end)).toEqual(["There are twelve seats.", "Each lasts a year."]);
  expect(at.words).toBe("There are fifteen seats. Each lasts a year.");
  expect(suggestedAgain(placeChange(change, { sha: "new", text: ELSEWHERE }, { old: OLD }), ELSEWHERE)).toBeNull();
});

describe("placeIdea", () => {
  const start = OLD.split("\n").indexOf("There are ten seats.");
  const idea: IdeaSummary = {
    ideaId: "i",
    anchor: { docId: "bylaws", sha: "old", start, end: start + 2 },
    title: "Seats",
    author: "Dev",
    at: "2027-01-01T00:00:00Z",
    resolvedAt: null,
    filed: null,
    earlierExcerpt: "There are ten seats.\nEach lasts a year.",
    changes: [change],
  };
  const lines = (text: string, got: ReturnType<typeof placeIdea>) => text.split("\n").slice(got.idea.anchor.start, got.idea.anchor.end);

  it("stands at its passage on today's text with its wording placed", () => {
    const got = placeIdea(idea, "bylaws", { sha: "new", text: ELSEWHERE }, { old: OLD });
    expect(got.idea.anchor.sha).toBe("new");
    expect(lines(ELSEWHERE, got)).toEqual(["There are ten seats.", "Each lasts a year."]);
    expect(got.idea.changes![0]!.baseSha).toBe("new");
  });

  it("stands at the passage as it reads now when that was changed", () => {
    const got = placeIdea(idea, "bylaws", { sha: "new", text: SAME }, { old: OLD });
    expect(got.placed?.state).toBe("changed");
    expect(got.idea.anchor.sha).toBe("new");
    expect(lines(SAME, got)).toEqual(["There are twelve seats.", "Each lasts a year."]);
  });

  it("keeps its old anchor when the passage has left the text or the earlier text is not at hand", () => {
    const gone = OLD.replace("There are ten seats.\nEach lasts a year.\n\n", "");
    expect(placeIdea(idea, "bylaws", { sha: "new", text: gone }, { old: OLD }).idea.anchor).toEqual(idea.anchor);
    expect(placeIdea(idea, "bylaws", { sha: "new", text: SAME }).idea.anchor).toEqual(idea.anchor);
  });
});
