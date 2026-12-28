import { describe, expect, it } from "vitest";
import {
  defaultTitle,
  amendmentTitle,
  blankNamesIn,
  checkBlank,
  credit,
  fillBlank,
  fillProblem,
  groundOf,
  standsOn,
  stillMarked,
  headingText,
  nextBlankName,
  openAdvice,
  placeLabel,
  readDraft,
  sectionParts,
  sectionWording,
  touches,
  typedDirty,
  usesOutside,
  widened,
  withKept,
  type Passage,
} from "./passage";
import { LOCAL, type Comparison } from "./workbench";

const store = (value: string | null) => ({ getItem: () => value });
const passage = (over: Partial<Passage> = {}): Passage => ({
  key: 1,
  seed: { docId: "bylaws", start: 4, end: 6 },
  kind: "wording",
  text: null,
  from: "",
  span: null,
  filed: [],
  heading: "",
  initial: "",
  draft: "k",
  ...over,
});

describe("readDraft", () => {
  it("is null when nothing is stored, the value is not JSON, or it is not an object", () => {
    expect(readDraft("k", 9, store(null))).toBeNull();
    expect(readDraft("k", 9, store("{"))).toBeNull();
    expect(readDraft("k", 9, store("3"))).toBeNull();
  });
  it("keeps a span that fits the text it was written on and drops one that does not", () => {
    expect(readDraft("k", 9, store('{"text":"a","span":[2,5]}'))?.span).toEqual([2, 5]);
    expect(readDraft("k", 9, store('{"text":"a","span":[2,10]}'))).not.toHaveProperty("span");
    expect(readDraft("k", 9, store('{"text":"a","span":[5,2]}'))).not.toHaveProperty("span");
    expect(readDraft("k", 9, store('{"text":"a","span":[-1,2]}'))).not.toHaveProperty("span");
  });
  it("keeps only well-formed filed pieces", () => {
    const filed = [{ before: "a", after: "b", n: 1, id: "3" }, { before: "a", after: "b", n: -1, id: "3" }, { before: 1 }, null];
    expect(readDraft("k", 9, store(JSON.stringify({ text: "x", filed })))?.filed).toEqual([{ before: "a", after: "b", n: 1, id: "3" }]);
  });
  it("keeps the words a passage stood on, and nothing else in their place", () => {
    expect(readDraft("k", 9, store('{"text":"a","ground":"One."}'))?.ground).toBe("One.");
    expect(readDraft("k", 9, store('{"text":"a","ground":1}'))).not.toHaveProperty("ground");
  });
  it("keeps the seeded words a strike or wider box took in only as a list of strings, and the rest of the draft either way", () => {
    expect(readDraft("k", 9, store('{"text":"a","over":["x",""]}'))?.over).toEqual(["x", ""]);
    for (const over of ['"x"', "[1]", '["x",null]', '{"0":"x"}', "null"]) {
      const saved = readDraft("k", 9, store(`{"text":"a","over":${over}}`));
      expect(saved?.over).toBeUndefined();
      expect(saved?.text).toBe("a");
    }
  });
  it("reads a throwing storage as no draft", () => {
    expect(
      readDraft("k", 9, {
        getItem: () => {
          throw new Error("blocked");
        },
      }),
    ).toBeNull();
  });
});

