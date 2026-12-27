/// <reference path="./vite-env.d.ts" />
import { describe, expect, it } from "vitest";
import { render } from "svelte/server";
import { drawnBlocks } from "../core/drawn";
import { mergeEdits, type Edit } from "../core/merge/merge";
import DrawnText from "./DrawnText.svelte";

const base = ["### Plank", "", "First words.", "", "Second words.", "", "Third words."];
const rewrite = (word: string): Edit[] => [[2, 7, [`First ${word}.`, "", `Second ${word}.`, "", `Third ${word}.`]]];
const chosen: [string, Edit[]][] = [
  ["A", rewrite("alpha")],
  ["B", rewrite("beta")],
];
const blocks = drawnBlocks(base, [0, base.length], mergeEdits(base, chosen).segments, new Map(chosen));
const html = (current?: string) =>
  render(DrawnText, { props: { blocks, base, edits: new Map(chosen), authorOf: (id: string) => id, current } }).body.replace(
    /<!--.*?-->/g,
    "",
  );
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
    const words = html("A").replace(/<[^>]*>/g, " ");
    for (const word of ["alpha", "First", "Second", "Third"]) expect(words).toContain(word);
    expect(words).not.toContain("beta");
  });
});
