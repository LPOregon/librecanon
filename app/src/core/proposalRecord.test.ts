import { describe, expect, it } from "vitest";
import { parsePrBody } from "./harness";
import { buildProposalBody, nextAmendment, nextLetter } from "./proposalRecord";

describe("nextLetter", () => {
  it("starts at A, steps forward, and never reuses a gap", () => {
    expect(nextLetter([])).toBe("A");
    expect(nextLetter(["A"])).toBe("B");
    expect(nextLetter(["A", "B", "Z"])).toBe("AA");
    expect(nextLetter(["A", "C"])).toBe("D");
  });
  it("rolls over bijective base 26", () => {
    expect(nextLetter(["Z"])).toBe("AA");
    expect(nextLetter(["AZ"])).toBe("BA");
    expect(nextLetter(["ZZ"])).toBe("AAA");
  });
  it("ignores non-letter ids", () => {
    expect(nextLetter(["4.2", "5-alt"])).toBe("A");
    expect(nextLetter(["B", "4.2"])).toBe("C");
  });
});

describe("nextAmendment", () => {
  it("numbers amendments under their parent only", () => {
    expect(nextAmendment("C", [])).toBe("C.a1");
    expect(nextAmendment("C", ["C.a1"])).toBe("C.a2");
    expect(nextAmendment("C.a1", ["C.a1.a1"])).toBe("C.a1.a2");
    expect(nextAmendment("C", ["C.a1", "D.a5", "C.a1.a1"])).toBe("C.a2");
  });
});

describe("buildProposalBody", () => {
  it("round-trips through the reader with proposer_id, and never folds a line", () => {
    const body = buildProposalBody(
      {
        id: "A", set: "lpo", cycle: "2027", proposer: "Mem Ber", proposer_id: "0".repeat(64),
        blanks: { X: { label: "L", candidates: ["a".repeat(100)] } },
      },
      [{ heading: "Justification", text: "Why." }],
    );
    const { meta, sections } = parsePrBody(body);
    expect(meta).toMatchObject({ v: 1, id: "A", proposer_id: "0".repeat(64) });
    expect(sections).toEqual([{ heading: "Justification", text: "Why." }]);
    expect(body).toContain("- " + "a".repeat(100));
  });
});