describe("withKept", () => {
  const seed = (start: number, end: number, more: object = {}) => ({ docId: "d", start, end, ...more });
  it("opens a kept passage in place of one it holds, and the others beside it", () => {
    const [wide, far] = [seed(1, 6), seed(9, 10)];
    expect(withKept([seed(2, 3), seed(4, 5)], [wide, far])).toEqual({ open: [wide, far], aside: [] });
  });
  it("never puts a narrower one, or one over words asked for, in place of what was asked", () => {
    const narrow = seed(2, 3);
    expect(withKept([seed(1, 6)], [narrow])).toEqual({ open: [seed(1, 6)], aside: [narrow] });
  });
  it("opens a strike or a wider box over words the editor opened with only where it was made over those words", () => {
    const asked = seed(2, 3, { text: "Theirs." });
    for (const kept of [seed(1, 6, { over: ["Theirs."] }), seed(2, 3, { strike: true, over: ["Old.", "Theirs."] })])
      expect(withKept([asked], [kept])).toEqual({ open: [kept], aside: [] });
    for (const kept of [seed(1, 6), seed(1, 6, { over: ["Theirs, as it was."] })])
      expect(withKept([asked], [kept])).toEqual({ open: [asked], aside: [kept] });
  });
  it("sets aside one that may replace only some of what it touches, and puts one that may in the first one's place", () => {
    const [plain, seeded, far] = [seed(2, 3), seed(4, 5, { text: "Theirs." }), seed(9, 10)];
    const wide = seed(1, 6);
    expect(withKept([plain, seeded], [wide])).toEqual({ open: [plain, seeded], aside: [wide] });
    const over = seed(1, 6, { over: ["Theirs."] });
    expect(withKept([plain, seeded, far], [over])).toEqual({ open: [over, far], aside: [] });
  });
  it("opens a kept section or strike beside the rest", () => {
    const [section, strike] = [seed(8, 8, { section: true }), seed(10, 12, { strike: true })];
    expect(withKept([seed(2, 3)], [section, strike]).open).toEqual([seed(2, 3), section, strike]);
  });
});

describe("standsOn", () => {
  // Typed on lines 3 to 5 of a parent's text, whose author then put two lines in above them.
  const before = ["# T", "", "Alpha.", "Gamma.", "Delta."];
  const after = ["# T", "", "New.", "Newer.", "Alpha.", "Gamma.", "Delta."];
  it("is true only while the lines a stored passage was typed on read the same", () => {
    expect(standsOn({ ground: "Gamma. Delta." }, before, { start: 3, end: 5 })).toBe(true);
    expect(standsOn({ ground: "Gamma. Delta." }, after, { start: 3, end: 5 })).toBe(false);
    expect(standsOn({ ground: "Gamma. Delta." }, before, { start: 3, end: 9 })).toBe(false);
    expect(standsOn({}, after, { start: 3, end: 5 })).toBe(true);
    const place = { start: 5, end: 5 };
    expect(standsOn({ ground: groundOf(before, place) }, before, place)).toBe(true);
    expect(standsOn({ ground: groundOf(before, place) }, after, place)).toBe(false);
  });
});

describe("touches", () => {
  it("overlapping lines of one document touch, adjacent ones do not", () => {
    expect(touches({ docId: "a", start: 2, end: 5 }, { docId: "a", start: 4, end: 8 })).toBe(true);
    expect(touches({ docId: "a", start: 2, end: 4 }, { docId: "a", start: 4, end: 8 })).toBe(false);
    expect(touches({ docId: "a", start: 2, end: 5 }, { docId: "b", start: 2, end: 5 })).toBe(false);
  });
  it("two insertions touch only at the same line", () => {
    expect(touches({ docId: "a", start: 3, end: 3 }, { docId: "a", start: 3, end: 3 })).toBe(true);
    expect(touches({ docId: "a", start: 3, end: 3 }, { docId: "a", start: 4, end: 4 })).toBe(false);
  });
});

