import { describe, expect, it } from "vitest";
import {
  peeled,
  type BlankPart,
  besideOf,
  changedSentences,
  type DiffPart,
  bodyStart,
  cleanPieces,
  contentStart,
  blankWords,
  continuedBlocks,
  continuedParagraph,
  insertionContexts,
  joinedHunks,
  markedDiff,
  paragraphPassages,
  plainBlanks,
  removedHeadingOf,
  renamedOnly,
  renumberedFrom,
  diffWithBlanks,
  editBlocks,
  paragraphsOf,
  sentenceDiff,
  struckSentences,
  fillMergedBlanks,
  groupHunks,
  headingContext,
  insertionContext,
  passageBlocks,
  proposedHeadingContext,
  proposedPassage,
  proposedHunks,
  unchangedLabel,
  separated,
  creditedAfter,
} from "./redline";
import type { Edit, Segment } from "./merge/merge";

it("finds the article and section governing a passage without carrying sections across articles", () => {
  const base = ["## Article I", "### Section 1", "First.", "## Article II", "Second."];
  expect(headingContext(base, 2)).toEqual(["## Article I", "### Section 1"]);
  expect(headingContext(base, 4)).toEqual(["## Article II"]);
  expect(headingContext(base, 0)).toEqual([]);
  expect(headingContext(base, 3, true)).toEqual(["## Article II"]);
  expect(headingContext(base, 3)).toEqual(["## Article I", "### Section 1"]);
});

it("keeps unchanged sentences around a partial edit and identifies whole removals", () => {
  const base = ["## Article", "First sentence.", "Second sentence.", "Third sentence.", ""];
  expect(proposedPassage(base, [2, 3], ["Replacement."])).toEqual(["First sentence.", "Replacement.", "Third sentence."]);
  expect(proposedPassage(base, [2, 3], [])).toEqual(["First sentence.", "Third sentence."]);
  expect(proposedPassage(base, [1, 4], [])).toEqual([]);
});

it("locates the neighbouring paragraph at an insertion without crossing headings or front matter", () => {
  const base = ["---", "source: example", "---", "# Rules", "## First", "One.", "Two.", "", "Three.", "## Next", "Four."];
  expect(insertionContext(base, 8)).toEqual([5, 7]);
  expect(insertionContext(base, 6)).toEqual([5, 7]);
  expect(insertionContext(base, 10)).toEqual([10, 11]);
  expect(insertionContext(base, 4)).toBeNull();
});

it("combines separate changes to one paragraph into one proposed passage", () => {
  const base = ["## Article", "One.", "Two.", "Three.", ""];
  const segments: Segment[] = [
    { kind: "edit", base: [1, 2], lines: ["First."], from: ["1"] },
    { kind: "base", base: [2, 3] },
    { kind: "edit", base: [3, 4], lines: ["Last."], from: ["1"] },
  ];
  const hunks = proposedHunks(base, segments);
  expect(hunks).toHaveLength(1);
  expect(proposedPassage(base, [hunks[0]!.baseStart, hunks[0]!.baseEnd], [], hunks[0]!.segments)).toEqual(["First.", "Two.", "Last."]);
});

it("uses revised headings for later proposed passages", () => {
  const base = ["## Article", "### Old", "First.", "", "Second."];
  const segments: Segment[] = [{ kind: "edit", base: [1, 2], lines: ["### New"], from: ["1"] }];
  expect(proposedHeadingContext(base, segments, 4)).toEqual(["## Article", "### New"]);
});

describe("groupHunks", () => {
  const b = (s: number, e: number): Segment => ({ kind: "base", base: [s, e] });
  const ed = (s: number, e: number, id: string): Segment => ({
    kind: "edit",
    base: [s, e],
    lines: [`new-${s}`],
    from: [id],
  });

  it("groups consecutive changed lines into one hunk", () => {
    const hunks = groupHunks([b(0, 2), ed(2, 3, "1"), ed(3, 4, "2"), b(4, 5)]);
    expect(hunks).toHaveLength(1);
    expect(hunks[0]!.segments).toHaveLength(2);
    expect(hunks[0]!.baseStart).toBe(2);
    expect(hunks[0]!.baseEnd).toBe(4);
  });

  it("splits separated edits into two hunks", () => {
    const hunks = groupHunks([b(0, 1), ed(1, 2, "1"), b(2, 4), ed(4, 5, "2")]);
    expect(hunks).toHaveLength(2);
  });
});

describe("diffWithBlanks", () => {
  /** Rebuild one side of the diff, markers restored; `skip` is the side to leave out. */
  const side = (parts: DiffPart[], skip: "del" | "ins"): string =>
    parts
      .filter((p) => p.change !== skip)
      .flatMap((p) => p.tokens)
      .map((t) => ("blank" in t ? `[[${t.blank}]]` : t.text))
      .join("");
  const blanksIn = (parts: DiffPart[]) =>
    parts.flatMap((p) => p.tokens.filter((t) => "blank" in t).map((t) => (t as { blank: string }).blank));

  it("wraps only markers; a literal equal to a picked value stays text", () => {
    const parts = diffWithBlanks(["Notice in 10 days."], ["Notice in 10 days, quorum [[X]] members."]);
    expect(blanksIn(parts)).toEqual(["X"]);
    expect(side(parts, "ins")).toBe("Notice in 10 days.");
    expect(side(parts, "del")).toBe("Notice in 10 days, quorum [[X]] members.");
  });

  it("an unpicked blank is a token carrying its name", () => {
    expect(diffWithBlanks(["dues are [[AMOUNT]] per year"], ["dues are [[AMOUNT]] per year"])).toEqual([
      { change: "same", tokens: [{ text: "dues are " }, { blank: "AMOUNT" }, { text: " per year" }] },
    ]);
  });

  it("keeps a marker whole when the change is right next to it", () => {
    const cases: [string, string][] = [
      ["pay [[X]].", "pay [[X]] yearly."],
      ["pay [[X]], now", "pay [[X]]x now"],
      ["pay [[X]]", "pay ([[X]])"],
      ["a [[X]]-b", "a [[X]]-c"],
      ["a [[X]][[Y]] b", "a [[X]][[Y]] c"],
      ["no fewer than [[A]] members", "no fewer than [[B]] members"],
    ];
    for (const [a, b] of cases) {
      const parts = diffWithBlanks([a], [b]);
      expect(side(parts, "ins")).toBe(a);
      expect(side(parts, "del")).toBe(b);
      for (const p of parts) for (const t of p.tokens) if ("text" in t) expect(t.text).not.toMatch(/\[\[|\]\]|QQBLANK/);
    }
  });

  it("a marker inside an inserted run stays inside the ins", () => {
    const parts = diffWithBlanks(["A quorum is twenty."], ["A quorum is at least [[X]] members."]);
    expect(parts.filter((p) => p.change === "ins").flatMap((p) => p.tokens)).toContainEqual({ blank: "X" });
    expect(parts.filter((p) => p.change !== "ins").flatMap((p) => p.tokens)).not.toContainEqual({ blank: "X" });
    expect(side(parts, "del")).toBe("A quorum is at least [[X]] members.");
  });

  it("swapping one blank for another is a del then an ins of one token each", () => {
    expect(diffWithBlanks(["[[A]] days"], ["[[B]] days"])).toEqual([
      { change: "del", tokens: [{ blank: "A" }] },
      { change: "ins", tokens: [{ blank: "B" }] },
      { change: "same", tokens: [{ text: " days" }] },
    ]);
  });

  it("rule text containing the placeholder prefix still round-trips", () => {
    const parts = diffWithBlanks(["see QQBLANK0QQBLANK"], ["see QQBLANK0QQBLANK and [[X]]"]);
    expect(side(parts, "ins")).toBe("see QQBLANK0QQBLANK");
    expect(side(parts, "del")).toBe("see QQBLANK0QQBLANK and [[X]]");
    expect(blanksIn(parts)).toEqual(["X"]);
  });
});

