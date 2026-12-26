import { describe, expect, it } from "vitest";
import type { SetSnapshot, SnapProposal } from "../snapshot";
import { selectedParagraphRange, changedSeeds, refiledSeeds, mergeRanges, overlaps, proposalsTouching, touchesHunk } from "./selection";

const TEXT = "# T\n## A\n### S\nOne.\nTwo.\nThree.\n\nFour.\n";
const prop = (id: string, edits: SnapProposal["edits"], state = "open"): SnapProposal =>
  ({ id, number: 1, title: id, state, edits }) as unknown as SnapProposal;
const set = (proposals: SnapProposal[]): SetSnapshot =>
  ({ id: "s", config: {}, editions: [], proposals, documents: [{ id: "d", base: { sha: "sha1", text: TEXT } }] }) as unknown as SetSnapshot;

describe("overlaps", () => {
  it("a replacement overlaps when it shares a line; an insertion only strictly inside", () => {
    expect(overlaps([3, 4, ["x"]], 3, 5)).toBe(true);
    expect(overlaps([3, 4, ["x"]], 4, 6)).toBe(false);
    expect(overlaps([4, 4, ["x"]], 3, 5)).toBe(true);
    expect(overlaps([3, 3, ["x"]], 3, 5)).toBe(false);
  });
});

describe("touchesHunk", () => {
  it("an insertion at the hunk's own edge belongs to it, unlike a selection's edge", () => {
    expect(touchesHunk([5, 5, ["x"]], { start: 5, end: 5 })).toBe(true);
    expect(touchesHunk([5, 5, ["x"]], { start: 3, end: 5 })).toBe(true);
    expect(touchesHunk([3, 4, ["x"]], { start: 4, end: 6 })).toBe(false);
    expect(overlaps([5, 5, ["x"]], 3, 5)).toBe(false);
  });
});

describe("selectedParagraphRange", () => {
  it("spans from the first paragraph's start to the last paragraph's end", () => {
    expect(
      selectedParagraphRange({
        paras: [
          [3, 6],
          [7, 8],
        ],
        hunks: [],
      }),
    ).toEqual([3, 8]);
    expect(selectedParagraphRange({ paras: [], hunks: [] })).toBeNull();
  });
});

describe("proposalsTouching", () => {
  it("lists only open proposals whose edits overlap the lines, in order", () => {
    const a = prop("A", { d: [[3, 4, ["x"]]] });
    const b = prop("B", { d: [[7, 8, ["y"]]] });
    const c = prop("C", { d: [[3, 4, ["z"]]] }, "withdrawn");
    const d = prop("D", { d: [[4, 5, ["w"]]] });
    expect(proposalsTouching(set([a, b, c, d]), "d", 3, 6).map((p) => p.id)).toEqual(["A", "D"]);
    expect(proposalsTouching(set([a, b, c, d]), "d", 0, 2)).toEqual([]);
  });
});

describe("mergeRanges", () => {
  it("merges overlapping and touching ranges", () => {
    expect(
      mergeRanges([
        [5, 6],
        [1, 2],
        [2, 3],
      ]),
    ).toEqual([
      [1, 3],
      [5, 6],
    ]);
  });
});