describe("widened", () => {
  const lines = ["A one.", "B two.", "C three.", "D four.", "E five."];
  it("covers every old passage and the seed, with typed text in its place", () => {
    const olds = [
      { start: 1, end: 2, text: "B changed." },
      { start: 3, end: 4, text: null },
    ];
    expect(widened(lines, olds, { start: 2, end: 3 })).toEqual({ start: 1, end: 4, text: "B changed. C three. D four." });
  });
  it("has no text of its own when nothing was typed", () => {
    const olds = [
      { start: 1, end: 2, text: null },
      { start: 3, end: 4, text: null },
    ];
    expect(widened(lines, olds, { start: 0, end: 5 })).toEqual({ start: 0, end: 5, text: null });
  });
  it("leaves an old passage that already holds the seed as it is", () => {
    const old = { start: 1, end: 4, text: "Typed  by hand.\nAs is." };
    expect(widened(lines, [old], { start: 2, end: 3 })).toEqual(old);
  });
  it("keeps every line of typed text longer than its range, and of two passages", () => {
    const olds = [
      { start: 3, end: 4, text: "D new." },
      { start: 1, end: 2, text: "B new. And more.\n\n- an item\n- another" },
    ];
    expect(widened(lines, olds, { start: 0, end: 5 }).text).toBe(
      "A one. B new. And more.\n\n- an item\n- another\nC three. D new. E five.",
    );
  });
  it("leaves out struck wording and one of the blank lines around it", () => {
    const paragraphs = ["A one.", "", "B two.", "", "C three."];
    expect(widened(paragraphs, [{ start: 2, end: 3, text: "" }], { start: 0, end: 5 }).text).toBe("A one.\n\nC three.");
  });
});

describe("typedDirty and sectionWording", () => {
  it("a wording passage is dirty once typed text differs from the current wording", () => {
    expect(typedDirty(passage(), "x")).toBe(false);
    expect(typedDirty(passage({ text: "x" }), "x")).toBe(false);
    expect(typedDirty(passage({ text: "y" }), "x")).toBe(true);
  });
  it("a section passage is dirty once it has a heading or text", () => {
    expect(typedDirty(passage({ kind: "section", text: "" }), "")).toBe(false);
    expect(typedDirty(passage({ kind: "section", text: "", heading: "Dues" }), "")).toBe(true);
  });
  it("a section is written at the level its seed asks for and is empty without a heading", () => {
    expect(headingText("  ## Dues   and fees ")).toBe("Dues and fees");
    expect(sectionWording(passage({ kind: "section", heading: "Dues", text: " Pay. " }))).toBe("### Dues\n\nPay.");
    expect(sectionWording(passage({ kind: "section", seed: { docId: "b", start: 1, end: 1, section: "article" }, heading: "Dues" }))).toBe(
      "## Dues",
    );
    expect(sectionWording(passage({ kind: "section", text: "orphan" }))).toBe("");
  });
});

describe("a new section whose heading is typed with its wording", () => {
  const typed = (text: string, heading = "", section: true | "article" = true) =>
    passage({ kind: "section", seed: { docId: "d", start: 3, end: 3, section }, text, heading });
  it("takes a heading line at the top of the wording as its heading, at the level it goes in at", () => {
    expect(sectionParts(typed("### Candles\n\nNone are lit."))).toEqual({ heading: "Candles", text: "None are lit." });
    expect(sectionWording(typed("## Candles\n\nNone are lit.", "", "article"))).toBe("## Candles\n\nNone are lit.");
    expect(sectionWording(typed("# Candles\n\nNone are lit.", "", "article"))).toBe("## Candles\n\nNone are lit.");
  });
  it("asks for a heading when the line is of another level: a new article's first section, or a line that opens with a number sign", () => {
    const article = "### Section 1. Name\n\nThe name.";
    expect(sectionParts(typed(article, "", "article"))).toEqual({ heading: "", text: article });
    expect(sectionParts(typed("# is the number sign."))).toEqual({ heading: "", text: "# is the number sign." });
    expect(sectionWording(typed("## Candles\n\nNone."))).toBe("");
  });
  it("leaves the wording alone when the heading has its own box filled, or there is no heading line", () => {
    expect(sectionParts(typed("### Lamps\n\nNone.", "Candles"))).toEqual({ heading: "Candles", text: "### Lamps\n\nNone." });
    expect(sectionParts(typed("#1 rule: none."))).toEqual({ heading: "", text: "#1 rule: none." });
    expect(sectionWording(typed("None are lit."))).toBe("");
  });
});

