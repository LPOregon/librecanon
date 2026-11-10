import { describe, expect, it } from "vitest";
import { isShortItem, newBranchFor, normalizeBody, splitSentences } from "./split";
import { editedDocLines } from "../../screens/Editor";
describe("splitSentences", () => {
  it("keeps Sec. and U.S. together (bylaws2md.py cases)", () => {
    expect(splitSentences("See Sec. 5. Meetings convene.")).toEqual([
      "See Sec. 5.",
      "Meetings convene.",
    ]);
    expect(splitSentences("U.S. members vote. Dues lapse.")).toEqual([
      "U.S. members vote.",
      "Dues lapse.",
    ]);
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
    const base = "Dues lapse.\n";
    const { lines } = editedDocLines(base, "Dues lapse.", "(a) First claim. Second claim.");
    expect(lines).toContain("(a) First claim. Second claim.");
  });
});

describe("normalizeBody", () => {
  it("collapses double blanks and drops a leading blank", () => {
    expect(normalizeBody(["", "a", "", "", "b", ""])).toEqual(["a", "", "b"]);
  });
});

describe("newBranchFor", () => {
  it("builds the SPEC §5 branch name", () => {
    expect(newBranchFor("lpo", "lpo/", "4.2", "x")).toBe("lpo/p/4.2-x");
  });
});
