/// <reference path="./vite-env.d.ts" />
import { describe, expect, it } from "vitest";
import { render } from "svelte/server";
import { drawnBlocks } from "../core/drawn";
import { mergeEdits, type Edit } from "../core/merge/merge";
import DrawnText from "./DrawnText.svelte";
import { withoutComments, withoutTags } from "../test/html";

const base = ["### Plank", "", "First words.", "", "Second words.", "", "Third words."];
const rewrite = (word: string): Edit[] => [[2, 7, [`First ${word}.`, "", `Second ${word}.`, "", `Third ${word}.`]]];
const chosen: [string, Edit[]][] = [
  ["A", rewrite("alpha")],
  ["B", rewrite("beta")],
];
const blocks = drawnBlocks(base, [0, base.length], mergeEdits(base, chosen).segments, new Map(chosen));
const html = (current?: string) =>
  withoutComments(render(DrawnText, { props: { blocks, base, edits: new Map(chosen), authorOf: (id: string) => id, current } }).body);
const attrs = (page: string, name: string) => [...page.matchAll(new RegExp(`${name}="([^"]*)"`, "g"))].map((m) => m[1]!);

describe("competing rewrites of a plank", () => {
  for (const [view, current] of [
    ["the text", undefined],
    ["the meeting", "A"],
  ] as const)
    it(`gives each paragraph its own anchor in ${view}`, () => {
      const page = html(current);
      expect(attrs(page, "data-para")).toEqual(["2-3", "4-5", "6-7"]);
      expect(attrs(page, "data-line")).toEqual(["2", "4", "6"]);
    });

  it("draws the meeting's version with its words marked", () => {
    const words = withoutTags(html("A"), " ");
    for (const word of ["alpha", "First", "Second", "Third"]) expect(words).toContain(word);
    expect(words).not.toContain("beta");
  });
});

it("reads an unfilled blank as its own proposal's label, and as words where no definition is in reach", () => {
  const text = ["## A", "One."];
  const adds: [string, Edit[]][] = [["K", [[2, 2, ["Wait [[B1]] days."]]]]];
  const page = (blankDefs?: Record<string, Record<string, { label: string; candidates: string[] }>>) =>
    withoutTags(
      render(DrawnText, {
        props: {
          blocks: drawnBlocks(text, [0, 2], mergeEdits(text, adds).segments, new Map(adds)),
          base: text,
          edits: new Map(adds),
          authorOf: (id: string) => id,
          blankDefs,
        },
      }).body,
    ).replace(/\s+/g, " ");
  const label = (words: string) => ({ B1: { label: words, candidates: [] } });
  expect(page({ K: label("the number of days"), L: label("another") })).toContain("Wait the number of days days.");
  expect(page({ L: label("another") })).toContain("Wait to be chosen days.");
  expect(page()).not.toContain("B1");
});
