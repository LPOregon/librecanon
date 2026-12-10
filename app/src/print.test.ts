import { expect, it } from "vitest";
import { pageRules } from "./print";

it("puts the header, the footer and page x of y on each named page, quoting text safely", () => {
  const css = pageRules(["draft", "composite"], 'The "Party" · Set', "Live draft");
  expect(css).toContain('@page draft { margin: 20mm 15mm; @top-left { content: "The \\22 Party\\22  · Set"');
  expect(css).toContain("@page composite {");
  expect(css).toContain('@bottom-left { content: "Live draft"');
  expect(css).toContain('content: "page " counter(page) " of " counter(pages)');
});

it("leaves out a margin box whose text is empty but keeps the page count", () => {
  const css = pageRules(["draft"], "", "");
  expect(css).not.toContain("@top-left");
  expect(css).not.toContain("@bottom-left");
  expect(css).toContain("counter(pages)");
});
