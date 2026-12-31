import { describe, expect, it } from "vitest";
import { foldedTitle, passageStands, placedOnText, quoteWithin, threadQuote, savedAsSent, type IdeaSummary } from "./passageIdeas";

it("quotes the words selected, else the passage's first line cut at a word near 200 characters", () => {
  expect(threadQuote({ quote: "30 days before", excerpt: "A long paragraph." })).toBe("30 days before");
  expect(threadQuote({ excerpt: "### Sec. 3. Notice" })).toBe("### Sec. 3. Notice");
  expect(threadQuote({ excerpt: "First line.\n\nSecond." })).toBe("First line. …");
  const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
  const cut = threadQuote({ excerpt: long });
  expect(cut.endsWith(" …")).toBe(true);
  expect(cut.length).toBeLessThanOrEqual(202);
  expect(long.startsWith(cut.slice(0, -2))).toBe(true);
  expect(long[cut.length - 2]).toBe(" ");
});

it("finds a selection in its Markdown passage whatever the spacing, emphasis or link, and nothing else", () => {
  const passage = "Notice is given **30 days**\nbefore the [annual meeting](#sec-2).";
  expect(quoteWithin("30 days  before the annual meeting", passage)).toBe(true);
  expect(quoteWithin("60 days", passage)).toBe(false);
  expect(quoteWithin("  ", passage)).toBe(false);
});

describe("savedAsSent", () => {
  const draft = (title: string, text: string) => ({ title, sections: [], changes: [{ docId: "d", baseSha: "s", text }] });
  const sent = JSON.stringify(draft("Sec. 1: “a” to “b”", "b"));

  it("knows a save whose untouched title the Worker remade from the new wording", () => {
    expect(savedAsSent(draft("Sec. 1: “a” to “b”", "b"), sent, "Sec. 1: “a” to “b”")).toBe(true);
    expect(savedAsSent(draft("Sec. 1: “a” to “c”", "b"), sent, "Sec. 1: “a” to “b”")).toBe(true);
  });

  it("does not take another session's save for this one", () => {
    expect(savedAsSent(draft("Sec. 1: “a” to “b”", "c"), sent, "Sec. 1: “a” to “b”")).toBe(false);
    // A title typed here is never remade, so another title is another save.
    expect(savedAsSent(draft("Old", "b"), sent, "Old")).toBe(false);
  });
});

it("says a passage stands when its words are the same after an import elsewhere, and not when they changed or left", () => {
  const excerpt = "Notice is given.\nIt is written.";
  expect(passageStands("# A\nNotice is given.\nIt is written.", 1, excerpt)).toBe(true);
  expect(passageStands("# A\nNew line.\nNotice is given.\nIt is written.\n", 1, excerpt)).toBe(true);
  expect(passageStands("# A\nNotice is given.\nIt is spoken.", 1, excerpt)).toBe(false);
  expect(passageStands("# A", 1, excerpt)).toBe(false);
  // Two copies and neither at the old line: which one is meant is unknown.
  expect(passageStands("x\nSame.\ny\nSame.", 0, "Same.")).toBe(false);
  expect(passageStands("", 0, "")).toBe(false);
});

describe("placedOnText", () => {
  const idea: IdeaSummary = {
    ideaId: "i",
    anchor: { docId: "bylaws", sha: "old", start: 1, end: 2 },
    title: "Video",
    author: "Theo",
    at: "2027-01-01T00:00:00Z",
    resolvedAt: null,
    filed: null,
    earlierExcerpt: "Members may attend by video.\n",
  };

  it("moves a comment to where its passage reads now", () => {
    expect(placedOnText(idea, "bylaws", "new", "# Title\n\nMore.\nMembers may attend by video.\n")).toEqual({
      ...idea,
      anchor: { docId: "bylaws", sha: "new", start: 3, end: 4 },
      earlierExcerpt: undefined,
    });
  });

  it("leaves a comment whose passage changed, or now reads twice elsewhere, on the earlier text", () => {
    expect(placedOnText(idea, "bylaws", "new", "Members may attend by phone.\n")).toBe(idea);
    const twice = "Members may attend by video.\nOther.\nMembers may attend by video.\n";
    expect(placedOnText(idea, "bylaws", "new", twice)).toBe(idea);
  });
});

it("cuts a title made from a longer comment at a word, and leaves a whole one alone", () => {
  expect(foldedTitle("Keep the notice at thirty days")).toBe("Keep the notice at thirty days");
  const cut = `${"The notice should stay as it is ".repeat(4)}`.slice(0, 120); // titleOf's limit, mid-word
  expect(cut.endsWith(" ")).toBe(false);
  const shown = foldedTitle(cut);
  expect(shown.endsWith("…")).toBe(true);
  expect(`${"The notice should stay as it is ".repeat(4)}`.startsWith(`${shown.slice(0, -1)} `)).toBe(true);
  const whole = `Sec. 1: “${"word ".repeat(22)}” to “x”`;
  expect(foldedTitle(whole)).toBe(whole);
});
