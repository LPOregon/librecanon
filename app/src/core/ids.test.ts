// Working letters and amendment ids (SPEC §5): permanent, never reused, never renumbered.
import { describe, expect, it } from "vitest";
import { nextAmendment, nextLetter, slugify } from "./ids";

describe("nextLetter", () => {
  it("starts at A and takes the letter after the highest used", () => {
    expect(nextLetter([])).toBe("A");
    expect(nextLetter(["A", "B"])).toBe("C");
    expect(nextLetter(["C", "A"])).toBe("D");
  });
  it("rolls over like spreadsheet columns, so letters are never reused", () => {
    expect(nextLetter(["Z"])).toBe("AA");
    expect(nextLetter(["AZ"])).toBe("BA");
    expect(nextLetter(["ZZ"])).toBe("AAA");
  });
  it("ignores seeded ids that are not working letters", () => {
    expect(nextLetter(["1", "4.2", "5-alt", "1a", "A.a1"])).toBe("A");
    expect(nextLetter(["4.2", "B"])).toBe("C");
  });
});

describe("nextAmendment", () => {
  it("is the next number under that parent", () => {
    expect(nextAmendment("A", [])).toBe("A.a1");
    expect(nextAmendment("A", ["A.a1", "A.a2"])).toBe("A.a3");
  });
  it("keeps a hyphenated seeded parent whole", () => {
    expect(nextAmendment("5-alt", [])).toBe("5-alt.a1");
    expect(nextAmendment("5-alt", ["5-alt.a1"])).toBe("5-alt.a2");
  });
  it("counts only direct children, not grandchildren or other parents", () => {
    expect(nextAmendment("A", ["A.a1.a1", "A.a1.a2", "B.a9"])).toBe("A.a1");
    expect(nextAmendment("A.a1", ["A.a1.a1"])).toBe("A.a1.a2");
  });
  it("does not read dots in a parent id as pattern characters", () => {
    expect(nextAmendment("4.2", ["4x2.a5"])).toBe("4.2.a1");
  });
  it("counts a withdrawn amendment's number as used", () => {
    expect(nextAmendment("A", ["A.a3"])).toBe("A.a4");
  });
});

describe("slugify", () => {
  it("makes a lower-case hyphenated name", () => {
    expect(slugify("Draft 1")).toBe("draft-1");
    expect(slugify("  --Hello, World!--  ")).toBe("hello-world");
  });
  it("never returns an empty or over-long name", () => {
    expect(slugify("!!!")).toBe("proposal");
    expect(slugify("x".repeat(100)).length).toBe(60);
  });
});
