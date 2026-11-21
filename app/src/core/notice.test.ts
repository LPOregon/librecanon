import { describe, expect, it } from "vitest";
import type { Edit } from "./merge/merge";
import { formalStatement } from "./notice";

const base = ["# Bylaws", "## Article IV – Meetings", "### Section 2. Annual meeting",
  "The annual meeting is held on the second Tuesday in March.", "Members are notified in March."];
const st = (e: Edit, title: string | null = null) => formalStatement(base, e, title);

describe("formal statement of an amendment (RONR 57:14)", () => {
  it("is RONR 57:14's own form for a repeated word", () =>
    expect(st([3, 4, ["The annual meeting is held on the second Tuesday in April."]])).toBe(
      "To amend Article IV, Section 2, by striking out “March” and inserting “April” after the words “second Tuesday in”."));
  it("inserts words after a unique run", () =>
    expect(st([4, 5, ["Members are notified by mail in March."]])).toBe(
      "To amend Article IV, Section 2, by inserting “by mail” after the words “Members are notified”."));
  it("adds words at the end of a sentence", () =>
    expect(st([4, 5, ["Members are notified in March by mail."]])).toBe(
      "To amend Article IV, Section 2, by adding “by mail” after the words “notified in March”."));
  it("keeps a blank marker raw", () =>
    expect(st([4, 5, ["Members are notified by [[method]] in March."]])).toContain("inserting “by [[method]]”"));
  it("inserts a whole sentence after the previous one", () =>
    expect(st([5, 5, ["Notice is sent by mail."]])).toBe(
      "To amend Article IV, Section 2, by inserting the sentence “Notice is sent by mail.” after the sentence “Members are notified in March.”"));
  it("inserts at the beginning when a heading precedes", () =>
    expect(st([3, 3, ["Meetings are open."]])).toBe(
      "To amend Article IV, Section 2, by inserting at its beginning the sentence “Meetings are open.”"));
  it("strikes a whole sentence", () =>
    expect(st([4, 5, []])).toBe("To amend Article IV, Section 2, by striking out the sentence “Members are notified in March.”"));
  it("quotes a heading without its marker", () =>
    expect(st([2, 3, ["### Section 2. Yearly meeting"]])).toBe(
      "To amend Article IV, Section 2, by striking out “Section 2. Annual meeting” and inserting “Section 2. Yearly meeting”."));
  it("cites the article alone, without a comma, for article-level text", () =>
    expect(formalStatement(["## Article IV – Meetings", "Meetings are public."], [1, 2, []], null)).toBe(
      "To amend Article IV by striking out the sentence “Meetings are public.”"));
  it("strikes out and inserts the whole sentence when words change in two places (12:47)", () =>
    expect(st([3, 4, ["The yearly meeting is held on the second Tuesday in April."]])).toBe(
      "To amend Article IV, Section 2, by striking out the sentence “The annual meeting is held on the second Tuesday in March.” and inserting the sentence “The yearly meeting is held on the second Tuesday in April.”"));
  it("states nothing odd for an edit that changes nothing or only spacing", () => {
    expect(st([4, 5, ["Members are notified in March."]])).toMatch(/^To amend Article IV, Section 2, by /);
    expect(st([4, 5, ["Members are notified  in March."]])).not.toContain("“”");
  });
  it("names the place a renamed heading is in, not the section above it", () => {
    const b = [...base, "### Section 3. Quorum", "A quorum is ten."];
    expect(formalStatement(b, [5, 6, ["### Section 3. Quorum rules"]], null)).toBe(
      "To amend Article IV, Section 3, by striking out “Section 3. Quorum” and inserting “Section 3. Quorum rules”.");
  });
  it("joins the sections of one article", () => {
    const b = [...base, "### Section 3. Quorum", "A quorum is ten."];
    expect(formalStatement(b, [4, 7, []], null)).toMatch(/^To amend Article IV, Sections 2 and 3, by striking out /);
  });
  it("does not count a word inside another word as a repeat", () => {
    const b = ["## Article I – A", "### Section 1. Name", "Members vote on Sections only."];
    expect(formalStatement(b, [2, 3, ["Members vote at Sections only."]], null)).toBe(
      "To amend Article I, Section 1, by striking out “on” and inserting “at”.");
  });
  it("names the document when asked", () =>
    expect(st([4, 5, []], "Bylaws")).toMatch(/^To amend Bylaws, Article IV, Section 2, by /));
  it("never says substitute", () =>
    expect(st([3, 5, ["One.", "Two.", "Three."]])).not.toMatch(/substitut/i));
});