describe("bodyStart", () => {
  it("is 0 without front matter", () => {
    expect(bodyStart(["# T", "text"])).toBe(0);
  });

  it("is the line after the closing marker", () => {
    expect(bodyStart(["---", "title: T", "---", "", "# T"])).toBe(3);
  });

  it("is 0 when the block is unclosed", () => {
    expect(bodyStart(["---", "title: T", "text"])).toBe(0);
  });
});

describe("passageBlocks", () => {
  /** One side of a block's diff, markers restored; `skip` leaves a side out. */
  const side = (parts: DiffPart[], skip: "del" | "ins"): string =>
    parts
      .filter((p) => p.change !== skip)
      .flatMap((p) => p.tokens)
      .map((t) => ("blank" in t ? `[[${t.blank}]]` : t.text))
      .join("");

  it("is null when no line is a ## or ### heading", () => {
    expect(passageBlocks(["a"], ["b"])).toBeNull();
    expect(passageBlocks(["# Title"], ["# Title two"])).toBeNull();
  });

  it("draws an edited heading as one heading block with the marker removed", () => {
    const blocks = passageBlocks(["## Article XI – Conventions"], ["## Article XI – Procedures"])!;
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.level).toBe(2);
    expect(side(blocks[0]!.parts, "ins")).toBe("Article XI – Conventions");
    expect(side(blocks[0]!.parts, "del")).toBe("Article XI – Procedures");
  });

  it("splits an inserted section into a heading block and its paragraph, blanks dropped", () => {
    const blocks = passageBlocks([], ["", "### Sec. 6. Absences", "", "Text one.", "Text two."])!;
    expect(blocks.map((b) => b.level)).toEqual([3, 0]);
    // The space that joins the sentences is the only run not marked added.
    const marked = blocks.flatMap((x) => x.parts).filter((p) => p.tokens.some((t) => !("text" in t) || t.text.trim()));
    expect(marked.every((p) => p.change === "ins")).toBe(true);
    expect(side(blocks[0]!.parts, "del")).toBe("Sec. 6. Absences");
    expect(side(blocks[1]!.parts, "del")).toBe("Text one. Text two.");
  });

  it("keeps a paragraph typed one sentence per line whole, and breaks it at a blank line or a list item", () => {
    const read = (lines: string[]) => passageBlocks([], lines)!.map((b) => side(b.parts, "del"));
    expect(read(["### Sec. 7", "One.", "Two.", "Three."])).toEqual(["Sec. 7", "One. Two. Three."]);
    expect(read(["### Sec. 7", "One.", "", "Two.", "(a) three;", "(b) four."])).toEqual([
      "Sec. 7",
      "One.",
      "Two.",
      "(a) three;",
      "(b) four.",
    ]);
  });

  it("keeps a rewritten paragraph whole when line counts match", () => {
    const blocks = passageBlocks(["### Sec. 7", "Old one.", "Old two."], ["### Sec. 7", "New one.", "New two."])!;
    expect(blocks.map((b) => b.level)).toEqual([3, 0]);
    expect(side(blocks[1]!.parts, "del")).toBe("New one. New two.");
  });

  it("strikes a deleted section", () => {
    const blocks = passageBlocks(["### Section 4", "", "Old."], [])!;
    expect(blocks.map((b) => b.level)).toEqual([3, 0]);
    expect(blocks.every((b) => b.parts.every((p) => p.change === "del"))).toBe(true);
  });

  it("with unequal line counts prints the old lines struck, then the new lines added", () => {
    const blocks = passageBlocks(["## A"], ["## B", "Para."])!;
    expect(blocks.map((b) => b.level)).toEqual([2, 2, 0]);
    expect(blocks.map((b) => b.parts[0]!.change)).toEqual(["del", "ins", "ins"]);
  });

  it("with equal counts diffs line against line and keeps blank markers whole", () => {
    const blocks = passageBlocks(["### Quorum", "Needs [[X]] members."], ["### Quorum", "Needs [[X]] members now."])!;
    expect(blocks.map((b) => b.level)).toEqual([3, 0]);
    expect(blocks[0]!.parts.every((p) => p.change === "same")).toBe(true);
    expect(blocks[1]!.parts.flatMap((p) => p.tokens).some((t) => "blank" in t && t.blank === "X")).toBe(true);
    expect(side(blocks[1]!.parts, "del")).toBe("Needs [[X]] members now.");
  });
});

it("ignores inherited picks when filling merged blanks", () => {
  const segments: Segment[] = [{ kind: "edit", base: [0, 0], lines: ["[[toString]]", "[[constructor]]"], from: ["a"] }];
  expect(fillMergedBlanks([], segments, {}, {})).toEqual(["[[toString]]", "[[constructor]]"]);
  const defs = { a: { toString: { label: "T", candidates: [] } } };
  expect(fillMergedBlanks([], segments, {}, defs)).toEqual(["[[toString]]", "[[constructor]]"]);
});

it("resolves markers by edit ownership", () => {
  const segments: Segment[] = [
    { kind: "base", base: [0, 1] },
    { kind: "edit", base: [1, 1], lines: ["[[X]]"], from: ["a"] },
    { kind: "edit", base: [1, 1], lines: ["[[X]]"], from: ["b"] },
    { kind: "edit", base: [1, 1], lines: ["[[X]]"], from: ["a", "b"] },
  ];
  expect(fillMergedBlanks([], [{ kind: "conflict", base: [0, 1], reason: "overlap", sides: [] }], {}, {})).toBeNull();
  const defs = { a: { X: { label: "A", candidates: ["10"] } }, b: { X: { label: "B", candidates: ["10", "20"] } } };
  expect(fillMergedBlanks(["[[X]]"], segments, { a: { X: "10" }, b: { X: "20" } }, defs)).toEqual(["[[X]]", "10", "20", "[[X]]"]);
  expect(fillMergedBlanks(["[[X]]"], segments, { a: { X: "10" } }, defs)).toEqual(["[[X]]", "10", "[[X]]", "[[X]]"]);
  expect(fillMergedBlanks(["[[X]]"], segments, { a: { X: "10" }, b: { X: "10" } }, defs)!.at(-1)).toBe("10");
});

it("leaves a blank unfilled when its pick is not a candidate of every declaring proposal", () => {
  const segments: Segment[] = [{ kind: "edit", base: [0, 0], lines: ["[[X]]"], from: ["a", "b"] }];
  const defs = { a: { X: { label: "A", candidates: ["10"] } }, b: { X: { label: "B", candidates: ["10", "20"] } } };
  const fill = (value: string) => fillMergedBlanks([], segments, { a: { X: value }, b: { X: value } }, defs);
  expect(fill("invented")).toEqual(["[[X]]"]);
  expect(fill("20")).toEqual(["[[X]]"]);
  expect(fill("10")).toEqual(["10"]);
});

