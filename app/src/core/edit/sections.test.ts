import { describe, expect, it } from "vitest";
import { afterLine, bodyRange, placesOf } from "./sections";

const L = ["---", "title: T", "---", "# Doc", "", "## One", "", "Intro.", "", "### First", "", "Alpha.", "Beta.", "", "### Second", "", "## Two", "", "### Third", "", "Gamma."];
describe("placesOf", () => {
  it("lists headings after the front matter with their level", () => {
    expect(placesOf(L).map((p) => [p.line, p.level, p.text])).toEqual([[5, 2, "One"], [9, 3, "First"], [14, 3, "Second"], [16, 2, "Two"], [18, 3, "Third"]]);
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
