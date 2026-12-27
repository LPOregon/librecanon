import { describe, expect, it } from "vitest";
import {
  defaultTitle,
  amendmentTitle,
  blankNamesIn,
  checkBlank,
  credit,
  headingText,
  nextBlankName,
  openAdvice,
  placeLabel,
  readDraft,
  sectionWording,
  touches,
  typedDirty,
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
  it("needs no article chosen for the unit's name", () => {
    const set = {
      documents: [{ id: "d", base: { text: "## Article I\n\n### Section 1. Name\nThe name." } }],
      config: { documents: [{ id: "d" }] },
    };
    const seed = { docId: "d", start: 3, end: 3, section: "article" };
    expect(
      defaultTitle(set as unknown as Parameters<typeof defaultTitle>[0], seed as unknown as Parameters<typeof defaultTitle>[1]),
    ).toMatch(/^Add a new article near /);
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
  it("finds the names a text uses and hands out the next free one", () => {
    expect(blankNamesIn("Meet on [[B1]] or [[B3]].")).toEqual(["B1", "B3"]);
    expect(nextBlankName(new Set(["B1", "B2", "B4"]))).toBe("B3");
    expect(nextBlankName(new Set())).toBe("B1");
  });
});
