import { describe, expect, it } from "vitest";
import { editorPreviewContext } from "./context";

const base = ["# Rules", "## One", "### First", "Alpha", "### Second", "Beta", "## Two", "### Third", "Gamma"];
describe("editorPreviewContext", () => {
  it("shows the containing section and parent article", () => {
    expect(editorPreviewContext(base, [3, 4])).toMatchObject({
      section: [[1, 4]],
      article: [[1, 6]],
      document: [[0, 9]],
      initial: "section",
      focusLine: 3,
      uncertain: false,
    });
  });
  it("includes crossed sections and article headings", () => {
    expect(editorPreviewContext(base, [5, 8]).section).toEqual([
      [1, 2],
      [4, 9],
    ]);
  });
  it("includes article introduction when an edit crosses a heading", () => {
    const lines = ["## One", "### First", "Alpha", "## Two", "Intro", "### Next", "Beta"];
    const result = editorPreviewContext(lines, [2, 5]);
    expect(result.section.some(([a, b]) => a <= 2 && b >= 5)).toBe(true);
  });
  it("includes a replaced section heading", () => {
    expect(editorPreviewContext(base, [4, 5]).section).toEqual([
      [1, 2],
      [4, 6],
    ]);
  });
  it("retains a boundary insertion and adjacent context", () => {
    expect(editorPreviewContext(base, [4, 4]).section).toEqual([[1, 6]]);
  });
  it("an exact range is certain even when the same sentence occurs twice", () => {
    expect(editorPreviewContext([...base, "Alpha"], [3, 4])).toMatchObject({ initial: "section", uncertain: false });
  });
  it("falls back to the document when the headings cannot place the change", () => {
    for (const [lines, range] of [
      [["plain"], [0, 1]],
      [
        ["## One", "Alpha"],
        [1, 2],
      ],
      [
        ["Alpha", "## One", "### First", "Beta"],
        [0, 1],
      ],
    ] as Array<[string[], [number, number]]>) {
      expect(editorPreviewContext(lines, range)).toMatchObject({ initial: "document", uncertain: true });
    }
  });
});
