import { describe, expect, it } from "vitest";
import { blocksOf, paragraphAt, shownUnits, textBlocks, tocOf, touchedHeadings } from "./outline";

const DOC = [
  "---",
  "title: T",
  "---",
  "",
  "# Bylaws",
  "",
  "## Article I – Name",
  "",
  "The name is X.",
  "",
  "## Article II – Members",
  "",
  "### Sec. 1. Classes",
  "",
  "There are two classes.",
  "Each has dues.",
  "",
  "Second paragraph.",
  "",
  "### Sec. 2. Eligibility",
  "",
  "#### Not a heading",
];

describe("textBlocks", () => {
  it("skips front matter and the title, groups lines into paragraphs, keeps each source line", () => {
    expect(textBlocks(DOC)).toEqual([
      { kind: "heading", level: 2, text: "Article I – Name", line: 6 },
      { kind: "para", start: 8, lines: ["The name is X."] },
      { kind: "heading", level: 2, text: "Article II – Members", line: 10 },
      { kind: "heading", level: 3, text: "Sec. 1. Classes", line: 12 },
      { kind: "para", start: 14, lines: ["There are two classes.", "Each has dues."] },
      { kind: "para", start: 17, lines: ["Second paragraph."] },
      { kind: "heading", level: 3, text: "Sec. 2. Eligibility", line: 19 },
      { kind: "para", start: 21, lines: ["#### Not a heading"] },
    ]);
  });
  it("a heading ends a paragraph even without a blank line", () => {
    expect(textBlocks(["One.", "## A", "Two."])).toEqual([
      { kind: "para", start: 0, lines: ["One."] },
      { kind: "heading", level: 2, text: "A", line: 1 },
      { kind: "para", start: 2, lines: ["Two."] },
    ]);
  });
  it("a list item starts a paragraph, and the sentences the importer split off a long item stay with it", () => {
    expect(blocksOf(["(a) First sentence.", "Second sentence.", "", "(b) Next.", "1. Numbered."], 0, 5)).toEqual([
      { kind: "para", start: 0, lines: ["(a) First sentence.", "Second sentence."] },
      { kind: "para", start: 3, lines: ["(b) Next."] },
      { kind: "para", start: 4, lines: ["1. Numbered."] },
    ]);
  });
  it("paragraphAt finds the whole paragraph from any of its lines, and nothing for a blank or a heading", () => {
    expect(paragraphAt(DOC, 15)).toEqual([14, 16]);
    expect(paragraphAt(DOC, 14)).toEqual([14, 16]);
    expect(paragraphAt(DOC, 16)).toBeNull();
    expect(paragraphAt(DOC, 12)).toBeNull();
  });
});

describe("tocOf", () => {
  it("nests sections under their article", () => {
    expect(tocOf(textBlocks(DOC))).toEqual([
      { line: 6, text: "Article I – Name", sections: [] },
      {
        line: 10,
        text: "Article II – Members",
        sections: [
          { line: 12, text: "Sec. 1. Classes" },
          { line: 19, text: "Sec. 2. Eligibility" },
        ],
      },
    ]);
  });
  it("a section before any article is an entry of its own", () => {
    expect(tocOf(textBlocks(["### Preamble", "Text.", "## Article I"]))).toEqual([
      { line: 0, text: "Preamble", sections: [] },
      { line: 2, text: "Article I", sections: [] },
    ]);
  });
});