it("fills each composed blank from its own source", () => {
  const lines = ["Send [[X]] to all members within [[X]] days."];
  const segments: Extract<Segment, { kind: "edit" }>[] = [
    {
      kind: "edit",
      base: [0, 1],
      lines,
      from: ["A", "B"],
      composed: true,
      blankOwners: [[["A"], ["B"]]],
    },
  ];
  const blanks = { A: { X: { label: "Delivery", candidates: ["email"] } }, B: { X: { label: "Days", candidates: ["30"] } } };
  expect(fillMergedBlanks([], segments, { A: { X: "email" }, B: { X: "30" } }, blanks)).toEqual([
    "Send email to all members within 30 days.",
  ]);
  expect(fillMergedBlanks([], segments, { A: { X: "email" } }, blanks)).toEqual(["Send email to all members within [[X]] days."]);
  const shared: Segment[] = [{ ...segments[0]!, blankOwners: [[["A", "B"], ["B"]]] }];
  expect(fillMergedBlanks([], shared, { A: { X: "email" }, B: { X: "30" } }, blanks)).toEqual([
    "Send [[X]] to all members within 30 days.",
  ]);
});

describe("sentenceDiff", () => {
  const text = (parts: ReturnType<typeof sentenceDiff>, change: string) =>
    parts
      .filter((p) => p.change === change)
      .flatMap((p) => p.tokens)
      .map((t) => ("text" in t ? t.text : `[[${t.blank}]]`))
      .join("");
  it("strikes an old sentence whole where the new wording splits it into two paragraphs", () => {
    for (const [old, next] of [
      ["Dues are set each year by the committee and paid by members in March of that year.", "The treasurer proposes dues."],
      ["The Chair presides at meetings and keeps order in the hall.", "An officer chosen by lot opens each session."],
    ] as const) {
      const parts = sentenceDiff([old], [next, "", "Payment falls due on a date the convention picks."]);
      expect(parts.map((p) => p.change)).toEqual(["del", "ins"]);
      expect(text(parts, "del")).toBe(old);
      expect(text(parts, "ins")).toBe(`${next}\n\nPayment falls due on a date the convention picks.`);
    }
    // A paragraph added between two whole sentences still ends the first one.
    const between = sentenceDiff(["Dues are due in March.", "Ok."], ["Members pay fees each spring.", "", "Ok."]);
    expect(text(between, "del").trim()).toBe("Dues are due in March.");
  });
  it("keeps word marks when a sentence changes by a word or two", () => {
    const parts = sentenceDiff(["A quorum is one-fourth of its members."], ["A quorum is one-third of its members."]);
    expect(text(parts, "del")).toBe("one-fourth");
    expect(text(parts, "ins")).toBe("one-third");
  });
  it("gathers changes with only spaces between them into one struck run and one added run", () => {
    const parts = sentenceDiff(
      ["The rights of a person registered to vote as a member of any other party."],
      ["The rights of a person registered members when they are elected."],
    );
    expect(parts.filter((p) => p.change === "del")).toHaveLength(1);
    expect(parts.filter((p) => p.change === "ins")).toHaveLength(1);
    expect(text(parts, "ins")).toContain("members when they are elected");
  });
  it("draws a mostly rewritten sentence whole, struck then added, and leaves its neighbours alone", () => {
    const parts = sentenceDiff(
      ["The chair presides. Dues are due in March each year."],
      ["The chair presides. Members pay annual fees every spring."],
    );
    expect(text(parts, "same")).toBe("The chair presides. ");
    expect(text(parts, "del")).toBe("Dues are due in March each year.");
    expect(text(parts, "ins")).toBe("Members pay annual fees every spring.");
  });
  it("treats a line break as the end of a sentence, so an unchanged next line is left alone", () => {
    const parts = sentenceDiff(["(a) sustaining members;", "(b) dues payers"], ["(a) people who registered last year;", "(b) dues payers"]);
    expect(text(parts, "del").trim()).toBe("(a) sustaining members;");
    expect(text(parts, "ins").trim()).toBe("(a) people who registered last year;");
    expect(text(parts, "same").trim()).toBe("(b) dues payers");
  });
  it("finds the end of a rewritten sentence whose last word and mark changed", () => {
    const one = sentenceDiff(["Dues are due in March. Ok."], ["Members pay fees each spring! Ok."]);
    expect(text(one, "same")).toBe(" Ok.");
    expect(text(one, "ins")).toBe("Members pay fees each spring!");
    const two = sentenceDiff(
      ["Dues are due in March. The chair presides here."],
      ["Members pay fees each spring! The chair presides here."],
    );
    expect(text(two, "same")).toBe(" The chair presides here.");
    expect(text(two, "del")).toBe("Dues are due in March.");
  });
  it("puts a real space between a struck word and the word that replaces it", () => {
    const flat = (parts: DiffPart[]) => parts.map((p) => p.tokens.map((t) => ("text" in t ? t.text : `[[${t.blank}]]`)).join("")).join("");
    for (const [old, next, want] of [
      ["above four thousand dollars", "above three thousand dollars", "above four three thousand dollars"],
      [
        "Each officer serves from the close of that convention.",
        "Each officer serves from the end of that convention.",
        "Each officer serves from the close end of that convention.",
      ],
      ["any other party.", "any other members.", "any other party members."],
    ] as const)
      expect(flat(separated(sentenceDiff([old], [next])))).toBe(want);
  });
  it("keeps a blank marker whole", () => {
    const parts = sentenceDiff(["Dues are [[AMOUNT]] yearly."], ["Each member shall remit [[AMOUNT]] before spring."]);
    expect(parts.flatMap((p) => p.tokens).filter((t) => "blank" in t)).toHaveLength(2);
  });
});

describe("a strike that starts at the blank line above its section", () => {
  const base = [
    "## Art IV",
    "### Sec. 3. Sustaining",
    "Text three.",
    "",
    "### Sec. 4. Emeritus",
    "Text four.",
    "",
    "### Sec. 5. Term",
    "Text five.",
  ];
  const strike: Segment = { kind: "edit", base: [3, 7], lines: [], from: ["C"] };
  const hunk = groupHunks([strike])[0]!;
  it("belongs to the section it removes, not the one above", () => {
    expect(contentStart(base, hunk)).toBe(4);
    expect(removedHeadingOf(base, hunk)).toBe("Sec. 4. Emeritus");
    expect(proposedHeadingContext(base, [strike], contentStart(base, hunk))).toEqual(["## Art IV", "### Sec. 3. Sustaining"]);
  });
  it("names no heading for a change inside a section's body, and keeps an all-blank change where it is", () => {
    expect(removedHeadingOf(base, groupHunks([{ kind: "edit", base: [5, 6], lines: [], from: ["C"] }])[0]!)).toBeUndefined();
    expect(contentStart(base, groupHunks([{ kind: "edit", base: [3, 4], lines: [], from: ["C"] }])[0]!)).toBe(3);
  });
  it("tells a heading renumbered by the strike what it read before; a struck heading is not a renumber", () => {
    const renumber = groupHunks([{ kind: "edit", base: [7, 8], lines: ["### Sec. 4. Term"], from: ["C"] }])[0]!;
    expect(renumberedFrom(base, renumber)).toEqual(["Sec. 5. Term"]);
    expect(renumberedFrom(base, hunk)).toEqual([]);
    expect(renumberedFrom(base, groupHunks([{ kind: "edit", base: [4, 5], lines: [], from: ["C"] }])[0]!)).toEqual([]);
  });
  it("calls a heading renamed when its number stays or it has none, renumbered when the number changes", () => {
    const change = (was: string, now: string) => {
      const lines = ["## Art I", was, "", "Text."];
      return renamedOnly(lines, groupHunks([{ kind: "edit", base: [1, 2], lines: [now], from: ["C"] }])[0]!);
    };
    expect(change("### Sec. 5. Term", "### Sec. 4. Term")).toBe(false);
    expect(change("### Sec. 5. Term", "### Sec. 5. Tenure")).toBe(true);
    expect(change("### 4. Quorum", "### 4. Attendance")).toBe(true);
    expect(change("## Article XI – Dues", "## Article XI – Fees")).toBe(true);
    expect(change("## Article XI – Dues", "## Article XII – Dues")).toBe(false);
    expect(change("## ARTICLE TWO. DUES", "## ARTICLE ONE. DUES")).toBe(false);
    expect(change("## ARTICLE TWO. DUES", "## ARTICLE TWO. FEES")).toBe(true);
    expect(change("### Preamble", "### Introduction")).toBe(true);
  });
});

