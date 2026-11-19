import { expect, it } from "vitest";
import { isExternalHref, isSafeHref } from "./markdown";

it("rejects normalized network paths and unsafe schemes", () => {
  for (const href of ["//evil.example", String.raw`/\evil.example`, String.raw`\\evil.example`, "  /\t/evil.example "]) {
    expect(isExternalHref(href)).toBe(true);
    expect(isSafeHref(href)).toBe(false);
  }
  expect(isExternalHref(" https://example.com ")).toBe(true);
  for (const href of ["https://example.com", "../path", "#anchor"]) expect(isSafeHref(href)).toBe(true);
  expect(isSafeHref(" java\tscript:alert(1) ")).toBe(false);
});
