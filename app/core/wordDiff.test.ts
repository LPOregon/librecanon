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
