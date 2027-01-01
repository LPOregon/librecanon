import { describe, expect, it } from "vitest";
import type { Edit } from "./merge/merge";
import type { Provision } from "./structuralNumbering";
import { formalStatement, renumberingStatement } from "./notice";

const base = [
  "# Bylaws",
  "## Article IV – Meetings",
  "### Section 2. Annual meeting",
  "The annual meeting is held on the second Tuesday in March.",
  "Members are notified in March.",
];
const st = (e: Edit, title: string | null = null) => formalStatement(base, e, title);

describe("formal statement of an amendment (RONR 57:14)", () => {
  it("is RONR 57:14's own form for a repeated word", () =>
    expect(st([3, 4, ["The annual meeting is held on the second Tuesday in April."]])).toBe(
      "To amend Article IV, Section 2, by striking out “March” and inserting “April” after the words “second Tuesday in”.",
    ));
  it("inserts words after a unique run", () =>
    expect(st([4, 5, ["Members are notified by mail in March."]])).toBe(
      "To amend Article IV, Section 2, by inserting “by mail” after the words “Members are notified”.",
    ));
  it("adds words at the end of a sentence", () =>
    expect(st([4, 5, ["Members are notified in March by mail."]])).toBe(
      "To amend Article IV, Section 2, by adding “by mail” after the words “notified in March”.",
    ));
  it("keeps a blank marker raw", () =>
    expect(st([4, 5, ["Members are notified by [[method]] in March."]])).toContain("inserting “by [[method]]”"));
  it("inserts a whole sentence after the previous one", () =>
    expect(st([5, 5, ["Notice is sent by mail."]])).toBe(
      "To amend Article IV, Section 2, by inserting the sentence “Notice is sent by mail.” after the sentence “Members are notified in March.”",
    ));
  it("inserts at the beginning when a heading precedes", () =>
    expect(st([3, 3, ["Meetings are open."]])).toBe(
      "To amend Article IV, Section 2, by inserting at its beginning the sentence “Meetings are open.”",
    ));
  it("strikes a whole sentence", () =>
    expect(st([4, 5, []])).toBe("To amend Article IV, Section 2, by striking out the sentence “Members are notified in March.”"));
  it("quotes a heading without its marker", () =>
    expect(st([2, 3, ["### Section 2. Yearly meeting"]])).toBe(
      "To amend Article IV, Section 2, by striking out “Section 2. Annual meeting” and inserting “Section 2. Yearly meeting”.",
    ));
  it("cites unlabelled ### headings by the document's own unit word and groups them", () =>
    expect(
      formalStatement(
        ["## Section 1 – Housing", "### 3. Rent", "Rent is fair.", "### 4. Deposits", "Deposits are fair."],
        [2, 5, ["Rent and deposits are fair."]],
        null,
        "Plank",
      ),
    ).toContain("Section 1, Planks 3 and 4"));
  it("makes it plural so in a renumbering too", () => {
    const moved = (id: string, adoptedLabel: string, resultLabel: string) => ({ id, adoptedLabel, resultLabel }) as unknown as Provision;
    expect(renumberingStatement([moved("a", "Policy 3", "Policy 4"), moved("b", "Policy 4", "Policy 5")], "Policy")).toBe(
      "Renumber Policies 3 and 4 as Policies 4 and 5, respectively.",
    );
  });
  it("makes a unit word that ends in y plural as English does", () =>
    expect(
      formalStatement(
        ["## Part 1 – Money", "### 3. Rent", "Rent is fair.", "### 4. Deposits", "Deposits are fair."],
        [2, 5, ["Rent and deposits are fair."]],
        null,
        "Policy",
      ),
    ).toContain("Part 1, Policies 3 and 4"));
  it("cites the article alone, without a comma, for article-level text", () =>
    expect(formalStatement(["## Article IV – Meetings", "Meetings are public."], [1, 2, []], null)).toBe(
      "To amend Article IV by striking out the sentence “Meetings are public.”",
    ));
  it("strikes out and inserts the whole sentence when words change in two places (12:47)", () =>
    expect(st([3, 4, ["The yearly meeting is held on the second Tuesday in April."]])).toBe(
      "To amend Article IV, Section 2, by striking out the sentence “The annual meeting is held on the second Tuesday in March.” and inserting the sentence “The yearly meeting is held on the second Tuesday in April.”",
    ));
  it("states nothing odd for an edit that changes nothing or only spacing", () => {
    expect(st([4, 5, ["Members are notified in March."]])).toMatch(/^To amend Article IV, Section 2, by /);
    expect(st([4, 5, ["Members are notified  in March."]])).not.toContain("“”");
  });
  it("names the place a renamed heading is in, not the section above it", () => {
    const b = [...base, "### Section 3. Quorum", "A quorum is ten."];
    expect(formalStatement(b, [5, 6, ["### Section 3. Quorum rules"]], null)).toBe(
      "To amend Article IV, Section 3, by striking out “Section 3. Quorum” and inserting “Section 3. Quorum rules”.",
    );
  });
  it("joins the sections of one article", () => {
    const b = [...base, "### Section 3. Quorum", "A quorum is ten."];
    expect(formalStatement(b, [4, 7, []], null)).toMatch(/^To amend Article IV, Sections 2 and 3, by striking out /);
  });
  it("does not count a word inside another word as a repeat", () => {
    const b = ["## Article I – A", "### Section 1. Name", "Members vote on Sections only."];
    expect(formalStatement(b, [2, 3, ["Members vote at Sections only."]], null)).toBe(
      "To amend Article I, Section 1, by striking out “on” and inserting “at”.",
    );
  });
  it("names the document when asked", () => expect(st([4, 5, []], "Bylaws")).toMatch(/^To amend Bylaws, Article IV, Section 2, by /));
  it("never says substitute", () => expect(st([3, 5, ["One.", "Two.", "Three."]])).not.toMatch(/substitut/i));
});

