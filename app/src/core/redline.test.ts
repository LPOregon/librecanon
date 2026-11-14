import { describe, expect, it } from "vitest";
import { bodyStart, diffWithBlanks, fillBlanks, groupHunks, type DiffPart } from "./redline";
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

describe("diffWithBlanks", () => {
  /** Rebuild one side of the diff, markers restored; `skip` is the side to leave out. */
  const side = (parts: DiffPart[], skip: "del" | "ins"): string =>
    parts
      .filter((p) => p.change !== skip)
      .flatMap((p) => p.tokens)
      .map((t) => ("blank" in t ? `[[${t.blank}]]` : t.text))
      .join("");
  const blanksIn = (parts: DiffPart[]) =>
    parts.flatMap((p) => p.tokens.filter((t) => "blank" in t).map((t) => (t as { blank: string }).blank));

  it("wraps only markers; a literal equal to a picked value stays text", () => {
    const parts = diffWithBlanks(["Notice in 10 days."], ["Notice in 10 days, quorum [[X]] members."]);
    expect(blanksIn(parts)).toEqual(["X"]);
    expect(side(parts, "ins")).toBe("Notice in 10 days.");
    expect(side(parts, "del")).toBe("Notice in 10 days, quorum [[X]] members.");
  });

  it("an unpicked blank is a token carrying its name", () => {
    expect(diffWithBlanks(["dues are [[AMOUNT]] per year"], ["dues are [[AMOUNT]] per year"])).toEqual([
      { change: "same", tokens: [{ text: "dues are " }, { blank: "AMOUNT" }, { text: " per year" }] },
    ]);
  });

  it("keeps a marker whole when the change is right next to it", () => {
    const cases: [string, string][] = [
      ["pay [[X]].", "pay [[X]] yearly."],
      ["pay [[X]], now", "pay [[X]]x now"],
      ["pay [[X]]", "pay ([[X]])"],
      ["a [[X]]-b", "a [[X]]-c"],
      ["a [[X]][[Y]] b", "a [[X]][[Y]] c"],
      ["no fewer than [[A]] members", "no fewer than [[B]] members"],
    ];
    for (const [a, b] of cases) {
      const parts = diffWithBlanks([a], [b]);
      expect(side(parts, "ins")).toBe(a);
      expect(side(parts, "del")).toBe(b);
      for (const p of parts)
        for (const t of p.tokens) if ("text" in t) expect(t.text).not.toMatch(/\[\[|\]\]|QQBLANK/);
    }
  });

  it("a marker inside an inserted run stays inside the ins", () => {
    const parts = diffWithBlanks(["A quorum is twenty."], ["A quorum is at least [[X]] members."]);
    expect(parts.filter((p) => p.change === "ins").flatMap((p) => p.tokens)).toContainEqual({ blank: "X" });
    expect(parts.filter((p) => p.change !== "ins").flatMap((p) => p.tokens)).not.toContainEqual({ blank: "X" });
    expect(side(parts, "del")).toBe("A quorum is at least [[X]] members.");
  });

  it("swapping one blank for another is a del then an ins of one token each", () => {
    expect(diffWithBlanks(["[[A]] days"], ["[[B]] days"])).toEqual([
      { change: "del", tokens: [{ blank: "A" }] },
      { change: "ins", tokens: [{ blank: "B" }] },
      { change: "same", tokens: [{ text: " days" }] },
    ]);
  });

  it("rule text containing the placeholder prefix still round-trips", () => {
    const parts = diffWithBlanks(["see QQBLANK0QQBLANK"], ["see QQBLANK0QQBLANK and [[X]]"]);
    expect(side(parts, "ins")).toBe("see QQBLANK0QQBLANK");
    expect(side(parts, "del")).toBe("see QQBLANK0QQBLANK and [[X]]");
    expect(blanksIn(parts)).toEqual(["X"]);
  });
});

describe("bodyStart", () => {
  it("is 0 without front matter", () => {
    expect(bodyStart(["# T", "text"])).toBe(0);
  });

  it("is the line after the closing marker", () => {
    expect(bodyStart(["---", "title: T", "---", "", "# T"])).toBe(3);
  });

  it("is 0 when the block is unclosed", () => {
    expect(bodyStart(["---", "title: T", "text"])).toBe(0);
  });
});
