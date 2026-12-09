import { describe, expect, it } from "vitest";
import { BOUNDARY, MAX_REPLY_CHARS, changeHunks, proposalMessages, replyText, type ReviewItem } from "./review";

const lines = (n: number) => Array.from({ length: n }, (_, i) => `L${i + 1}`);
const text = (ls: string[]) => `${ls.join("\n")}\n`;

describe("changeHunks", () => {
  it("marks a replaced line with two lines of context and its line number", () => {
    const base = lines(10);
    const next = [...base];
    next[4] = "NEW5";
    expect(changeHunks(text(base), text(next))).toBe(["@@ line 3 @@", "  L3", "  L4", "- L5", "+ NEW5", "  L6", "  L7"].join("\n"));
  });
  it("marks an inserted and a deleted line", () => {
    const base = lines(3);
    expect(changeHunks(text(base), text(["L1", "X", "L2", "L3"]))).toBe(["@@ line 1 @@", "  L1", "+ X", "  L2", "  L3"].join("\n"));
    expect(changeHunks(text(base), text(["L1", "L3"]))).toBe(["@@ line 1 @@", "  L1", "- L2", "  L3"].join("\n"));
  });
  it("merges two edits three lines apart into one hunk without repeating a line", () => {
    const base = lines(12);
    const next = [...base];
    next[2] = "A";
    next[6] = "B";
    const out = changeHunks(text(base), text(next));
    expect(out.split("\n").filter((l) => l.startsWith("@@"))).toHaveLength(1);
    expect(out).toBe(["@@ line 1 @@", "  L1", "  L2", "- L3", "+ A", "  L4", "  L5", "  L6", "- L7", "+ B", "  L8", "  L9"].join("\n"));
  });
  it("separates distant hunks with an ellipsis", () => {
    const base = lines(30);
    const next = [...base];
    next[1] = "A";
    next[25] = "B";
    const out = changeHunks(text(base), text(next));
    expect(out.split("\n…\n")).toHaveLength(2);
    expect(out).toContain("@@ line 24 @@");
  });
  it("shows a huge repetitive span changed at both ends as one replacement, without quadratic work", () => {
    const base = Array.from({ length: 4_000 }, () => "Same line.");
    const next = [...base];
    next[0] = "First changed.";
    next[3_999] = "Last changed.";
    const t0 = performance.now();
    const out = changeHunks(text(base), text(next));
    expect(performance.now() - t0).toBeLessThan(200);
    expect(out.split("\n").filter((l) => l.startsWith("@@"))).toHaveLength(1);
    expect(out).toContain("+ First changed.");
    expect(out).toContain("+ Last changed.");
  });
  it("is empty when nothing changed", () => {
    expect(changeHunks("a\n", "a\n")).toBe("");
  });
});

const ITEM: ReviewItem = {
  id: "B.a1",
  number: 7,
  parentId: "B",
  alternatives: ["C"],
  condition: "if #D is adopted",
  title: "Shorter notice",
  sections: [{ heading: "Justification", text: "Fourteen days is too long." }],
  blanks: { days: { label: "Notice period", candidates: ["7 days", "10 days"] } },
  docs: [{ id: "bylaws", title: "Bylaws", base: "# Bylaws\n\nNotice is 14 days.\n", text: "# Bylaws\n\nNotice is [[days]].\n" }],
};
// What a snapshot proposal holds besides the review fields: none of it may reach the prompt.
const PRIVATE = {
  author: "Zed Unique",
  comments: [{ by: "Zed Unique", body: "secret comment text" }],
  statusHistory: [{ note: "a status note" }],
};

describe("proposalMessages", () => {
  it("lists the five checks in order, then the output rule, then the boundary last", () => {
    const [sys] = proposalMessages(ITEM, null);
    const c = sys!.content;
    const at = (s: string) => c.indexOf(s);
    expect(sys!.role).toBe("system");
    expect(
      [
        at("1. ambiguous or contradictory"),
        at("2. broken internal citations"),
        at("3. conflicts with other provisions"),
        at("4. inconsistent defined terms"),
        at("5. sentences that change more"),
      ].every((v, i, a) => v > 0 && (i === 0 || v > a[i - 1]!)),
    ).toBe(true);
    expect(at('Say "No problems found."')).toBeGreaterThan(at("5. sentences"));
    expect(c.endsWith(BOUNDARY)).toBe(true);
    expect(c).not.toContain("Committee instructions");
  });
  it("puts committee instructions before the boundary, and only when they are not blank", () => {
    const c = proposalMessages(ITEM, "  Cite the article.  ")[0]!.content;
    expect(c).toContain("Committee instructions:\nCite the article.");
    expect(c.indexOf("Committee instructions")).toBeLessThan(c.indexOf(BOUNDARY));
    expect(c.endsWith(BOUNDARY)).toBe(true);
    expect(proposalMessages(ITEM, "   ")[0]!.content).not.toContain("Committee instructions");
  });
  it("holds the proposal's record, hunks and full proposed text, and nothing from outside the review fields", () => {
    const user = proposalMessages({ ...ITEM, ...PRIVATE } as ReviewItem, null)[1]!;
    expect(user.role).toBe("user");
    for (const s of [
      "#B.a1 (amends #B): Shorter notice",
      "Alternatives: #C",
      "Condition: if #D is adopted",
      "## Justification\nFourteen days is too long.",
      "[[days]] Notice period: 7 days | 10 days",
      "- Notice is 14 days.",
      "+ Notice is [[days]].",
      "Proposed text of Bylaws:\n1: # Bylaws",
    ])
      expect(user.content).toContain(s);
    for (const s of ["Zed Unique", "secret comment text", "a status note"]) expect(user.content).not.toContain(s);
  });
});

describe("replyText", () => {
  it("takes the key out of the whole reply before cutting it, so no part survives at the edge", () => {
    const key = "sk-ABCDEFGHIJKLMNOP";
    const content = `${"x".repeat(MAX_REPLY_CHARS - 5)}${key} and more`;
    const out = replyText({ choices: [{ message: { content } }] }, key)!;
    expect(out).not.toContain("sk-ABCDE");
    expect(out).not.toContain(key.slice(0, 5));
  });
  const reply = (content: unknown) => ({ choices: [{ message: { role: "assistant", content } }] });
  it("takes the first choice's text, trimmed", () => {
    expect(replyText(reply("  No problems found.\n"))).toBe("No problems found.");
  });
  it.each([
    ["empty", reply("")],
    ["whitespace only", reply("  \n ")],
    ["array content", reply([{ type: "text", text: "x" }])],
    ["no choices", {}],
    ["empty choices", { choices: [] }],
    ["not an object", "No problems found."],
    ["null", null],
  ])("refuses %s", (_, json) => {
    expect(replyText(json)).toBeUndefined();
  });
  it("cuts a long reply to 20,000 units plus a note, never leaving half a surrogate pair", () => {
    const long = replyText(reply("x".repeat(25_000)))!;
    expect(long).toBe(`${"x".repeat(MAX_REPLY_CHARS)}\n\n(Cut at 20,000 characters.)`);
    const pair = replyText(reply(`${"x".repeat(MAX_REPLY_CHARS - 1)}${"\u{1F600}".repeat(10)}`))!;
    expect(pair.startsWith(`${"x".repeat(MAX_REPLY_CHARS - 1)}\n\n(Cut`)).toBe(true);
  });
});
