import { describe, expect, it } from "vitest";
import { applyChanges, filedBy, wordChanges } from "./changes";

const CURRENT = "Members shall receive 30 days’ notice by mail.";
const WORKING = "Members shall receive 50 days’ notice by email.";

describe("wordChanges", () => {
  it("finds the timing and the delivery change in one sentence", () => {
    expect(wordChanges(CURRENT, WORKING).map((c) => [c.before, c.after])).toEqual([
      ["30", "50"],
      ["mail", "email"],
    ]);
  });
  it("keeps up to three words of unchanged context on each side", () => {
    const [timing] = wordChanges(CURRENT, WORKING);
    expect(timing).toMatchObject({ lead: "Members shall receive", tail: "days’ notice by" });
  });
  it("applies only the changes asked for", () => {
    const only = (before: string) => (c: { before: string }) => c.before === before;
    expect(applyChanges(CURRENT, WORKING, only("30"))).toBe("Members shall receive 50 days’ notice by mail.");
    expect(applyChanges(CURRENT, WORKING, only("mail"))).toBe("Members shall receive 30 days’ notice by email.");
    expect(applyChanges(CURRENT, WORKING, () => true)).toBe(WORKING);
    expect(applyChanges(CURRENT, WORKING, () => false)).toBe(CURRENT);
  });
  it("a run of replaced words is one change", () => {
    expect(wordChanges("foo bar", "baz qux")).toHaveLength(1);
  });
  it("an added sentence is one change, and leaving it out returns the text exactly", () => {
    expect(wordChanges("A. B.", "A. New. B.")).toHaveLength(1);
    expect(applyChanges("A. B.", "A. New. B.", () => false)).toBe("A. B.");
  });
  it("a paragraph break is kept when its change is left out", () => {
    const cur = "One.\n\nTwo.";
    const work = "One. Added.\n\nTwo changed.";
    expect(applyChanges(cur, work, (c) => c.after.includes("Added"))).toBe("One. Added.\n\nTwo.");
  });
  it("an unrelated edit leaves an untouched change's key alone", () => {
    const a = wordChanges(CURRENT, WORKING).find((c) => c.before === "mail")!;
    const b = wordChanges(CURRENT, "Members shall receive 50 days’ notice by email, sent promptly.").find((c) => c.before === "mail");
    expect(b?.key).toBeDefined();
    expect(wordChanges(CURRENT, `Everyone shall receive 50 days’ notice by email.`).find((c) => c.before === "mail")!.key).toBe(a.key);
  });
  it("identical texts have no changes", () => {
    expect(wordChanges(CURRENT, CURRENT)).toEqual([]);
  });
});

describe("a change of white space only", () => {
  const spacing = (a: string, b: string) => wordChanges(a, b).map((c) => c.spacing);
  it("is a paragraph break made or removed, or nothing a reader can see", () => {
    expect(spacing("A. B.", "A.\n\nB.")).toEqual(["break"]);
    expect(spacing("A.\nB.", "A.\n\nB.")).toEqual(["break"]);
    expect(spacing("A.\n\nB.", "A. B.")).toEqual(["join"]);
    expect(spacing("A. B.", "A.\nB.")).toEqual(["none"]);
    expect(spacing("A.", "A.\n\n")).toEqual(["none"]);
  });
  it("is not marked on a change with words", () => {
    expect(spacing(CURRENT, WORKING)).toEqual([undefined, undefined]);
    expect(wordChanges(CURRENT, WORKING)[0]).not.toHaveProperty("spacing");
  });
  it("is always kept where a reader cannot see it, and is a choice where it moves a paragraph", () => {
    expect(applyChanges("A. B.", "A.\nB.", () => false)).toBe("A.\nB.");
    expect(applyChanges("A. B.", "A.\n\nB.", () => false)).toBe("A. B.");
  });
});

describe("filedBy", () => {
  const filed = [{ before: "30", after: "50", n: 0 }];
  it("a filed change is still filed after the member edits right next to it", () => {
    const next = wordChanges(CURRENT, "Members shall receive 50 dias’ notice by mail.");
    // The edit beside "30 -> 50" folds the two into one change; it must not count as a fresh, unfiled one.
    expect(next).toHaveLength(1);
    expect(filedBy(next[0]!, filed)).toBe(true);
  });
  it("a different change is not filed, and neither is anything when nothing was filed", () => {
    const [timing, delivery] = wordChanges(CURRENT, WORKING);
    expect(filedBy(timing!, filed)).toBe(true);
    expect(filedBy(delivery!, filed)).toBe(false);
    expect(filedBy(timing!, [])).toBe(false);
  });
  it("the same change in two places is filed separately", () => {
    const [first, second] = wordChanges("Pay 30 dues. Give 30 notice.", "Pay 50 dues. Give 50 notice.");
    const filedFirst = [{ before: "30", after: "50", n: 0 }];
    expect(filedBy(first!, filedFirst)).toBe(true);
    expect(filedBy(second!, filedFirst)).toBe(false);
  });
});
