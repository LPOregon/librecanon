import { describe, expect, it } from "vitest";
import { afterLine, bodyRange, placesOf, pluralWord, setUnitWords, strikeRange, unitWords } from "./sections";

const L = [
  "---",
  "title: T",
  "---",
  "# Doc",
  "",
  "## One",
  "",
  "Intro.",
  "",
  "### First",
  "",
  "Alpha.",
  "Beta.",
  "",
  "### Second",
  "",
  "## Two",
  "",
  "### Third",
  "",
  "Gamma.",
];
describe("placesOf", () => {
  it("lists headings after the front matter with their level", () => {
    expect(placesOf(L).map((p) => [p.line, p.level, p.text])).toEqual([
      [5, 2, "One"],
      [9, 3, "First"],
      [14, 3, "Second"],
      [16, 2, "Two"],
      [18, 3, "Third"],
    ]);
  });
});
describe("bodyRange", () => {
  it("is the wording under a heading up to the next heading, blank edges trimmed", () => {
    const p = placesOf(L);
    expect(bodyRange(L, p[0]!)).toEqual([7, 8]);
    expect(bodyRange(L, p[1]!)).toEqual([11, 13]);
  });
  it("is null for a heading with no wording of its own", () => {
    const p = placesOf(L);
    expect(bodyRange(L, p[2]!)).toBeNull();
    expect(bodyRange(L, p[3]!)).toBeNull();
  });
});
describe("afterLine", () => {
  it("follows a section, or a whole article with its sections, or the document", () => {
    const p = placesOf(L);
    expect(afterLine(L, p[1]!)).toBe(14);
    expect(afterLine(L, p[0]!)).toBe(16);
    expect(afterLine(L, p[4]!)).toBe(L.length);
    expect(afterLine(L, null)).toBe(L.length);
  });
});

describe("unitWords", () => {
  const plank = { level1: "Section", level2: "Plank", numbering: "arabic" as const, level2_marker: "Plank", item_markers: [] };
  it("takes the heading words from the document's structure, lower case", () => {
    expect(unitWords(plank)).toEqual({ top: "section", sub: "plank" });
  });
  it("reads article / section when the document has no structure", () => {
    expect(unitWords(undefined)).toEqual({ top: "article", sub: "section" });
    expect(unitWords("bylaws")).toEqual({ top: "article", sub: "section" });
  });
  it("falls back to the generic words when a set's documents disagree", () => {
    expect(setUnitWords([{ structure: plank }, { structure: plank }])).toEqual({ top: "section", sub: "plank" });
    expect(setUnitWords([{ structure: plank }, {}])).toEqual({ top: "article", sub: "section" });
  });
});

describe("strikeRange", () => {
  const lines = ["## One", "", "### 1.1", "a", "", "### 1.2", "b", "", "## Two", "c"];
  it("takes a heading with what is under it, up to the next of the same or a higher rank", () => {
    expect(strikeRange(lines, 2)).toEqual([2, 5]);
    expect(strikeRange(lines, 5)).toEqual([5, 8]);
    expect(strikeRange(lines, 0)).toEqual([0, 8]);
    expect(strikeRange(lines, 8)).toEqual([8, 10]);
  });
});

it("makes the plural of a document's own heading word", () => {
  expect(["policy", "article", "section", "plank", "rule", "class", "clause", "branch", "key", "Policy"].map(pluralWord)).toEqual([
    "policies",
    "articles",
    "sections",
    "planks",
    "rules",
    "classes",
    "clauses",
    "branches",
    "keys",
    "Policies",
  ]);
});
