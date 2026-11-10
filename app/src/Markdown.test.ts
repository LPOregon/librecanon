import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "./Markdown";

describe("Markdown", () => {
  it("hardens links with rel=noopener", () => {
    const html = renderToStaticMarkup(createElement(Markdown, { children: "see [text](https://example.com/x)" }));
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('target="_blank"');
  });

  it("does not render raw HTML", () => {
    const html = renderToStaticMarkup(createElement(Markdown, { children: "<script>alert(1)</script>" }));
    expect(html).not.toContain("<script>");
  });
});