describe("cleanPieces", () => {
  const base = ["## 1 Post", "", "One.", "Two.", "", "Three.", "Four.", "", "Five."];
  const edit = (from: number, to: number, lines: string[], id = "A"): Segment => ({ kind: "edit", base: [from, to], lines, from: [id] });
  const run = (from: number, to: number): Segment => ({ kind: "base", base: [from, to] });

  it("two removals that empty a paragraph leave the next one unmarked, and the hunk stays that paragraph's", () => {
    // The later removal carries the blank line after the paragraph (the seam rule, SPEC.md §6).
    const segments = [run(0, 5), edit(5, 6, []), edit(6, 8, [], "B"), run(8, 9)];
    expect(cleanPieces(base, segments)).toEqual([
      { kind: "base", base: [0, 5] },
      { kind: "changed", base: [5, 6], lines: [], from: ["A"] },
      { kind: "changed", base: [6, 8], lines: [], from: ["B"] },
      { kind: "base", base: [8, 9] },
    ]);
    expect(continuedParagraph(base, segments, groupHunks(segments)[0]!)).toEqual([5, 7]);
  });

  it("keeps a changed sentence in its paragraph, and two changes to one paragraph in one piece", () => {
    const pieces = cleanPieces(base, [run(0, 2), edit(2, 3, ["Uno."]), run(3, 6), edit(6, 7, ["Quatre."], "B"), run(7, 9)]);
    expect(pieces).toEqual([
      { kind: "base", base: [0, 2] },
      { kind: "changed", base: [2, 4], lines: ["Uno.", "Two."], from: ["A"] },
      { kind: "base", base: [4, 5] },
      { kind: "changed", base: [5, 7], lines: ["Three.", "Quatre."], from: ["B"] },
      { kind: "base", base: [7, 9] },
    ]);
    const both = cleanPieces(base, [run(0, 2), edit(2, 3, ["Uno."]), edit(3, 4, ["Dos."], "B"), run(4, 9)]);
    expect(both[1]).toEqual({ kind: "changed", base: [2, 4], lines: ["Uno.", "Dos."], from: ["A", "B"] });
  });

  it("marks the paragraph a sentence was struck from, and leaves a struck paragraph as an empty piece between its neighbours", () => {
    expect(cleanPieces(base, [run(0, 6), edit(6, 7, []), run(7, 9)])[1]).toEqual({
      kind: "changed",
      base: [5, 7],
      lines: ["Three."],
      from: ["A"],
    });
    expect(cleanPieces(base, [run(0, 5), edit(5, 8, []), run(8, 9)])).toEqual([
      { kind: "base", base: [0, 5] },
      { kind: "changed", base: [5, 8], lines: [], from: ["A"] },
      { kind: "base", base: [8, 9] },
    ]);
  });

  it("leaves an unchanged sentence's blank unowned in a changed paragraph", () => {
    const pieces = cleanPieces(["Base [[X]].", "Old."], [run(0, 1), edit(1, 2, ["New [[X]] [[Y]]."])]);
    expect(pieces).toEqual([
      { kind: "changed", base: [0, 2], lines: ["Base [[X]].", "New [[X]] [[Y]]."], from: ["A"], blankOwners: [[[]], [["A"], ["A"]]] },
    ]);
  });

  it("marks only the paragraph before a removed list item, not both neighbours", () => {
    const list = ["## 1 H", "", "1. a.", "2. b.", "3. c."];
    const pieces = cleanPieces(list, [run(0, 3), edit(3, 4, []), run(4, 5)]);
    expect(pieces.filter((p) => p.kind === "changed")).toHaveLength(1);
  });

  it("covers the whole paragraph, so a link to an unchanged sentence of it still finds it", () => {
    const [, piece] = cleanPieces(base, [run(0, 3), edit(3, 4, ["Dos."]), run(4, 9)]);
    expect(piece).toMatchObject({ kind: "changed", base: [2, 4], lines: ["One.", "Dos."] });
  });

  it("keeps both halves of a paragraph an inserted blank line split in one piece", () => {
    const [, piece] = cleanPieces(base, [run(0, 3), edit(3, 3, [""]), run(3, 9)]);
    expect(piece).toMatchObject({ kind: "changed", lines: ["One.", "", "Two."] });
  });

  it("draws a removal at the start or end of the document as an empty piece", () => {
    expect(cleanPieces(base, [edit(0, 2, []), run(2, 9)])[0]).toMatchObject({ kind: "changed", lines: [] });
    expect(cleanPieces(base, [run(0, 8), edit(8, 9, [])]).at(-1)).toMatchObject({ kind: "changed", lines: [] });
  });

  it("stops at a conflict", () => {
    const conflict: Segment = {
      kind: "conflict",
      base: [3, 4],
      sides: [
        { id: "A", lines: ["x"] },
        { id: "B", lines: ["y"] },
      ],
      reason: "overlap" as never,
    };
    expect(cleanPieces(base, [run(0, 3), conflict, run(4, 9)]).map((p) => p.kind)).toEqual(["base", "conflict", "base"]);
  });
});

describe("changedSentences", () => {
  const read = (parts: DiffPart[]) =>
    parts.map((p) => `${p.change[0]}:${p.tokens.map((t) => ("text" in t ? t.text : t.blank)).join("")}`).join("|");
  it("repeats only the sentences that differ, one redline each", () => {
    const old = ["One stays.", "Two is old.", "Three stays."];
    expect(changedSentences(old, old)).toEqual([]);
    expect(changedSentences(old, ["One stays.", "Two is new.", "Three stays.", "Four."]).map(read)).toEqual([
      "s:Two is |d:old|s: |i:new|s:.",
      "i:Four.",
    ]);
    expect(changedSentences(old, []).map(read)).toEqual(["d:One stays.\nTwo is old.\nThree stays."]);
  });
});

it("an edit that becomes a list keeps each item in a block of its own", () => {
  const [whole] = editBlocks(["The Party runs candidates."], {
    kind: "edit",
    base: [0, 1],
    from: ["1"],
    lines: ["The Party acts by:", "", "(a) running candidates;", "(b) drafting law; and", "", "(c) publishing."],
  });
  const blocks = paragraphsOf(whole!.parts);
  const added = (b: (typeof blocks)[number]) =>
    b.parts
      .flatMap((p) => (p.change === "del" ? [] : p.tokens.map((t) => ("text" in t ? t.text : ""))))
      .join("")
      .trim();
  expect(blocks.map(added)).toEqual(["The Party acts by:", "(a) running candidates;", "(b) drafting law; and", "(c) publishing."]);
});

