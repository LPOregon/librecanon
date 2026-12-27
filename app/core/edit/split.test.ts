import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { splitlines } from "../merge/merge";
import { paragraphsOf, sentenceDiff } from "../redline";
import { flowed, hitContext, isShortItem, linesOfWording, normalizeBody, spliceRange, splitSentences, wordingOf } from "./split";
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
  it("keeps the blank line an inserted section brought with it when its wording is replaced", () => {
    const withNew = ["A.", "", "### Sec. 6", "", "Three.", "", "## Next"];
    expect(spliceRange(withNew, 1, 5, "### Sec. 6\n\nFour.")).toEqual(["A.", "", "### Sec. 6", "", "Four.", "", "## Next"]);
    expect(spliceRange(withNew, 2, 6, "### Sec. 6\n\nFour.")).toEqual(["A.", "", "### Sec. 6", "", "Four.", "", "## Next"]);
  });
  it("strikes a section with empty wording without leaving two blank lines, a blank first line or a blank last line", () => {
    const base = ["# T", "", "A.", "", "### Sec. 2", "", "B.", "", "### Sec. 3", "", "C."];
    expect(spliceRange(base, 4, 7, "")).toEqual(["# T", "", "A.", "", "### Sec. 3", "", "C."]);
    expect(spliceRange(base, 8, 11, "")).toEqual(["# T", "", "A.", "", "### Sec. 2", "", "B."]);
    expect(spliceRange(base, 0, 3, "")).toEqual(["### Sec. 2", "", "B.", "", "### Sec. 3", "", "C."]);
  });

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
  it("a pasted typographic bullet keeps its own line, like a Markdown one", () => {
    const lines = linesOfWording("Costs:\n• Venue deposit. It is due in May.\n• Printing");
    expect(lines).toEqual(["Costs:", "• Venue deposit. It is due in May.", "• Printing"]);
    expect(wordingOf(lines, 0, lines.length)).toBe("Costs:\n• Venue deposit. It is due in May.\n• Printing");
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

describe("hitContext", () => {
  const text = "Any member who is absent from three regular meetings in a row without leave of the Committee loses the seat held on it.";
  it("never starts or stops inside a word", () => {
    const at = text.indexOf("leave");
    const { lead, tail } = hitContext(text, at, 5, 8, 10);
    expect(text.slice(lead, at)).toBe("without ");
    expect(text.slice(at + 5, tail)).toBe(" of the");
  });
  it("shows a hit inside one long unbroken token with no context", () => {
    const token = "x".repeat(200);
    expect(hitContext(token, 100, 5)).toEqual({ lead: 100, tail: 105 });
  });
  it("starts at zero for a hit at the start", () => {
    expect(hitContext("quorum is present", 0, 6, 36, 4).lead).toBe(0);
  });
  it("keeps the whole text when it is shorter than the context", () => {
    expect(hitContext("A short one.", 2, 5)).toEqual({ lead: 0, tail: 12 });
  });
});

describe("flowed", () => {
  const excerpt = "Money appears from nowhere.";
  const typed = `${excerpt} Nobody can picture life without it.`;
  const stored = linesOfWording(typed).join("\n");
  const blocks = (after: string) => paragraphsOf(sentenceDiff(splitlines(flowed(excerpt)), splitlines(flowed(after)))).length;

  it("draws what was typed and what was stored (a sentence a line) as the same one paragraph", () => {
    expect(flowed(stored)).toBe(flowed(typed));
    expect(blocks(stored)).toBe(1);
    expect(blocks(typed)).toBe(1);
  });
  it("keeps the author's blank line and heading", () => {
    expect(flowed("### Museums\n\nOne. Two.\nThree.\n\nFour.")).toBe("### Museums\n\nOne. Two. Three.\n\nFour.");
  });
});