describe("touchedHeadings", () => {
  it("files each proposal under the nearest heading above its edit, once, in the order given", () => {
    const m = touchedHeadings(DOC, [
      [
        "7",
        [
          [14, 15, ["x"]],
          [15, 16, ["y"]],
        ],
      ],
      [
        "2",
        [
          [8, 9, ["z"]],
          [17, 18, ["w"]],
        ],
      ],
    ]);
    expect([...m.entries()].sort((a, b) => a[0] - b[0])).toEqual([
      [6, ["2"]],
      [12, ["7", "2"]],
    ]);
  });
  it("two headings with the same words stay apart", () => {
    const lines = ["## A", "### Sec. 2. Eligibility", "one", "## B", "### Sec. 2. Eligibility", "two"];
    const m = touchedHeadings(lines, [["9", [[5, 6, ["x"]]]]]);
    expect([...m.entries()]).toEqual([[4, ["9"]]]);
  });
  it("an edit entirely above the first heading is not filed under it", () => {
    expect(touchedHeadings(["Intro.", "## A", "Text."], [["1", [[0, 1, ["x"]]]]]).size).toBe(0);
  });
  it("replacing the first heading is filed under that heading", () => {
    expect([...touchedHeadings(["## A", "Text."], [["3", [[0, 1, ["## B"]]]]])]).toEqual([[0, ["3"]]]);
  });
  it("deleting a section including its heading is not filed under the preceding section", () => {
    const lines = ["## A", "### Section 1", "one", "### Section 2", "two"];
    expect([...touchedHeadings(lines, [["10", [[3, 5, []]]]])]).toEqual([[3, ["10"]]]);
  });
  it("a replacement crossing sections marks each one, but excludes a heading at its end", () => {
    const lines = ["## A", "### Section 1", "one", "### Section 2", "two", "### Section 3", "three"];
    expect([...touchedHeadings(lines, [["5", [[2, 5, ["new"]]]]])]).toEqual([
      [1, ["5"]],
      [3, ["5"]],
    ]);
  });
  it("insertions use the heading strictly before the boundary, including at EOF", () => {
    const lines = ["## A", "one", "## B", "two"];
    expect([
      ...touchedHeadings(lines, [
        ["1", [[2, 2, ["added"]]]],
        ["2", [[4, 4, ["last"]]]],
        ["3", [[0, 0, ["intro"]]]],
      ]),
    ]).toEqual([
      [0, ["1"]],
      [2, ["2"]],
    ]);
  });
  it("a range starting above the first heading still marks headings it replaces", () => {
    const lines = ["Intro.", "## A", "Text.", "## B"];
    expect([...touchedHeadings(lines, [["6", [[0, 3, []]]]])]).toEqual([[1, ["6"]]]);
  });
});

describe("shownUnits", () => {
  const blocks = [
    { kind: "heading", level: 2, text: "A", line: 1 },
    { kind: "para", start: 3, lines: ["x", "y"] },
    { kind: "para", start: 6, lines: ["z"] },
    { kind: "para", start: 8, lines: ["w"] },
  ] as import("./outline").TextBlock[];
  it("covers the blocks a change overlaps and merges changes that share one", () => {
    expect(
      shownUnits(blocks, [
        { baseStart: 3, baseEnd: 4 },
        { baseStart: 4, baseEnd: 5 },
        { baseStart: 8, baseEnd: 9 },
      ]),
    ).toEqual([
      { first: 1, last: 1, lo: 3, hi: 5, hunks: [0, 1] },
      { first: 3, last: 3, lo: 8, hi: 9, hunks: [2] },
    ]);
  });
  it("a change spanning blocks takes them all; an insertion past the end sticks to the last block", () => {
    expect(shownUnits(blocks, [{ baseStart: 4, baseEnd: 7 }])[0]).toMatchObject({ first: 1, last: 2 });
    expect(shownUnits(blocks, [{ baseStart: 20, baseEnd: 20 }])[0]).toMatchObject({ first: 3, last: 3 });
  });
  it("a changed heading and a change in the paragraph under it are one unit", () => {
    expect(
      shownUnits(blocks, [
        { baseStart: 1, baseEnd: 2 },
        { baseStart: 3, baseEnd: 4 },
      ]),
    ).toEqual([{ first: 0, last: 1, lo: 1, hi: 5, hunks: [0, 1] }]);
  });
  it("an insertion in the gap before a heading closes the block before it, not the heading", () => {
    const two = [...blocks, { kind: "heading", level: 2, text: "B", line: 11 }] as import("./outline").TextBlock[];
    expect(shownUnits(two, [{ baseStart: 10, baseEnd: 10 }])).toEqual([{ first: 3, last: 3, lo: 8, hi: 11, hunks: [0] }]);
    // Right against the heading there is no line of its own to take: it stays with the heading.
    expect(shownUnits(two, [{ baseStart: 11, baseEnd: 11 }])[0]).toMatchObject({ first: 4 });
  });
  it("words added where a strike ends are in its unit, with a block that starts there", () => {
    const hunk = (baseEnd: number) =>
      ({ baseStart: 3, baseEnd, segments: [{ base: [3, baseEnd] }, { base: [baseEnd, baseEnd] }] }) as const;
    expect(shownUnits(blocks, [hunk(5)])).toEqual([{ first: 1, last: 1, lo: 3, hi: 6, hunks: [0] }]);
    expect(shownUnits(blocks, [hunk(8)])).toEqual([{ first: 1, last: 3, lo: 3, hi: 9, hunks: [0] }]);
  });
});

it("starts a block at each Markdown bullet, quote and table row", () => {
  const lines = ["The Party may:", "- run candidates", "* draft law", "> quoted", "| a | b |"];
  expect(textBlocks(lines).map((b) => b.kind === "para" && b.lines)).toEqual(lines.map((l) => [l]));
});
