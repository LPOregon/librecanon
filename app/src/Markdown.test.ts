import { describe, expect, it } from "vitest";
import { render } from "svelte/server";
import Markdown from "./Markdown.svelte";

const html = (text: string) => render(Markdown, { props: { text } }).body;

describe("Markdown", () => {
  it("hardens links with rel=noopener", () => {
    const out = html("see [text](https://example.com/x)");
    expect(out).toContain('rel="noopener noreferrer"');
    expect(out).toContain('target="_blank"');
  });
  it("leaves relative links plain", () => {
    for (const href of ["#/birthday-party/text", "/texts/birthday-party/bylaws.md", "../other.md", "#section"]) {
      const out = html(`see [text](${href})`);
      expect(out).not.toContain("target=");
      expect(out).not.toContain("rel=");
    }
  });
  it("hardens http links too", () => {
    const out = html("see [text](http://example.com/x)");
    expect(out).toContain('rel="noopener noreferrer"');
    expect(out).toContain('target="_blank"');
  });
  it("draws a bare address as a hardened link, and none inside a link with an unsafe scheme", () => {
    expect(html("see https://example.com/x.")).toContain('<a href="https://example.com/x" target="_blank" rel="noopener noreferrer">');
    expect(html("[see https://example.com](javascript:alert(1))")).not.toContain("href=");
  });
  it("draws deeply nested text instead of overflowing the stack", () => {
    expect(html(">".repeat(5_000) + " still here")).toContain("still here");
  });
  it("does not render raw HTML", () => {
    const out = html("<script>alert(1)</script>");
    expect(out).not.toContain("<script>");
  });
  it("strips unsafe schemes with no href", () => {
    for (const href of ["javascript:alert(1)", "data:text/html,<h1>x</h1>", "vbscript:msgbox(1)", "JAVASCRIPT:alert(1)"]) {
      const out = html(`see [text](${href})`);
      expect(out).not.toContain("href=");
      expect(out).toContain("text");
    }
  });
  it("strips tab/space-obfuscated schemes", () => {
    for (const href of ["<java\tscript:alert(1)>", "<   javascript:alert(1)>", "<java\nscript:alert(1)>"]) {
      const out = html(`see [text](${href})`);
      expect(out).not.toContain("href=");
      expect(out).toContain("text");
    }
  });
  it("renders images as alt text only", () => {
    const out = html("see ![tracker](https://example.com/t.png)");
    expect(out).not.toContain("<img");
    expect(out).toContain("tracker");
  });
});