describe("changedSeeds", () => {
  it("places each edit in the proposal's own text, after earlier edits moved the lines", () => {
    const p = prop("A", {
      d: [
        [3, 4, ["One a.", "One b."]],
        [7, 8, ["Four."]],
      ],
    });
    expect(changedSeeds(set([p]), p, "d")).toEqual([
      { docId: "d", start: 3, end: 5, baseSha: "sha1" },
      { docId: "d", start: 8, end: 9, baseSha: "sha1" },
    ]);
  });
  it("two edits in one paragraph open as one passage, so the paragraph is never written twice", () => {
    // Lines 3-5 are one paragraph: two textareas for it would each be filled with the whole wording.
    const p = prop("A", {
      d: [
        [3, 4, ["One a."]],
        [5, 6, ["Three a."]],
      ],
    });
    expect(changedSeeds(set([p]), p, "d")).toEqual([{ docId: "d", start: 3, end: 6, baseSha: "sha1" }]);
  });
  it("edits in different paragraphs stay separate passages", () => {
    const p = prop("A", {
      d: [
        [3, 4, ["One a."]],
        [7, 8, ["Four a."]],
      ],
    });
    expect(changedSeeds(set([p]), p, "d")).toEqual([
      { docId: "d", start: 3, end: 4, baseSha: "sha1" },
      { docId: "d", start: 7, end: 8, baseSha: "sha1" },
    ]);
  });
  it("a deletion opens on the paragraph around the cut, never on nothing", () => {
    const p = prop("A", { d: [[4, 5, []]] });
    expect(changedSeeds(set([p]), p, "d")).toEqual([{ docId: "d", start: 3, end: 5, baseSha: "sha1" }]);
  });
  it("keeps only the edits asked for", () => {
    const p = prop("A", {
      d: [
        [3, 4, ["x"]],
        [7, 8, ["y"]],
      ],
    });
    expect(changedSeeds(set([p]), p, "d", (e) => e[0] === 7)).toEqual([{ docId: "d", start: 7, end: 8, baseSha: "sha1" }]);
  });
  it("uses parent-relative edit positions when the parent inserted a line", () => {
    const p = prop("child", {
      d: [
        [3, 4, ["Inserted.", "One."]],
        [7, 8, ["Changed."]],
      ],
    });
    const relative: [number, number, string[]][] = [[8, 9, ["Changed."]]];
    expect(changedSeeds(set([p]), p, "d", () => true, relative)).toEqual([{ docId: "d", start: 8, end: 9, baseSha: "sha1" }]);
  });
});

describe("refiledSeeds", () => {
  // The amendment's edits are against the adopted text, its parent's changes among them.
  const seeds = (parent: SnapProposal["edits"]["d"], own: SnapProposal["edits"]["d"]) => {
    const up = prop("P", { d: parent! });
    const p = { ...prop("P.1", { d: own! }), parentId: "P" };
    return refiledSeeds(set([up, p]), p, "d").map(({ start, end, text }) => ({ start, end, text }));
  };

  it("takes the amendment's own change and leaves its parent's behind", () => {
    const parent: [number, number, string[]] = [3, 4, ["One p."]];
    expect(seeds([parent], [parent, [7, 8, ["Four a."]]])).toEqual([{ start: 7, end: 8, text: "Four a." }]);
  });
  it("carries the parent's words that a change was built on, over the whole adopted paragraph", () => {
    expect(seeds([[3, 4, ["One p."]]], [[3, 4, ["One p, more."]]])).toEqual([{ start: 3, end: 6, text: "One p, more. Two. Three." }]);
  });
  it("keeps a new section an insertion", () => {
    const [seed, ...rest] = seeds([[3, 4, ["One p."]]], [[8, 8, ["", "### New", "Body."]]]);
    expect(rest).toEqual([]);
    expect(seed).toMatchObject({ start: 8, end: 8 });
    expect(seed!.text).toBe("### New\nBody.");
  });
  it("keeps a sentence in its paragraph when a section went in with it", () => {
    const own: [number, number, string[]] = [8, 8, ["Four b.", "", "### New", "Body."]];
    expect(seeds([], [own])).toEqual([{ start: 7, end: 8, text: "Four. Four b.\n\n### New\nBody." }]);
    expect(seeds([], [[3, 3, ["### New", "Body.", "", "Zero."]]])).toEqual([
      { start: 3, end: 6, text: "### New\nBody.\n\nZero. One. Two. Three." },
    ]);
  });
  it("opens a deletion's paragraph without the struck sentence", () => {
    expect(seeds([[7, 8, ["Four p."]]], [[4, 5, []]])).toEqual([{ start: 3, end: 6, text: "One. Three." }]);
  });
});