it("an added paragraph that starts with a blank line draws no empty block", () => {
  expect(paragraphsOf([{ change: "ins", tokens: [{ text: "\nNew procedure.\n" }] }])).toHaveLength(1);
});

it("does not read a replacement stored one sentence per line as several paragraphs", () => {
  const drawn = (old: string[], lines: string[]) => paragraphsOf(sentenceDiff(old, lines));
  expect(
    drawn(["Schools are run locally."], ["Parents choose the school.", "Funding follows the child.", "Schools compete."]),
  ).toHaveLength(1);
  expect(drawn(["The chair presides.", "Dues are five dollars."], ["The chair may preside.", "Dues are set yearly."])).toHaveLength(1);
  expect(drawn(["First.", "", "Second."], ["First, revised.", "", "Second, revised."])).toHaveLength(2);
  // The new side's blank line, with struck words between its two newlines.
  const parts: DiffPart[] = [
    { change: "ins", tokens: [{ text: "New one.\n" }] },
    { change: "del", tokens: [{ text: "Old." }] },
    { change: "same", tokens: [{ text: "\n" }, { text: "Two." }] },
  ];
  expect(paragraphsOf(parts)).toHaveLength(2);
});

describe("an insertion stored with no blank line after the paragraph before it", () => {
  const base = ["## A", "One.", "Two.", "", "Three."];
  const add = (at: number, lines: string[]): Segment => ({ kind: "edit", base: [at, at], lines, from: ["1"] });
  const run = (...segments: Segment[]) => continuedParagraph(base, segments, groupHunks(segments)[0]!);

  it("runs on in that paragraph", () => {
    expect(run(add(3, ["Added."]))).toEqual([1, 3]);
    expect(run(add(2, ["Added."]))).toEqual([1, 3]);
    expect(run(add(3, ["Added.", "", "A new paragraph."]))).toEqual([1, 3]);
  });

  it("stays its own paragraph after a blank line, or starting with one, a heading or a list item", () => {
    expect(run(add(4, ["Added.", ""]))).toBeNull();
    expect(run(add(3, ["", "Added."]))).toBeNull();
    expect(run(add(3, ["### B", "Added."]))).toBeNull();
    expect(run(add(3, ["(a) added;"]))).toBeNull();
  });

  it("runs into the paragraph after it where no blank line parts them", () => {
    expect(run(add(1, ["Added."]))).toEqual([1, 3]);
    expect(run(add(1, ["Added.", ""]))).toBeNull();
  });

  it("is not claimed where another change redraws the paragraph", () => {
    const rewrite: Segment = { kind: "edit", base: [1, 2], lines: ["One, revised."], from: ["2"] };
    expect(continuedParagraph(base, [rewrite, add(3, ["Added."])], groupHunks([rewrite, add(3, ["Added."])])[1]!)).toBeNull();
  });

  it("is one proposed change with a rewrite earlier in the paragraph", () => {
    const segments: Segment[] = [{ kind: "edit", base: [1, 2], lines: ["One, revised."], from: ["1"] }, add(3, ["Added."])];
    const hunks = proposedHunks(base, segments);
    expect(hunks).toHaveLength(1);
    expect(proposedPassage(base, [hunks[0]!.baseStart, hunks[0]!.baseEnd], [], hunks[0]!.segments)).toEqual([
      "One, revised.",
      "Two.",
      "Added.",
    ]);
  });
});

describe("struckSentences", () => {
  const base = ["## A", "The chair presides.", "The treasurer keeps the accounts.", "", "Officers serve two years."];
  const struck = (start: number, end: number, lines: string[]) =>
    struckSentences(base, [{ kind: "edit", base: [start, end], from: ["1"], lines }]);

  it("names a sentence that is struck, and not one that is reworded", () => {
    expect(struck(2, 3, [])).toEqual(["The treasurer keeps the accounts."]);
    expect(struck(1, 2, ["The chair presides at every meeting."])).toEqual([]);
  });

  it("names the struck sentence when its neighbour is reworded in the same edit", () => {
    expect(struck(1, 3, ["The chair presides at every meeting."])).toEqual(["The treasurer keeps the accounts."]);
    expect(struck(1, 3, ["The treasurer keeps all the accounts."])).toEqual(["The chair presides."]);
  });

  it("counts neither blank lines nor headings as sentences", () => {
    expect(struck(0, 5, [])).toEqual(["The chair presides.", "The treasurer keeps the accounts.", "Officers serve two years."]);
  });
});

describe("peeled", () => {
  const one = (tokens: BlankPart[], change = "ins") => peeled([{ change, tokens }], 0);
  it("sets a struck or added run's outer spaces outside it, without losing a character", () => {
    expect(one([{ text: " registered" }])).toEqual([" ", [{ text: "registered" }], ""]);
    expect(one([{ text: "  for " }, { blank: "X" }, { text: " days " }])).toEqual([
      "  ",
      [{ text: "for " }, { blank: "X" }, { text: " days" }],
      " ",
    ]);
    expect(one([{ blank: "X" }])).toEqual(["", [{ blank: "X" }], ""]);
  });
  it("leaves no space before a full stop or after a bracket once the struck words are passed over", () => {
    const beside = (before: string, struck: string, after: string) => {
      const parts = [before, struck, after].map((text, i) => ({ change: i === 1 ? "del" : "same", tokens: [{ text }] }));
      const [lead, , tail] = peeled(parts, 1);
      return [lead, tail];
    };
    expect(beside("Every", " registered", " member")).toEqual([" ", ""]);
    expect(beside("voting", " by ballot", ".")).toEqual(["", ""]);
    expect(beside("(", "the ", "members")).toEqual(["", ""]);
  });
  it("leaves a run of spaces alone, and does not change the tokens it was given", () => {
    const tokens = [{ text: " a" }];
    one(tokens);
    expect(tokens).toEqual([{ text: " a" }]);
    expect(one([{ text: " " }])).toEqual(["", [{ text: " " }], ""]);
  });
});

it("counts the section just before an inserted one, past the blank line between them", () => {
  const lines = ["## A", "### One", "Text.", "", "### Two", "More."];
  expect(unchangedLabel(lines, 1, 3)).toBe("1 unchanged section");
});

it("keeps Markdown bullets, quotes and table rows of a changed passage apart", () => {
  const added = ["### B", "", "The Party may:", "- run candidates", "> quoted", "| a | b |", "after"];
  const read = passageBlocks([], added)!.map((b) => b.parts.flatMap((p) => p.tokens.map((t) => ("text" in t ? t.text : ""))).join(""));
  expect(read).toEqual(["B", "The Party may:", "- run candidates", "> quoted", "| a | b |", "after"]);
  const plain = paragraphsOf([{ change: "ins", tokens: [{ text: "Lead:\n- one\n- two" }] }]);
  expect(plain).toHaveLength(3);
});

