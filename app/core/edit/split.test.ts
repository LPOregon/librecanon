import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { splitlines } from "../merge/merge";
import { isShortItem, linesOfWording, normalizeBody, spliceRange, splitSentences, wordingOf } from "./split";
describe("splitSentences", () => {
  it("keeps an initial lowercase list marker with its sentence", () => {
    expect(splitSentences("a. Each delegate votes. The chair counts.")).toEqual(["a. Each delegate votes.", "The chair counts."]);
  });

  it("keeps Sec. and U.S. together (bylaws2md.py cases)", () => {
    expect(splitSentences("See Sec. 5. Meetings convene.")).toEqual(["See Sec. 5.", "Meetings convene."]);
    expect(splitSentences("U.S. members vote. Dues lapse.")).toEqual(["U.S. members vote.", "Dues lapse."]);
  });

  it("splits plain sentences", () => {
    expect(splitSentences("One two. Three four! Five?")).toEqual(["One two.", "Three four!", "Five?"]);
  });
});
describe("isShortItem (bylaws2md.py:106)", () => {
  it("keeps short ITEM lines whole", () => {
    expect(isShortItem("(a) First claim. Second claim.")).toBe(true);
    expect(isShortItem("1. Dues lapse. Members vote.")).toBe(true);
  });
  it("splits long ITEM lines", () => {
    expect(isShortItem(`(a) ${"x ".repeat(120)}`)).toBe(false);
    expect(isShortItem("Ordinary paragraph. Two sentences.")).toBe(false);
  });
  it("editor save keeps a short (a)-item unsplit", () => {
    expect(spliceRange(["Dues lapse."], 0, 1, "(a) First claim. Second claim.")).toEqual(["(a) First claim. Second claim."]);
  });
});

describe("spliceRange", () => {
  const base = ["## A", "", "Same.", "Same.", "Other.", "", "Tail one.", "Tail two."];
  it("replaces exactly the range, so a duplicated sentence is addressed by line, not by text", () => {
    expect(spliceRange(base, 3, 4, "Changed.")).toEqual(["## A", "", "Same.", "Changed.", "Other.", "", "Tail one.", "Tail two."]);
    expect(spliceRange(base, 2, 3, "Changed.")).toEqual(["## A", "", "Changed.", "Same.", "Other.", "", "Tail one.", "Tail two."]);
  });
  it("replaces a multi-paragraph range, blank line included, and re-splits sentences", () => {
    expect(spliceRange(base, 2, 8, "One two. Three four.\n\nFive six.")).toEqual(["## A", "", "One two.", "Three four.", "", "Five six."]);
  });
  it("inserts at a zero-width range, and a heading line is never split on its Sec. number", () => {
    expect(spliceRange(["Last."], 1, 1, "### Sec. 4. Foo bar\n\nBody one. Body two.")).toEqual([
      "Last.",
      "",
      "### Sec. 4. Foo bar",
      "",
      "Body one.",
      "Body two.",
    ]);
  });
  it("an insertion before a heading is followed by a blank line, and none is doubled where one already is", () => {
    expect(spliceRange(["Last.", "", "## Next"], 2, 2, "### New\n\nText.")).toEqual(["Last.", "", "### New", "", "Text.", "", "## Next"]);
    expect(spliceRange(["Last.", "", "", "## Next"], 2, 2, "New.")).toEqual(["Last.", "", "New.", "", "## Next"]);
  });
  it("an empty wording deletes the range", () => {
    expect(spliceRange(base, 4, 5, "")).toEqual(["## A", "", "Same.", "Same.", "", "Tail one.", "Tail two."]);
  });
});

describe("wordingOf", () => {
  it("flows sentence lines into paragraphs, keeps items and headings on their own line, and round-trips", () => {
    const lines = ["### Sec. 1", "", "One.", "Two.", "", "(a) Item one.", "", "Three.", "Four."];
    const w = wordingOf(lines, 0, lines.length);
    expect(w).toBe("### Sec. 1\n\nOne. Two.\n\n(a) Item one.\n\nThree. Four.");
    expect(linesOfWording(w)).toEqual(["### Sec. 1", "", "One.", "Two.", "", "(a) Item one.", "", "Three.", "Four."]);
  });
  it("a long item split by the importer round-trips, and an item after a sentence line stays on its own line", () => {
    const lines = ["Intro sentence.", "(a) First part of a long item.", "Second part follows.", "(b) Next item."];
    const w = wordingOf(lines, 0, lines.length);
    expect(w).toBe("Intro sentence.\n(a) First part of a long item. Second part follows.\n(b) Next item.");
    expect(linesOfWording(w)).toEqual(["Intro sentence.", "(a) First part of a long item. Second part follows.", "(b) Next item."]);
  });
  it("consecutive Markdown bullets and table rows stay separate lines and round-trip unchanged", () => {
    const lines = ["Intro.", "- One. Two.", "- Three.", "", "| a | b |", "|---|---|", "| 1 | 2 |", "> Quoted. Twice."];
    const w = wordingOf(lines, 0, lines.length);
    expect(w).toBe("Intro.\n- One. Two.\n- Three.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n> Quoted. Twice.");
    expect(linesOfWording(w)).toEqual(lines);
  });
  it("a partial range gives only that wording", () => {
    expect(wordingOf(["A one.", "A two.", "", "B one."], 1, 2)).toBe("A two.");
  });
});

describe("normalizeBody", () => {
  it("collapses double blanks and drops a leading blank", () => {
    expect(normalizeBody(["", "a", "", "", "b", ""])).toEqual(["a", "", "b"]);
  });
});

describe("wording round trip on the fixture texts", () => {
  // Untouched wording must rebuild to the same lines, or opening the editor and saving would invent a change.
  const at = (p: string): URL => new URL(`../../../texts/${p}`, import.meta.url);
  for (const dir of ["lp-national", "birthday-party"]) {
    for (const f of readdirSync(at(dir)).filter((n) => n.endsWith(".md"))) {
      it(`texts/${dir}/${f}`, () => {
        const lines = splitlines(readFileSync(at(`${dir}/${f}`), "utf8"));
        const from = lines.findIndex((l, i) => i > 0 && l.startsWith("## "));
        expect(spliceRange(lines, from, lines.length, wordingOf(lines, from, lines.length))).toEqual([
          ...lines.slice(0, from),
          ...linesOfWording(wordingOf(lines, from, lines.length)),
        ]);
        expect(linesOfWording(wordingOf(lines, from, lines.length))).toEqual(
          lines
            .slice(from)
            .reduce<string[]>((o, l) => (l === "" && o.at(-1) === "" ? o : [...o, l]), [])
            .filter((l, i, a) => !(l === "" && i === a.length - 1)),
        );
      });
    }
  }
});
