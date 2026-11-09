import { describe, expect, it } from "vitest";
import { fillBlanks, groupHunks } from "./redline";
import type { Segment } from "./merge/merge";

describe("fillBlanks", () => {
  it("fills a picked blank", () => {
    expect(fillBlanks(["quorum shall be no fewer than [[X]] registered members."], { X: "10" })).toEqual([
      "quorum shall be no fewer than 10 registered members.",
    ]);
  });

  it("leaves unpicked blanks alone", () => {
    expect(fillBlanks(["dues are [[AMOUNT]] per [[PERIOD]]."], { PERIOD: "year" })).toEqual([
      "dues are [[AMOUNT]] per year.",
    ]);
  });
});

describe("groupHunks", () => {
  const base = ["a", "b", "c", "d", "e"];
  const b = (s: number, e: number): Segment => ({ kind: "base", base: [s, e] });
  const ed = (s: number, e: number, id: string): Segment => ({
    kind: "edit",
    base: [s, e],
    lines: [`new-${s}`],
    from: [id],
  });

  it("groups consecutive changed lines into one hunk", () => {
    const hunks = groupHunks(base, [b(0, 2), ed(2, 3, "1"), ed(3, 4, "2"), b(4, 5)]);
    expect(hunks).toHaveLength(1);
    expect(hunks[0]!.segments).toHaveLength(2);
    expect(hunks[0]!.baseStart).toBe(2);
    expect(hunks[0]!.baseEnd).toBe(4);
  });

  it("splits separated edits into two hunks", () => {
    const hunks = groupHunks(base, [b(0, 1), ed(1, 2, "1"), b(2, 4), ed(4, 5, "2")]);
    expect(hunks).toHaveLength(2);
  });
});
