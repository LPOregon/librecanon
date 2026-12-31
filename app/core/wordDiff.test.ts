import { describe, expect, test } from "vitest";
import { wordDiff } from "./wordDiff";

const read = (a: string, b: string) => wordDiff(a, b).map((p) => `${p.added ? "+" : p.removed ? "-" : "="}${p.value}`);

describe("wordDiff", () => {
  test("a hyphenated word changes whole", () => {
    expect(read("shall be a Vice-Chair of it", "shall be two Vice-Chairs of it")).toEqual([
      "=shall be ",
      "-a",
      "+two",
      "= ",
      "-Vice-Chair",
      "+Vice-Chairs",
      "= of it",
    ]);
    expect(read("a one-fourth vote", "a one-half vote")).toEqual(["=a ", "-one-fourth", "+one-half", "= vote"]);
  });
  test("a dash that is not inside a word stays as it was, and so does the stand-in letter", () => {
    expect(read("held - or not", "kept - or not")).toEqual(["-held", "+kept", "= - or not"]);
    const text = "\u1EFF a-b";
    expect(
      wordDiff(text, `${text} c`)
        .map((p) => p.value)
        .join(""),
    ).toBe(`${text} c`);
  });
});

describe("wordDiff on numbers", () => {
  test("a numbered reference added inside a sentence is one addition", () => {
    const before = "It applies to a member not under suspension. Only one.";
    const after = "It applies to a member not under suspension (Operating Policy 5.3), which keeps its own meaning. Only one.";
    expect(read(before, after).filter((p) => p[0] !== "=")).toEqual(["+ (Operating Policy 5.3), which keeps its own meaning"]);
  });
  test("new wording that holds a numbered reference is not broken at its full stop", () => {
    const before = "not under suspension.";
    const after = "not under suspension, and has paid (Policy 5.3), which keeps its own meaning.";
    expect(read(before, after)).toEqual(["=not under suspension", "+, and has paid (Policy 5.3), which keeps its own meaning", "=."]);
  });
  test("an amount with a comma changes whole", () => {
    expect(read("a fee of $3,500 a year", "a fee of $5,000 a year").filter((p) => p[0] !== "=")).toEqual(["-3,500", "+5,000"]);
    expect(
      wordDiff("Rule 1.2, then 3,4.", "Rule 1.2, then 3,4.")
        .map((p) => p.value)
        .join(""),
    ).toBe("Rule 1.2, then 3,4.");
  });
});
