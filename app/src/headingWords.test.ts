import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { render } from "svelte/server";
import Contents from "./Contents.svelte";
import PassageFinder from "./screens/PassageFinder.svelte";
import { withoutTags } from "../test/html";

// The heading words of a Section/Plank document, where "section" and "article" were once written in.
const text = (body: string) => withoutTags(body);

/** The app's own source: not the tests. */
const APP = join(import.meta.dirname, "..");
const sources = ["src", "core", "worker"].flatMap((dir) =>
  readdirSync(join(APP, dir), { recursive: true, encoding: "utf8" })
    .filter((f) => /\.(ts|svelte)$/.test(f) && !/\.(test|gen)\.ts$/.test(f))
    .map((f) => ({ file: relative(APP, join(APP, dir, f)), source: readFileSync(join(APP, dir, f), "utf8") })),
);
const WORD = "\\b(?:word|noun|unit|level[12]|sub|top)\\)?";
/** A heading word made plural by hand: `{word}s`, `${words.top}s`, the "s" that a count adds, `noun + "s"`. */
const BY_HAND = [
  new RegExp(`\\{[^{}]*${WORD}\\}(?:s\\b|\\$?\\{[^{}]*"s"[^{}]*\\})`, "g"),
  new RegExp(`${WORD}\\s*\\+\\s*(?:"s"|\\([^()]*"s"\\))`, "g"),
  // The screens' own `plural(n, "proposal")` adds an "s": for a word written there, never one a document brings.
  /\bplural\([^,()]*(?:\([^()]*\)[^,()]*)*, (?!["`])(?!one\b|w\b)[^)]*\)/g,
];
const byHand = (source: string) => BY_HAND.flatMap((re) => source.match(re) ?? []);

describe("a heading word is made plural by pluralWord alone", () => {
  // A platform's own word may be "policy" or "class": eight places once added an "s" and printed "policys".
  it("nowhere by adding an s", () => {
    expect(sources.length).toBeGreaterThan(200);
    // The one in sections.ts is pluralWord's own.
    expect(sources.flatMap(({ file, source }) => byHand(source).map((m) => `${file}: ${m}`))).toEqual(["core/edit/sections.ts: {word}s"]);
  });

  it("which this finds in each form it once took", () => {
    for (const was of [
      "{capitalize(word)}s of",
      "`All ${words.top}s`",
      '`${n} ${word}${n === 1 ? "" : "s"}`',
      "{setUnitWords(a.b).sub}s that",
      'noun + (shifts.length === 1 ? "" : "s")',
      'unitWords(structure).sub + "s"',
      "plural(perSection.get(key) ?? 0, words.sub)",
    ])
      expect(byHand(was), was).toHaveLength(1);
  });
});

describe("heading words come from the document's structure", () => {
  it("in the contents list", () => {
    const toc = [{ line: 0, text: "Section 1", sections: [{ line: 1, text: "Plank 1.1" }] }];
    const { body } = render(Contents, { props: { toc, word: "plank", go: () => {} } });
    expect(text(body)).toContain("Planks of Section 1");
  });

  it("in the passage finder, for words above the first heading", () => {
    const source = "A preamble.\n\n## Section 1\n\nOne.\n";
    const { body } = render(PassageFinder, { props: { source, top: "section", query: "preamble", onChoose: () => {} } });
    expect(text(body)).toContain("Before the first section");
  });
});
