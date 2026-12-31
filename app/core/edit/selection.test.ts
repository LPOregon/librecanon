import type { Edit } from "../merge/difflib";
import { describe, expect, it } from "vitest";
import type { SetSnapshot, SnapProposal } from "../snapshot";
import { editsOf } from "../merge/difflib";
import { splitlines } from "../merge/merge";
import { effectiveText } from "./draft";
import { autoTitle } from "../autoTitle";
import { spliceRange, wordingOf } from "./split";
import {
  selectedParagraphRange,
  changedSeeds,
  editSeeds,
  refiledSeeds,
  ownTitled,
  refiledTitle,
  openingSeeds,
  mergeRanges,
  overlaps,
  proposalsTouching,
  touchesHunk,
  removalsOf,
  withoutChanges,
} from "./selection";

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
      { docId: "d", start: 3, end: 7, baseSha: "sha1" },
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
  it("a sentence added to a paragraph opens the whole of it; a paragraph of its own opens alone", () => {
    const added = prop("A", { d: [[4, 4, ["One and a half."]]] });
    expect(changedSeeds(set([added]), added, "d")).toEqual([{ docId: "d", start: 3, end: 7, baseSha: "sha1" }]);
    const alone = prop("A", { d: [[6, 6, ["", "Three and a half."]]] });
    expect(changedSeeds(set([alone]), alone, "d")).toEqual([{ docId: "d", start: 6, end: 8, baseSha: "sha1" }]);
  });
  it("edits in different paragraphs stay separate passages", () => {
    const p = prop("A", {
      d: [
        [3, 4, ["One a."]],
        [7, 8, ["Four a."]],
      ],
    });
    expect(changedSeeds(set([p]), p, "d")).toEqual([
      { docId: "d", start: 3, end: 6, baseSha: "sha1" },
      { docId: "d", start: 7, end: 8, baseSha: "sha1" },
    ]);
  });
  it("a deletion opens on the paragraph around the cut, never on nothing", () => {
    const p = prop("A", { d: [[4, 5, []]] });
    expect(changedSeeds(set([p]), p, "d")).toEqual([{ docId: "d", start: 3, end: 5, baseSha: "sha1" }]);
  });
  it("whole blocks struck open on the place they were, not on the neighbour, and saving that unchanged changes nothing", () => {
    const text = "# T\n## A\n### One\nKept.\n\n### Two\nGone.\nAlso gone.\n\n### Three\nAfter.\n";
    const doc = { id: "d", base: { sha: "sha1", text } };
    // A whole section, one whole paragraph, and a range that starts on the blank line before a heading.
    const cuts: [number, number][] = [
      [5, 9],
      [6, 8],
      [4, 8],
    ];
    for (const [s, e] of cuts) {
      const p = prop("A", { d: [[s, e, []]] });
      const whole = { id: "s", config: {}, editions: [], proposals: [p], documents: [doc] } as unknown as SetSnapshot;
      const [seed] = changedSeeds(whole, p, "d");
      expect([seed!.start, seed!.end]).toEqual([s, s]);
      const lines = splitlines(effectiveText(whole, p, "d"));
      const resaved = spliceRange(lines, seed!.start, seed!.end, wordingOf(lines, seed!.start, seed!.end));
      expect(editsOf(splitlines(text), resaved)).toEqual(editsOf(splitlines(text), lines));
    }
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

describe("changedSeeds base text", () => {
  it("is not picked by which array of edits was passed", () => {
    // The parent sets "Two." off as its own paragraph: against that text the cut is a whole block, against the adopted one it is not.
    const up = prop("P", { d: [[4, 4, [""]]] });
    const p = { ...prop("P.1", { d: [[4, 5, []]] }), parentId: "P" };
    const s = set([up, p]);
    expect(changedSeeds(s, p, "d", () => true, [...p.edits["d"]!] as never)).toEqual(changedSeeds(s, p, "d"));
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
  it("keeps a sentence only its parent struck, next to the one the amendment changed", () => {
    expect(seeds([[4, 5, []]], [[3, 5, ["One b."]]])).toEqual([{ start: 3, end: 6, text: "One b. Two. Three." }]);
  });
  it("opens a deletion's paragraph without the struck sentence", () => {
    expect(seeds([[7, 8, ["Four p."]]], [[4, 5, []]])).toEqual([{ start: 3, end: 6, text: "One. Three." }]);
  });
});

describe("editSeeds", () => {
  // The amendment was written when its parent said "One p."; the parent now says "One q.", below a section it added.
  const written = TEXT.replace("One.", "One p.");
  const seeds = (own: NonNullable<NonNullable<SnapProposal["behind"]>["written"]>[string]["edits"]) => {
    const up = prop("P", {
      d: [
        [1, 1, ["## Z", "", "Intro."]],
        [3, 4, ["One q."]],
      ],
    });
    const p: SnapProposal = {
      ...prop("P.1", { d: [] }),
      parentId: "P",
      behind: { onto: "P", result: "conflict", written: { d: { base: written, edits: own } } },
    };
    return editSeeds(set([up, p]), p, "d").map(({ start, end, text }) => ({ start, end, text }));
  };

  it("opens an amendment in conflict on the paragraph it changed, as its parent words it now, with its own words typed in", () => {
    expect(seeds([[3, 4, ["One mine."]]])).toEqual([{ start: 6, end: 9, text: "One mine. Two. Three." }]);
  });
  it("keeps the parent's new words where its own change stands apart from them", () => {
    expect(seeds([[5, 6, ["Three mine."]]])).toEqual([{ start: 6, end: 9, text: "One q. Two. Three mine." }]);
  });
});

describe("withoutChanges", () => {
  const before = ["One.", "", "Two.", "", "Three."];
  const text = ["One, changed.", "", "Two.", "", "Three, changed."];
  it("gives back a changed range as it stood, leaving the other change alone", () => {
    expect(withoutChanges(before, text, [0, 1])).toEqual(["One."]);
    expect(withoutChanges(before, text, [4, 5])).toEqual(["Three."]);
  });
  it("puts struck lines back at the point they left", () => {
    const cut = ["One.", "", "Three."];
    const at = editsOf(before, cut)[0]![0];
    expect(withoutChanges(before, cut, [at, at])).toEqual(before.slice(at, at + 2));
  });
  it("is null where the proposal changes nothing", () => {
    expect(withoutChanges(before, text, [2, 3])).toBeNull();
  });
});

describe("Remove this change on a two-change proposal", () => {
  it("has to take the change out of the text: dropping its passage alone leaves nothing to save", () => {
    const p = prop("A", {
      d: [
        [3, 4, ["One, changed."]],
        [7, 8, ["Four, changed."]],
      ],
    });
    const s = set([p]);
    const [first, second] = editSeeds(s, p, "d");
    const own = effectiveText(s, p, "d");
    const lines = splitlines(own);
    // The passage left in the window still holds the proposal's own words, so splicing it changes nothing.
    expect(spliceRange(lines, second!.start, second!.end, wordingOf(lines, second!.start, second!.end))).toEqual(lines);
    const back = withoutChanges(splitlines(TEXT), lines, [first!.start, first!.end])!;
    const left = [...lines.slice(0, first!.start), ...back, ...lines.slice(first!.end)];
    expect(editsOf(splitlines(TEXT), left)).toEqual([[7, 8, ["Four, changed."]]]);
  });

  it("takes the proposal's change out only under a passage the editor opened on", () => {
    const p = prop("A", {
      d: [
        [3, 4, ["One, changed."]],
        [7, 8, ["Four, changed."]],
      ],
    });
    const s = set([p]);
    const [first, second] = editSeeds(s, p, "d");
    const own = splitlines(effectiveText(s, p, "d"));
    const before = splitlines(TEXT);
    // Added with "Add another change": removing it drops what was typed there, and the proposal's own change stays.
    expect(removalsOf(before, own, [first!], second!)).toEqual([]);
    expect(removalsOf(before, own, [first!, second!], second!).map((r) => [r.seed.start, r.seed.end])).toEqual([
      [second!.start, second!.end],
    ]);
  });
});

describe("ownTitled", () => {
  it("names a proposal's documents in the set's order, whatever order its edits are kept in", () => {
    const text = "## 1. A\n\nOne.\n";
    const documents = ["first", "second"].map((id) => ({ id, base: { sha: id, text } }));
    const p = { id: "1", edits: { second: [[2, 3, ["Two."]]], first: [[2, 3, ["Three."]]] } } as unknown as SnapProposal;
    const set = { documents, config: { documents: [{ id: "first" }, { id: "second" }] }, proposals: [p] } as unknown as SetSnapshot;
    expect(ownTitled(set, p).map((d) => d.text)).toEqual(["## 1. A\n\nThree.\n", "## 1. A\n\nTwo.\n"]);
  });
});

describe("refiledTitle", () => {
  const whole = {
    id: "s",
    config: {},
    proposals: [] as SnapProposal[],
    documents: [{ id: "d", base: { sha: "sha1", text: TEXT } }],
  };
  const of = (title: string): string => {
    const up = prop("P", { d: [[3, 4, ["One p."]]] });
    const p = {
      ...prop("P.1", {
        d: [
          [3, 4, ["One p."]],
          [7, 8, ["Five."]],
        ],
      }),
      parentId: "P",
      title,
    };
    return refiledTitle({ ...whole, proposals: [up, p] } as unknown as SetSnapshot, p);
  };

  it("drops a title the app made, so the new proposal is named for its own wording", () => {
    expect(of("Amendment to #P: 2.5")).toBe("");
    expect(of("Amendment to #P")).toBe("");
    const parents = TEXT.replace("One.", "One p.");
    const auto = autoTitle([{ structure: undefined, base: parents, text: parents.replace("Four.", "Five.") }]);
    expect(auto).toContain("“Five”");
    expect(of(auto)).toBe("");
  });
  it("keeps the author's own title", () => {
    expect(of("Count to five")).toBe("Count to five");
  });
  it("still knows its own title where the parent has moved on since it was made", () => {
    const base = TEXT.replace("One.", "One p.");
    const auto = autoTitle([{ structure: undefined, base, text: base.replace("Four.", "Five.") }]);
    const up = prop("P", { d: [[3, 4, ["One, reworded."]]] });
    const p = {
      ...prop("P.1", { d: [] }),
      parentId: "P",
      title: auto,
      behind: { onto: "P", result: "conflict" as const, written: { d: { base, edits: [[7, 8, ["Five."]] as Edit] } } },
    };
    expect(refiledTitle({ ...whole, proposals: [up, p] } as unknown as SetSnapshot, p)).toBe("");
  });
});

describe("openingSeeds", () => {
  it("opens an amendment already in its parent on the passage it addressed, not on the parent's other changes", () => {
    const up = prop("P", {
      d: [
        [3, 4, ["One p."]],
        [7, 8, ["Four p."]],
      ],
    });
    const behind = (edits: Array<[number, number, string[]]>) => ({
      onto: "P",
      result: "empty" as const,
      included: { d: { base: TEXT.replace("One.", "One p."), edits } },
    });
    const on = (edits: Array<[number, number, string[]]>) => {
      const p = { ...prop("P.1", up.edits), parentId: "P", behind: behind(edits) };
      return openingSeeds(set([up, p]), p, []).map(({ start, end }) => [start, end]);
    };
    expect(on([[7, 8, ["Four p."]]])).toEqual([[7, 8]]);
    // Lines it added, which the parent now holds: the passage takes them in rather than opening beside them.
    const added = { ...prop("P", { d: [[4, 4, ["New."]]] }) };
    const p = {
      ...prop("P.1", added.edits),
      parentId: "P",
      behind: {
        onto: "P",
        result: "empty" as const,
        included: { d: { base: TEXT, edits: [[4, 4, ["New."]]] as Array<[number, number, string[]]> } },
      },
    };
    expect(openingSeeds(set([added, p]), p, []).map(({ start, end, text }) => [start, end, text])).toEqual([[4, 5, undefined]]);
  });

  it("opens a document of an amendment in conflict that its parent already holds on the passage, without typing its lines in again", () => {
    const added: Array<[number, number, string[]]> = [[4, 4, ["New."]]];
    const up = prop("P", { d: added });
    const p: SnapProposal = {
      ...prop("P.1", { d: [] }),
      parentId: "P",
      behind: { onto: "P", result: "conflict", written: { d: { base: TEXT, edits: added } } },
    };
    expect(editSeeds(set([up, p]), p, "d").map(({ start, end, text }) => [start, end, text])).toEqual([[4, 5, undefined]]);
  });

  it("opens an amendment already in its parent on the parent's changed passage, not on nothing", () => {
    const up = prop("P", { d: [[3, 4, ["One p."]]] });
    const p = { ...prop("P.1", { d: [[3, 4, ["One p."]]] }), parentId: "P", behind: { onto: "P", result: "empty" as const } };
    expect(openingSeeds(set([up, p]), p, []).map(({ start, end }) => [start, end])).toEqual([[3, 6]]);
  });
});