describe("insertionContexts", () => {
  const base = ["## Rules", "### 2.4 The Shed", "One.", "Two.", "Three.", "", "### 2.5 The Hall", "Four."];
  const add = (at: number, lines: string[], id = "W"): Segment => ({ kind: "edit", base: [at, at], lines, from: [id] });
  const contexts = (segments: Segment[], proposed = false) => insertionContexts(base, segments, joinedHunks(base, segments), proposed);

  it("prints no context where another change is already drawn inside that paragraph", () => {
    const segments = [add(3, ["Added."]), add(5, ["", "New paragraph."])];
    expect(joinedHunks(base, segments)).toHaveLength(2);
    expect(contexts(segments)).toEqual([null, null]);
  });
  it("gives a lone new paragraph the one before it", () => {
    expect(contexts([add(5, ["", "New paragraph."])])).toEqual([[2, 5]]);
  });
  it("prints a paragraph two insertions share once", () => {
    expect(contexts([add(2, ["Before.", ""]), add(5, ["", "After."])])).toEqual([[2, 5], null]);
  });
  it("gives none beside a replacement, a conflict, or a proposed section with a heading of its own", () => {
    const rewrite: Segment = { kind: "edit", base: [2, 3], lines: ["Uno."], from: ["W"] };
    const conflict: Segment = { kind: "conflict", base: [3, 4], reason: "overlap", sides: [] };
    expect(contexts([rewrite, add(5, ["", "New paragraph."])])).toEqual([null, null]);
    expect(contexts([conflict, add(5, ["", "New paragraph."])])).toEqual([null, null]);
    expect(contexts([add(5, ["", "### 2.4a", "New."])], true)).toEqual([null]);
    expect(contexts([add(5, ["", "### 2.4a", "New."])])).toEqual([[2, 5]]);
  });
});

describe("a changed sentence is drawn inside its whole paragraph", () => {
  const base = ["## A", "One is here.", "Two is here.", "Three is here.", "", "Alone is here."];
  type Applied = Extract<Segment, { kind: "edit" }>;
  const ed = (start: number, end: number, lines: string[], id = "a"): Applied => ({ kind: "edit", base: [start, end], lines, from: [id] });
  const conflict = (start: number, end: number): Segment => ({ kind: "conflict", base: [start, end], reason: "overlap", sides: [] });
  const paraOf = (segments: Segment[], k = 0) => continuedParagraph(base, segments, joinedHunks(base, segments)[k]!);
  const drawn = (...edits: Applied[]) => continuedBlocks(base, [1, 4], edits);
  const kinds = (blocks: ReturnType<typeof continuedBlocks>) => blocks.map((b) => b.chunks.map((c) => c.kind));

  it("replaced or struck, with a sentence left standing", () => {
    const edit = ed(2, 3, ["Two was here."]);
    expect(paraOf([edit])).toEqual([1, 4]);
    expect(kinds(drawn(edit))).toEqual([["adopted", "diff", "adopted"]]);
    expect(paraOf([ed(2, 3, [])])).toEqual([1, 4]);
  });
  it("is one hunk with another change to the paragraph", () => {
    const hunks = joinedHunks(base, [ed(1, 2, ["One was here."]), ed(3, 4, ["Three was here."])]);
    expect(hunks.map((h) => [h.baseStart, h.baseEnd])).toEqual([[1, 4]]);
  });
  it("has nothing to widen to where the paragraph is replaced whole", () => {
    expect(paraOf([ed(5, 6, ["Alone was here."])])).toBeNull();
    expect(paraOf([ed(1, 4, ["All new."])])).toBeNull();
  });
  it("stays as it was beside a conflict", () => {
    const segments = [ed(1, 2, ["One was here."]), conflict(3, 4)];
    expect(joinedHunks(base, segments)).toHaveLength(2);
    expect(paraOf(segments, 0)).toBeNull();
    expect(paraOf(segments, 1)).toBeNull();
  });
  it("breaks where the new wording has a blank line or a bullet, each sentence once", () => {
    const split = drawn(ed(2, 3, ["Two was here.", "", "Next is here."]));
    expect(kinds(split)).toEqual([
      ["adopted", "diff"],
      ["diff", "adopted"],
    ]);
    expect(paraOf([ed(2, 3, ["Two was here.", "", "Next is here."])])).toEqual([1, 4]);
    expect(kinds(drawn(ed(2, 3, ["- a bullet"])))).toEqual([["adopted"], ["diff"], ["adopted"]]);
  });
  it("keeps each owner on their own words", () => {
    const [a, b] = [ed(1, 2, ["One was here."], "a"), ed(3, 4, ["Three was here."], "b")];
    const [hunk, ...rest] = joinedHunks(base, [a, b]);
    expect(rest).toEqual([]);
    expect(hunk!.segments).toEqual([a, b]);
    const [block, ...more] = drawn(a, b);
    expect(more).toEqual([]);
    expect(block!.chunks.map((c) => (c.kind === "adopted" ? null : c.segment.from))).toEqual([["a"], null, ["b"]]);
  });
  it("keeps a heading rewrite apart from the change under it", () => {
    const segments = [ed(0, 1, ["## B"]), ed(1, 2, ["One was here."])];
    expect(joinedHunks(base, segments)).toHaveLength(2);
    expect(paraOf(segments, 0)).toBeNull();
    expect(paraOf(segments, 1)).toEqual([1, 4]);
    expect(paraOf([ed(2, 3, ["### New", "Two was here."])])).toBeNull();
  });
});

describe("blanks as words", () => {
  const defs = {
    B1: { label: "the number of days", candidates: [] },
    X: { label: " ", candidates: [] },
    B2: { label: "B2", candidates: [] },
  };
  it("reads as its label, and never as its name", () => {
    expect(blankWords("B1", defs.B1)).toBe("the number of days");
    for (const def of [undefined, defs.X]) expect(blankWords("B1", def)).toBe("to be chosen");
    expect(blankWords("B2", defs.B2)).toBe("to be chosen"); // filed with no label: the editor stores the name there
  });
  it("fills or names every blank of a plain line", () => {
    const line = "for more than [[B1]] days";
    expect(plainBlanks(line, () => undefined, defs)).toBe("for more than [the number of days] days");
    expect(plainBlanks(line, () => "seven", defs)).toBe("for more than seven days");
    expect(plainBlanks("[[B1]] or [[toString]]", (n) => (n === "B1" ? "$&" : undefined), defs)).toBe("$& or [to be chosen]");
    expect(plainBlanks("No blank.", () => "x")).toBe("No blank.");
  });
});