describe("placeLabel", () => {
  const lines = ["## Platform", "", "### 3.9 Libraries", "", "One.", "Two.", "", "Three.", "", "### 3.10 Parks", "", "Four."];
  it("names the heading and the paragraph the lines sit in", () => {
    expect(placeLabel(lines, [4, 5])).toBe("3.9 Libraries: first paragraph");
    expect(placeLabel(lines, [6, 8])).toBe("3.9 Libraries: second paragraph");
  });
  it("names the heading alone over two paragraphs, or where there is only one", () => {
    expect(placeLabel(lines, [4, 8])).toBe("3.9 Libraries");
    expect(placeLabel(lines, [11, 12])).toBe("3.10 Parks");
  });
  it("names the section that wording added at its end goes into, not the next one", () => {
    expect(placeLabel(lines, [9, 9])).toBe("3.9 Libraries");
  });
  it("is null before the first heading", () => {
    expect(placeLabel(["Preamble."], [0, 1])).toBeNull();
  });
});

describe("defaultTitle", () => {
  const titleOf = (text: string, structure: object | undefined, seed: object) =>
    defaultTitle(
      { documents: [{ id: "d", base: { text } }], config: { documents: [{ id: "d", structure }] } } as unknown as Parameters<
        typeof defaultTitle
      >[0],
      { docId: "d", ...seed } as Parameters<typeof defaultTitle>[1],
    );
  it("needs no article chosen for the unit's name", () => {
    expect(titleOf("## Article I\n\n### Section 1. Name\nThe name.", undefined, { start: 4, end: 4, section: "article" })).toBe(
      "Add a new article after Art. I",
    );
  });
  it("says which rule a new one goes after, or before when it goes above the first", () => {
    const rules = "# House Rules\n\n## 1. Living Here\n\n### 1.5 Smoking\n\nNo smoking.\n\n## 2. Shared Places\n";
    const structure = { level1: "Section", level2: "Rule", numbering: "decimal" };
    const after = titleOf(rules, structure, { start: 8, end: 8, section: true });
    expect(after).toMatch(/^Add a new rule after 1\. Living Here .*1\.5/);
    expect(titleOf(rules, structure, { start: 2, end: 2, section: "article" })).toBe("Add a new section before 1. Living Here");
    expect(titleOf("No headings here.", structure, { start: 1, end: 1, section: true })).toBe("Add a new rule");
  });
});

describe("amendmentTitle", () => {
  const lines = ["# Bylaws", "", "## Article I", "", "### Section 1. Name", "The name."];
  const structure = undefined;
  it("names the proposal alone when there is no passage", () => {
    expect(amendmentTitle("7", lines, structure, undefined, "Bylaws")).toBe("Amendment to #7");
  });
  it("names the heading above the passage, or the document when there is none", () => {
    expect(amendmentTitle("7", lines, structure, 5, "Bylaws")).toContain("Amendment to #7: ");
    expect(amendmentTitle("7", ["plain"], structure, 0, "Bylaws")).toBe("Amendment to #7: Bylaws");
  });
  it("names the section a passage opens when it starts on the blank line before it", () => {
    const two = [...lines, "", "### Section 2. Seal", "The seal."];
    expect(amendmentTitle("7", two, structure, 6, "Bylaws")).toContain("Section 2");
  });
  it("cuts a long label to 80 characters", () => {
    expect(amendmentTitle("7", ["plain"], structure, 0, "x".repeat(200)).length).toBe("Amendment to #7: ".length + 80);
  });
});

