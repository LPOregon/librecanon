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
  it("leaves relative links plain", () => {
    for (const href of ["#/lpo/join", "/texts/lpo/bylaws.md", "../other.md", "#section"]) {
      const html = renderToStaticMarkup(createElement(Markdown, { children: `see [text](${href})` }));
      expect(html).not.toContain("target=");
      expect(html).not.toContain("rel=");
    }
  });

  it("hardens http links too", () => {
    const html = renderToStaticMarkup(createElement(Markdown, { children: "see [text](http://example.com/x)" }));
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('target="_blank"');
  });
  it("does not render raw HTML", () => {
    const html = renderToStaticMarkup(createElement(Markdown, { children: "<script>alert(1)</script>" }));
    expect(html).not.toContain("<script>");
  });
  it("strips unsafe schemes with no href", () => {
    for (const href of ["javascript:alert(1)", "data:text/html,<h1>x</h1>", "vbscript:msgbox(1)", "JAVASCRIPT:alert(1)"]) {
      const html = renderToStaticMarkup(createElement(Markdown, { children: `see [text](${href})` }));
      expect(html).not.toContain("href=");
      expect(html).toContain("text");
    }
  });
});
