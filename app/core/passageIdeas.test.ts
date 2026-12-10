import { expect, it } from "vitest";
import { quoteWithin, threadQuote } from "./passageIdeas";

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