describe("credit and openAdvice", () => {
  const view = (conflicts: Array<{ sides: Array<{ id: string }> }>) =>
    ({ contributors: [LOCAL, "4", "5"], view: { conflicts } }) as unknown as Comparison;
  it("credits everyone but the proposal the editor is written against", () => {
    expect(credit(view([]), "4")).toBe("your wording, #5");
    expect(credit({ contributors: [], view: { conflicts: [] } } as unknown as Comparison, undefined)).toBe("the wording you started from");
  });
  it("says to untick or reword when the member's wording conflicts with a proposal", () => {
    expect(openAdvice(view([{ sides: [{ id: LOCAL }, { id: "5" }] }]), "4")).toBe(
      "Your wording and #5 change the same text: untick it, or reword yours.",
    );
    expect(openAdvice(view([{ sides: [{ id: LOCAL }, { id: "5" }, { id: "6" }] }]), "4")).toContain("untick them");
  });
  it("says to reword when the only conflict is with the text itself, and to choose a version for conflicts among proposals", () => {
    expect(openAdvice(view([{ sides: [{ id: LOCAL }] }]), "4")).toBe("Your wording conflicts with the text here: reword yours.");
    expect(openAdvice(view([{ sides: [{ id: "5" }, { id: "6" }] }]), "4")).toBe("Choose a version under Selected changes, or reword it.");
  });
});

describe("blanks", () => {
  it("tidies a card or says what is wrong with it", () => {
    expect(checkBlank({ label: "  Which   day ", options: [" Mon ", "", "Tue"] })).toEqual({ label: "Which day", options: ["Mon", "Tue"] });
    expect(checkBlank({ label: " ", options: ["a"] })).toEqual({ error: "Say what is being chosen." });
    expect(checkBlank({ label: "x".repeat(201), options: ["a"] })).toHaveProperty("error");
    expect(checkBlank({ label: "x", options: [" "] })).toEqual({ error: "Give at least one option." });
    expect(checkBlank({ label: "x", options: ["y".repeat(101)] })).toHaveProperty("error");
    expect(checkBlank({ label: "x", options: Array.from({ length: 21 }, (_, i) => `o${i}`) })).toHaveProperty("error");
  });
  it("puts the value chosen in every use of one blank, as typed", () => {
    expect(fillBlank("no more than [[nights]] nights, [[nights]] in all; fee [[fee]]", "nights", "21")).toBe(
      "no more than 21 nights, 21 in all; fee [[fee]]",
    );
    expect(fillBlank("fee [[fee]]", "fee", "$5")).toBe("fee $5");
    expect(fillBlank("fee [[fee]]", "fee", "$&")).toBe("fee $&");
  });
  it("refuses a value that would leave a marker behind", () => {
    expect(fillProblem("21")).toBeNull();
    expect(fillProblem("[21]")).toBeNull();
    for (const value of ["[[nights]]", "21]]", "[[21"]) expect(fillProblem(value)).toMatch(/double brackets/);
  });
  it("finds a filled blank still marked anywhere in what is sent, in a document or change that is not open too", () => {
    const texts = ["At most 21 nights.", "# Rules\n\nStay [[nights]] nights.\n"];
    expect(stillMarked(texts, ["nights", "fee"])).toEqual(["nights"]);
    expect(stillMarked(texts.slice(0, 1), ["nights"])).toEqual([]);
  });
  it("finds the lines that use a blank outside what is open, one range for sentences side by side", () => {
    const lines = ["Stay [[n]] nights.", "Or [[n]].", "", "None.", "At most [[n]].", "Fee [[m]]."];
    expect(usesOutside(lines, "n", [])).toEqual([
      [0, 2],
      [4, 5],
    ]);
    expect(usesOutside(lines, "n", [[0, 1]])).toEqual([
      [1, 2],
      [4, 5],
    ]);
    expect(usesOutside(lines, "n", [[0, 6]])).toEqual([]);
  });
  it("finds the names a text uses and hands out the next free one", () => {
    expect(blankNamesIn("Meet on [[B1]] or [[B3]].")).toEqual(["B1", "B3"]);
    expect(nextBlankName(new Set(["B1", "B2", "B4"]))).toBe("B3");
    expect(nextBlankName(new Set())).toBe("B1");
  });
});
