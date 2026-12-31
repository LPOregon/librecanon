import { describe, expect, it } from "vitest";
import { unitsTouched } from "../citations";
import { editsOf } from "../merge/difflib";
import type { Edit } from "../merge/merge";
import { lineNow, passageEdits, type Place } from "./cited";
import { openingSeeds } from "./selection";
import type { SetSnapshot, SnapProposal } from "../snapshot";
import { spliceRange } from "./split";
import { struckRange } from "./workbench";

const base = [
  "## Article I",
  "### One",
  "a one",
  "",
  "### Two",
  "b one",
  "b two",
  "",
  "b three",
  "",
  "### Three",
  "c",
  "",
  "## Article II",
  "d",
];
const splice = (lines: string[], [i, j]: [number, number], rep: string[]) => [...lines.slice(0, i), ...rep, ...lines.slice(j)];

/** The headings a passage of `target` over `range` changes, with `typed` in it (null: nothing typed). */
const touched = (target: string[], range: [number, number], typed: string | null): number[][] => {
  const targetEdits = editsOf(base, target);
  const built = typed === null ? target : spliceRange(target, ...range, typed);
  const edits = passageEdits({
    base,
    edits: editsOf(base, built),
    targetEdits,
    place: { range, struck: struckRange(targetEdits, range, base) },
    others: [],
  });
  return unitsTouched(base, edits).map((u) => u.hits);
};

describe("passageEdits", () => {
  it("has what was typed in the passage, a paragraph or a heading added at its end included", () => {
    expect(touched(base, [5, 7], null)).toEqual([]);
    expect(touched(base, [5, 7], "New.")).toEqual([[4, 0]]);
    expect(touched(base, [8, 9], "b three\n\nMore.")).toEqual([[4, 0]]);
    expect(touched(base, [11, 12], "c\n\nMore.")).toEqual([[10, 0]]);
    expect(touched(base, [8, 9], "b three\n\n### New\n\nText.")).toEqual([[0]]);
  });
  it("has the target's own changes in it and none elsewhere", () => {
    const target = splice(splice(base, [11, 12], ["C"]), [2, 3], ["A", "A two"]);
    expect(touched(target, [2, 4], null)).toEqual([[1, 0]]);
    expect(touched(target, [12, 13], null)).toEqual([[10, 0]]);
    expect(touched(target, [6, 8], null)).toEqual([]);
    expect(touched(target, [6, 8], "New.")).toEqual([[4, 0]]);
  });
  it("counts nothing where the adopted wording was put back", () => {
    expect(touched(splice(base, [2, 3], ["A"]), [2, 3], "a one")).toEqual([]);
  });
  it("has the strike a proposal makes where the passage stands", () => {
    // It opens where the diff put the strike: from the blank line above.
    expect(touched(splice(base, [4, 10], []), [3, 3], null)).toEqual([[4, 0]]);
    expect(touched(splice(base, [6, 7], []), [5, 6], null)).toEqual([[4, 0]]);
    expect(touched(splice(base, [5, 6], []), [5, 6], null)).toEqual([[4, 0]]);
  });
  it("has the section a proposal adds, typed in or not, as a change to the article", () => {
    const target = splice(base, [10, 10], ["### New", "Text.", ""]);
    expect(touched(target, [10, 13], null)).toEqual([[0]]);
    expect(touched(target, [10, 13], "### New\nOther text.")).toEqual([[0]]);
  });
  it("has a new section going in, and nothing for one in an article the proposal adds", () => {
    expect(touched(base, [13, 13], "### New\n\nText.")).toEqual([[0]]);
    const target = splice(base, [13, 13], ["## Added", "x", ""]);
    expect(touched(target, [16, 16], "### New\n\nText.")).toEqual([]);
  });
});

describe("the passages a proposal opens on", () => {
  const opened = (targetEdits: Edit[]) => {
    const p = { id: "1", state: "open", edits: { d: targetEdits } } as unknown as SnapProposal;
    const set = {
      id: "s",
      config: { documents: [{ id: "d", title: "D" }] },
      documents: [{ id: "d", base: { sha: "x", text: base.join("\n") } }],
      proposals: [p],
    } as unknown as SetSnapshot;
    const places = openingSeeds(set, p, ["d"]).map(({ start, end }): Place => ({
      range: [start, end],
      struck: struckRange(targetEdits, [start, end], base),
    }));
    return places.map((place) => passageEdits({ base, edits: targetEdits, targetEdits, place, others: places.filter((x) => x !== place) }));
  };
  it.each<[string, Edit[]]>([
    [
      "a sentence struck, then the next section",
      [
        [8, 9, []],
        [9, 12, []],
      ],
    ],
    [
      "a sentence rewritten, then the next section struck",
      [
        [8, 9, ["B."]],
        [9, 12, []],
      ],
    ],
    [
      "a sentence struck in one section and the next section struck",
      [
        [2, 3, []],
        [3, 9, []],
      ],
    ],
    [
      "changes far apart",
      [
        [2, 3, ["A."]],
        [11, 12, ["C."]],
      ],
    ],
    [
      "a sentence rewritten and a section added",
      [
        [2, 3, ["A."]],
        [10, 10, ["### New", "Text.", ""]],
      ],
    ],
    ["a paragraph struck", [[7, 9, []]]],
    [
      "a sentence struck of two",
      [
        [5, 6, []],
        [14, 15, ["D."]],
      ],
    ],
  ])("have each change once: %s", (_, edits) => {
    expect(
      opened(edits)
        .flat()
        .sort((a, b) => a[0] - b[0]),
    ).toEqual(edits);
  });
  it("leave a removed strike out of the passage beside it", () => {
    const edits: Edit[] = [
      [8, 9, ["B."]],
      [9, 12, []],
    ];
    const struck: Place = { range: [9, 9], struck: [9, 12] };
    expect(passageEdits({ base, edits, targetEdits: edits, place: { range: [8, 9], struck: null }, others: [struck] })).toEqual([edits[0]]);
  });
});

describe("lineNow", () => {
  it("is the same line, past what goes in before it", () => {
    const edits: Edit[] = [[3, 3, ["(x) new;"]]];
    expect([2, 3, 4].map((n) => lineNow(edits, n))).toEqual([2, 4, 5]);
    expect(lineNow([[0, 2, []]], 5)).toBe(3);
  });
  it("is where a rewritten line's words went", () => {
    expect(
      lineNow(
        [
          [1, 1, ["x"]],
          [3, 4, ["y"]],
        ],
        3,
      ),
    ).toBe(4);
  });
});
