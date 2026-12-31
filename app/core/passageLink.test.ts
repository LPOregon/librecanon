import { describe, expect, it } from "vitest";
import { textBlocks } from "./outline";
import { LINK_PLACE, lineOfLink, linkPlace } from "./passageLink";

const doc = (text: string) => textBlocks(text.split("\n"));
const RULES = doc(
  "# Rules\n\n## 1. Living Here\n\n### 1.1 Quiet\n\nA.\n\n### 1.2 Pets\n\nB.\n\n## 2. Shared Places\n\n### 2.1 Bikes\n\nC.\n",
);
const structure = { level1: "chapter", level2: "rule", level2_marker: "N ", numbering: "decimal" } as unknown as Parameters<
  typeof linkPlace
>[1];
const place = (line: number) => linkPlace(RULES, structure, line)!;

describe("linkPlace", () => {
  it("names a heading by its words, under those of the heading above, and gives nothing for another line", () => {
    expect(place(14)).toMatch(/bikes$/);
    expect(place(14)).toMatch(LINK_PLACE);
    expect(place(8)).not.toBe(place(4));
    expect(linkPlace(RULES, structure, 6)).toBeUndefined();
  });
});

it("keeps the place of a very long heading short enough to be read back, and finds it by that", () => {
  const long = doc(`## ${"Très long 𝒳 ".repeat(60)}\n\n### ${"Words ".repeat(90)}\n\nA.\n`);
  const at = linkPlace(long, undefined, 2)!;
  expect(at).toMatch(LINK_PLACE);
  expect(decodeURIComponent(encodeURIComponent(at))).toBe(at);
  expect(lineOfLink(long, undefined, { line: 0, at })).toBe(2);
});

describe("lineOfLink", () => {
  it("opens the same section after a section was added above it", () => {
    const later = doc(
      "# Rules\n\n## 1. Living Here\n\n### 1.1 Quiet\n\nA.\n\n### 1.2 Smoke\n\nNew.\n\n### 1.3 Pets\n\nB.\n\n## 2. Shared Places\n\n### 2.1 Bikes\n\nC.\n",
    );
    expect(lineOfLink(later, structure, { line: 8, at: place(8) })).toBe(12);
    expect(lineOfLink(later, structure, { line: 14, at: place(14) })).toBe(18);
    expect(lineOfLink(RULES, structure, { line: 8, at: place(8) })).toBe(8);
  });
  it("says so when the section is gone, renamed, or the address names none", () => {
    const later = doc("# Rules\n\n## 1. Living Here\n\n### 1.1 Quiet\n\nA.\n\n### 1.2 Animals\n\nB.\n");
    expect(lineOfLink(later, structure, { line: 8, at: place(8) })).toBeNull();
    expect(lineOfLink(RULES, structure, { line: 8, at: "constructor" })).toBeNull();
    expect(lineOfLink(RULES, structure, { line: 999, at: "" })).toBeNull();
  });
  it("does not guess between two sections of one name, but keeps the line that is one of them", () => {
    const twice = doc("## Board\n\n### Quorum\n\nA.\n\n### Quorum\n\nB.\n\n## Members\n\n### Quorum\n\nC.\n");
    const at = linkPlace(twice, undefined, 2)!;
    expect(lineOfLink(twice, undefined, { line: 6, at })).toBe(6);
    expect(lineOfLink(twice, undefined, { line: 3, at })).toBeNull();
    expect(lineOfLink(twice, undefined, { line: 3, at: linkPlace(twice, undefined, 12)! })).toBe(12);
  });
});