describe("repeated text (RONR 57:10-14)", () => {
  const twice = ["## Article IV – Meetings", "### Section 2. Voting", "Members may vote.", "Officers are elected.", "Members may vote."];
  const at = (e: Edit) => formalStatement(twice, e, null);
  it("names which of two identical sentences a word change is in", () => {
    expect(at([2, 3, ["Members shall vote."]])).toBe(
      "To amend Article IV, Section 2, by striking out “may” and inserting “shall” in the first sentence.",
    );
    expect(at([4, 5, ["Members shall vote."]])).toBe(
      "To amend Article IV, Section 2, by striking out “may” and inserting “shall” in the third sentence.",
    );
  });
  it("names which identical sentence is struck out, or which one an insertion follows", () => {
    expect(at([4, 5, []])).toBe("To amend Article IV, Section 2, by striking out the third sentence “Members may vote.”");
    expect(at([3, 3, ["Proxies are allowed."]])).toBe(
      "To amend Article IV, Section 2, by inserting the sentence “Proxies are allowed.” after the first sentence “Members may vote.”",
    );
    expect(at([2, 2, ["Proxies are allowed."]])).toBe(
      "To amend Article IV, Section 2, by inserting at its beginning the sentence “Proxies are allowed.”",
    );
  });
  it("numbers a run of struck sentences that repeats", () => {
    const b = ["### Section 1. A", "One.", "Two.", "One.", "Two."];
    expect(formalStatement(b, [3, 5, []], null)).toBe("To amend the text by striking out the third and fourth sentences “One. Two.”");
  });
  it("locates a repeated word within the numbered sentence", () => {
    const b = ["### Section 1. A", "Members may vote or may abstain.", "Members may vote or may abstain."];
    expect(formalStatement(b, [2, 3, ["Members may vote or shall abstain."]], null)).toBe(
      "To amend the text by striking out “may” and inserting “shall” after the words “may vote or” in the second sentence.",
    );
  });
  it("strikes out the sentence when no words locate the change even within it", () => {
    const b = ["### Section 1. A", "a b a b", "a b a b"];
    expect(formalStatement(b, [1, 2, ["a b c a b"]], null)).toBe(
      "To amend the text by striking out the first sentence “a b a b” and inserting the sentence “a b c a b”.",
    );
  });
  it("keeps a punctuation mark that occurs once unplaced, and places one that repeats", () => {
    const one = ["### Section 1. A", "Members may vote, and officers may not."];
    expect(formalStatement(one, [1, 2, ["Members may vote; and officers may not."]], null)).toBe(
      "To amend the text by striking out “,” and inserting “;”.",
    );
    const two = ["### Section 1. A", "Members may vote, and officers, if elected, may not."];
    expect(formalStatement(two, [1, 2, ["Members may vote; and officers, if elected, may not."]], null)).toBe(
      "To amend the text by striking out “,” and inserting “;” after the words “Members may vote”.",
    );
  });
  it("locates a change by the words after it when the words before it repeat", () => {
    const b = ["### Section 1. A", "The chair may act.", "The chair may act alone."];
    expect(formalStatement(b, [2, 3, ["The chair may act quickly alone."]], null)).toBe(
      "To amend the text by inserting “quickly” before the words “alone.”",
    );
  });
  it("numbers past the tenth sentence and does not count a deeper heading as one", () => {
    const b = [
      "### Section 1. A",
      "#### Notes",
      ...Array.from({ length: 10 }, (_, i) => `Filler ${i}.`),
      "Members may vote.",
      "Members may vote.",
    ];
    expect(formalStatement(b, [12, 13, ["Members shall vote."]], null)).toMatch(/ in the 11th sentence\.$/);
  });
});