describe("paragraphPassages", () => {
  const base = ["## Rules", "### 2.4 The Shed", "One.", "Two.", "Three.", "", "### 2.5 The Hall", "Four.", "Five.", "", "Six."];
  const of = (...edits: Edit[]) => paragraphPassages(base, edits);

  it("gathers a sentence added to a paragraph and a new paragraph after it", () => {
    expect(of([3, 3, ["Added."]], [5, 5, ["", "New paragraph."]])).toEqual([
      { edits: [0, 1], current: ["One.", "Two.", "Three."], proposed: ["One.", "Added.", "Two.", "Three.", "", "New paragraph."] },
    ]);
  });
  it("gives the whole paragraph around a changed sentence, and one passage for each paragraph", () => {
    expect(of([2, 3, ["Uno."]], [8, 9, []])).toEqual([
      { edits: [0], current: ["One.", "Two.", "Three."], proposed: ["Uno.", "Two.", "Three."] },
      { edits: [1], current: ["Four.", "Five."], proposed: ["Four."] },
    ]);
    expect(of([2, 3, ["Uno."]], [4, 5, ["Tres."]])).toEqual([
      { edits: [0, 1], current: ["One.", "Two.", "Three."], proposed: ["Uno.", "Two.", "Tres."] },
    ]);
  });
  it("keeps a lone insertion with its context", () => {
    expect(of([5, 5, ["", "New paragraph."]])).toEqual([
      { edits: [0], current: [], proposed: ["", "New paragraph."], context: ["One.", "Two.", "Three."] },
    ]);
  });
  it("gives an insertion no context where another passage shows that paragraph changed", () => {
    expect(of([2, 2, ["New paragraph.", ""]], [2, 3, ["Uno."]])).toEqual([
      { edits: [0], current: [], proposed: ["New paragraph.", ""] },
      { edits: [1], current: ["One.", "Two.", "Three."], proposed: ["Uno.", "Two.", "Three."] },
    ]);
    // A change to some other paragraph takes nothing away.
    expect(of([2, 2, ["New paragraph.", ""]], [8, 9, []])[0]!.context).toEqual(["One.", "Two.", "Three."]);
  });
  it("gives two insertions beside one paragraph its context once", () => {
    expect(of([2, 2, ["Before.", ""]], [5, 5, ["", "After."]])).toEqual([
      { edits: [0], current: [], proposed: ["Before.", ""], context: ["One.", "Two.", "Three."] },
      { edits: [1], current: [], proposed: ["", "After."] },
    ]);
  });
  it("spans the paragraphs one edit reaches", () => {
    expect(of([8, 11, ["Cinco.", "", "Seis."]])).toEqual([
      { edits: [0], current: ["Four.", "Five.", "", "Six."], proposed: ["Four.", "Cinco.", "", "Seis."] },
    ]);
  });
  it("keeps a heading change on its own", () => {
    expect(of([1, 2, ["### 2.4 Sheds"]], [2, 3, ["Uno."]])).toEqual([
      { edits: [0], current: ["### 2.4 The Shed"], proposed: ["### 2.4 Sheds"] },
      { edits: [1], current: ["One.", "Two.", "Three."], proposed: ["Uno.", "Two.", "Three."] },
    ]);
  });
});

describe("a sentence that keeps one end", () => {
  const read = (old: string, next: string) =>
    sentenceDiff([old], [next]).map((p) => p.change[0] + ":" + p.tokens.map((t) => ("text" in t ? t.text : "_")).join(""));

  it("keeps its word marks, however much of the rest changed", () => {
    expect(read("The Board meets monthly.", "The Board meets in the common room on the second Tuesday of every month, at seven.")).toEqual([
      "s:The Board meets ",
      "d:monthly",
      "i:in the common room on the second Tuesday of every month, at seven",
      "s:.",
    ]);
    expect(read("Every member in good standing pays the yearly dues.", "Each home pays the yearly dues.")[2]).toBe(
      "s:pays the yearly dues.",
    );
  });

  it("is struck and added whole where it keeps no three words at either end", () => {
    for (const [old, next] of [
      ["The Board meets monthly.", "The Board shall gather in the common room on the second Tuesday."],
      ["The Board shall meet monthly.", "At seven The Board shall gather in the common room on every second Tuesday of the month."],
      ["Dues are paid by every member yearly.", "Fees and charges fall due for every member each spring without fail."],
    ] as const)
      expect(read(old, next)).toEqual([`d:${old}`, `i:${next}`]);
  });
});

describe("a sentence with too little left standing", () => {
  const read = (old: string, next: string) =>
    sentenceDiff([old], [next]).map((p) => p.change[0] + ":" + p.tokens.map((t) => ("text" in t ? t.text : "_")).join(""));

  it("is redrawn from the words it keeps at its start, where under half stay or three places change and two-thirds or less stay", () => {
    expect(
      read(
        'In these bylaws, "in writing" means on paper, signed, and sent by post or handed over in person.',
        'In these bylaws, "in writing" means on paper or by electronic mail, sent to the postal or electronic address the member has given the Secretary.',
      ),
    ).toEqual([
      's:In these bylaws, "in writing" means on paper',
      "d:, signed, and sent by post or handed over in person.",
      "i: or by electronic mail, sent to the postal or electronic address the member has given the Secretary.",
    ]);
    expect(
      read(
        "Executive Committee members must be sustaining members, and none may be registered to vote as a member of any other party.",
        "Executive Committee members must be both sustaining members and registered members.",
      ),
    ).toEqual([
      "s:Executive Committee members must be ",
      "d:sustaining members, and none may be registered to vote as a member of any other party.",
      "i:both sustaining members and registered members.",
    ]);
  });

  it("keeps an end of three words or more, and takes a shorter one into the redrawn run", () => {
    expect(
      read(
        "The top five candidates receiving a majority vote of the ballots cast shall be elected.",
        "The candidates receiving the largest vote total, provided that vote total is greater than or equal to the majority of ballots cast, shall be elected.",
      ),
    ).toEqual([
      "d:The top five candidates receiving a majority vote of the ballots cast",
      "i:The candidates receiving the largest vote total, provided that vote total is greater than or equal to the majority of ballots cast,",
      "s: shall be elected.",
    ]);
  });

  it("is redrawn where under half of its words stay, though few runs and letters changed", () => {
    const [old, next] = ["So it is that all of the intergovernmental telecommunications.", "Fund intergovernmental telecommunications."];
    expect(read(old, next)).toEqual([`d:${old}`, `i:${next}`]);
  });

  it("is redrawn at exactly two-thirds kept, and keeps word marks above it", () => {
    const old = "The Chair shall appoint three members to each committee.";
    expect(read(old, "The Secretary shall appoint four members to each board.")).toEqual([
      `d:${old}`,
      "i:The Secretary shall appoint four members to each board.",
    ]);
    expect(
      read(
        "The Chair shall appoint three members to each standing committee.",
        "The Secretary shall appoint four members to each standing board.",
      ).filter((p) => p.startsWith("d:")),
    ).toEqual(["d:Chair", "d:three", "d:committee"]);
  });

  it("keeps word marks for two one-word swaps in a short sentence", () => {
    for (const [old, next, struck] of [
      ["The Chair shall appoint three members.", "The Secretary shall appoint four members.", ["d:Chair", "d:three"]],
      ["No member shall vote by proxy.", "Any member may vote by proxy.", ["d:No", "d:shall"]],
    ] as const)
      expect(read(old, next).filter((p) => p.startsWith("d:"))).toEqual(struck);
  });

  it("keeps three words at both ends, and a blank inside what it redraws", () => {
    expect(
      read(
        "Members of the Board may only ever be removed by a formal vote of the convention in open session.",
        "Members of the Board can be dismissed whenever [[SHARE]] of delegates agree in open session.",
      ),
    ).toEqual([
      "s:Members of the Board ",
      "d:may only ever be removed by a formal vote of the convention",
      "i:can be dismissed whenever _ of delegates agree",
      "s: in open session.",
    ]);
  });

  it("strikes the old words before both paragraphs a redraw makes of one", () => {
    const parts = markedDiff(
      ["The annual fee is due from every member in March of each year, without any exception."],
      ["The annual fee is set by the committee.", "", "Members pay it when they join, without any exception."],
    );
    expect(parts.map((p) => p.change)).toEqual(["same", "del", "ins", "same"]);
    expect(parts[2]!.tokens.map((t) => ("text" in t ? t.text : "_")).join("")).toContain("\n\n");
  });

  it("parts a struck sentence from added words that open with a comma", () => {
    const parts = separated(
      sentenceDiff(
        ["Notice is given on paper or by electronic mail, sent to the address the member has given."],
        ["Notice is given on paper, signed, and sent by post or handed over in person."],
      ),
    );
    expect(parts.map((p) => p.change)).toEqual(["same", "del", "same", "ins"]);
  });

  it("keeps word marks where several small fixes leave most of it standing", () => {
    const parts = read(
      "The Secretary shall send a written notice of every regular meeting to each member of the Board at least ten days before the date set for it.",
      "The Secretary shall send a printed notice of every ordinary meeting to each member of the Board at least fifteen days before the date fixed for it.",
    );
    expect(parts.filter((p) => p.startsWith("d:"))).toEqual(["d:written", "d:regular", "d:ten", "d:set"]);
  });
});

