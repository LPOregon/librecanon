import { expect, it } from "vitest";
import { isExternalHref, isSafeHref, typedBullets, withoutRawHtml } from "./markdown";

it("rejects normalized network paths and unsafe schemes", () => {
  for (const href of ["//evil.example", String.raw`/\evil.example`, String.raw`\\evil.example`, "  /\t/evil.example "]) {
    expect(isExternalHref(href)).toBe(true);
    expect(isSafeHref(href)).toBe(false);
  }
  expect(isExternalHref(" https://example.com ")).toBe(true);
  for (const href of ["https://example.com", "../path", "#anchor"]) expect(isSafeHref(href)).toBe(true);
  expect(isSafeHref(" java\tscript:alert(1) ")).toBe(false);
});

it("escapes each < so downloaded Markdown carries no raw HTML, and changes nothing else", () => {
  expect(withoutRawHtml("a <img src=x onerror=1> b <b>c</b>")).toBe("a \\<img src=x onerror=1> b \\<b>c\\</b>");
  expect(withoutRawHtml("## Sec. 1\n- one & two > three")).toBe("## Sec. 1\n- one & two > three");
});

it("reads pasted typographic bullets as list items, and leaves a bullet inside a line alone", () => {
  expect(typedBullets("I see:\n• Venue: $1,500\n  ◦ Printing\n- Insurance\na • b")).toBe(
    "I see:\n- Venue: $1,500\n  - Printing\n- Insurance\na • b",
  );
});