it("puts no space before added punctuation: it belongs to the word before it", () => {
  const parts = separated(
    sentenceDiff(["Post it in each home and a notice on the door."], ["Post it in each home, a notice on the door."]),
  );
  expect(parts.map((p) => p.tokens.map((t) => ("text" in t ? t.text : "_")).join("")).join("|")).toBe(
    "Post it in each home| and|,| |a notice on the door.",
  );
});

describe("a paragraph break", () => {
  const read = (parts: DiffPart[]) =>
    parts.map((p) => p.change[0] + ":" + p.tokens.map((t) => ("text" in t ? t.text.replaceAll("\n", "/") : "_")).join(""));
  const inside = { before: true, after: true };

  it("is marked where a change adds one between sentences that stay", () => {
    expect(read(markedDiff(["One.", "Two."], ["One.", "", "Two."])).slice(0, 2)).toEqual(["s:One.", "i: ¶"]);
    expect(read(markedDiff([], ["New.", ""], inside))).toEqual(["i:New. ¶/"]);
    expect(read(markedDiff([], [""], inside))).toEqual(["i:¶"]);
  });

  it("is marked where a change takes out the one between them", () => {
    expect(read(markedDiff([""], [], inside))).toEqual(["d:¶"]);
    expect(read(markedDiff(["One.", "", "Two."], ["One.", "Two."])).slice(0, 2)).toEqual(["s:One.", "d: ¶"]);
  });

  it("is not marked around a paragraph new or struck as a whole, a list, or where one stays", () => {
    for (const [old, next, beside] of [
      [[], ["", "New."], { before: true, after: false }],
      [[], ["New.", ""], { before: false, after: true }],
      [["Old.", "", "Older."], [], { before: false, after: false }],
      [["One."], ["One:", "", "(a) first;", "", "(b) second."], inside],
      [["One.", "", "Two."], ["One.", "", "New.", "", "Two."], undefined],
      [["One."], ["### New", "", "One."], inside],
    ] as const)
      expect(read(markedDiff([...old], [...next], beside)).join()).not.toContain("¶");
  });

  it("knows which neighbours run on into a change", () => {
    const lines = ["## A", "One.", "Two.", "", "(a) item", "Three."];
    expect(besideOf(lines, [2, 2])).toEqual({ before: true, after: true });
    expect(besideOf(lines, [1, 1])).toEqual({ before: false, after: true });
    expect(besideOf(lines, [3, 4])).toEqual({ before: true, after: false });
    expect(besideOf(lines, [6, 6])).toEqual({ before: true, after: false });
  });

  it("alone, is shown between the sentences it parts", () => {
    const [only, ...more] = changedSentences(["One.", "Two."], ["One.", "", "Two."]);
    expect(more).toEqual([]);
    expect(read(only!).join("")).toMatch(/^s:One\.i: ¶.*Two\.$/);
    expect(changedSentences(["One.", "", "Two."], ["One.", "", "", "Two."])).toEqual([]);
  });

  it("is drawn inside the paragraph a change is drawn in", () => {
    const base = ["## A", "One.", "Two.", "Three."];
    const texts = (at: [number, number], lines: string[]) =>
      continuedBlocks(base, [1, 4], [{ kind: "edit", base: at, lines, from: ["1"] }]).map((b) =>
        b.chunks.map((c) => (c.kind === "adopted" ? base[c.line] : c.kind === "added" ? `+${c.text}` : read(c.parts).join())),
      );
    expect(texts([2, 2], [""])).toEqual([
      ["One.", "+¶"],
      ["Two.", "Three."],
    ]);
    expect(texts([2, 2], ["New.", ""])).toEqual([
      ["One.", "+New.", "+¶"],
      ["Two.", "Three."],
    ]);
    expect(texts([4, 4], ["New.", "", "Paragraph."]).flat()).not.toContain("+¶");
    expect(texts([2, 3], ["Second.", ""]).flat().join()).toContain("¶");
  });
});

describe("a passage's added sentence", () => {
  const base = ["## A", "One.", "Two.", "", "Three.", "", "## B"];

  it("prints with the paragraph it joins, as it stands and as it will read", () => {
    expect(paragraphPassages(base, [[3, 3, ["Added."]]])).toEqual([
      { edits: [0], current: ["One.", "Two."], proposed: ["One.", "Two.", "Added."] },
    ]);
    expect(paragraphPassages(base, [[2, 2, ["Between."]]])[0]!.proposed).toEqual(["One.", "Between.", "Two."]);
    expect(paragraphPassages(base, [[4, 4, ["First."]]])[0]!.current).toEqual(["Three."]);
  });

  it("keeps the paragraph beside it as context only where it is a paragraph of its own", () => {
    expect(paragraphPassages(base, [[4, 4, ["New one.", ""]]])).toEqual([
      { edits: [0], current: [], proposed: ["New one.", ""], context: ["One.", "Two."] },
    ]);
    expect(paragraphPassages(base, [[6, 6, ["### New", "Words.", ""]]])[0]).toMatchObject({ current: [], context: ["Three."] });
  });
});

it("says unchanged policies, not policys", () => {
  const lines = ["## A", "### One", "Text.", "", "### Two", "More.", "", "### Three", "Last."];
  const structure = { level1: "Part", level2: "Policy" } as unknown as Parameters<typeof unchangedLabel>[3];
  expect(unchangedLabel(lines, 1, 7, structure)).toBe("2 unchanged policies");
  expect(unchangedLabel(lines, 1, 3, structure)).toBe("1 unchanged policy");
});

describe("naming who made each changed place", () => {
  const part = (change: DiffPart["change"], text: string, owners?: string[]): DiffPart => ({
    change,
    tokens: [{ text }],
    ...(owners && { owners }),
  });

  it("names a struck and added pair once, after the added words", () => {
    const parts = [part("same", "by "), part("del", "mail", ["4.4"]), part("same", " "), part("ins", "email", ["4.4"])];
    expect(creditedAfter(parts)).toEqual([null, null, null, ["4.4"]]);
  });

  it("does not name a struck run of spaces alone, which is drawn as nothing", () => {
    expect(creditedAfter([part("del", "  ", ["7"]), part("same", "ballot.")])).toEqual([null, null]);
  });

  it("names a lone strike, each of two owners side by side, and nothing unowned", () => {
    expect(creditedAfter([part("del", "paper", ["7"]), part("same", " ballot.")])).toEqual([["7"], null]);
    expect(creditedAfter([part("ins", "one", ["4.0"]), part("same", " "), part("ins", "two", ["4.2"])])).toEqual([["4.0"], null, ["4.2"]]);
    expect(creditedAfter([part("ins", "one")])).toEqual([null]);
  });
});
