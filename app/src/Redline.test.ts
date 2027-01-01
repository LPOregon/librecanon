/// <reference path="./vite-env.d.ts" />
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { render } from "svelte/server";
import { editsOf } from "../core/merge/difflib";
import { mergeEdits, splitlines, type Edit, type Segment } from "../core/merge/merge";
import { numberedSegments, projectNumbering } from "../core/structuralNumbering";
import Redline from "./Redline.svelte";
import { withoutComments, withoutTags } from "../test/html";

type Props = { base: string[]; segments: Segment[] } & Record<string, unknown>;
const html = (props: Props): string => withoutComments(render(Redline, { props: { mode: "redline", titles: {}, ...props } }).body);
const flat = (s: string) => withoutTags(s, " ").replace(/\s+/g, " ").trim();
/** The words of each element named `tag`, in order. */
const all = (page: string, tag: string): string[] =>
  [...page.matchAll(new RegExp(`<${tag}\\b[^>]*>(.*?)</${tag}>`, "gs"))].map((m) => flat(m[1]!));

const attrsOf = (page: string, name: string): string[] => [...page.matchAll(new RegExp(`${name}="([^"]*)"`, "g"))].map((m) => m[1]!);

const base = ["## A", "One.", "Two.", "Three.", "", "Four."];
const add = (at: number, lines: string[], id = "1"): Segment => ({ kind: "edit", base: [at, at], lines, from: [id] });
const rewrite: Segment = { kind: "edit", base: [1, 2], lines: ["First."], from: ["1"] };

describe("a sentence added to a paragraph", () => {
  it("is drawn inside it", () => {
    expect(all(html({ base, segments: [add(4, ["Added."])] }), "p")).toEqual(["One. Two. Three. Added.", "Four."]);
  });

  it("stays inside it where the same paragraph is also rewritten", () => {
    const drawn = all(html({ base, segments: [rewrite, add(4, ["Added."])] }), "p");
    expect(drawn).toHaveLength(2);
    expect(drawn[0]).toMatch(/^One\. First\. Two\. Three\. Added\.$|^First\. One\. Two\. Three\. Added\.$/);
  });

  it("stays inside it where two proposals each add one", () => {
    const page = html({ base, segments: [add(2, ["Early."], "1"), add(4, ["Late."], "2")] });
    expect(all(page, "p")).toEqual(["One. Early. Two. Three. Late.", "Four."]);
  });

  it("runs on into the paragraph after it where no blank line parts them", () => {
    expect(all(html({ base, segments: [add(1, ["Before."])] }), "p")).toEqual(["Before. One. Two. Three.", "Four."]);
  });

  it("is drawn inside it where one change rewrites the last line and adds another", () => {
    const segments: Segment[] = [{ kind: "edit", base: [3, 4], lines: ["Third.", "Added."], from: ["1"] }];
    const drawn = all(html({ base, segments }), "p");
    expect(drawn).toHaveLength(2);
    expect(drawn[0]).toContain("One. Two.");
    expect(drawn[0]).toContain("Added.");
  });
});

describe("a changed sentence", () => {
  const middle: Segment = { kind: "edit", base: [2, 3], lines: ["Second."], from: ["1"] };

  for (const mode of ["redline", "changes-only"])
    it(`is drawn inside its whole paragraph, once, in ${mode}`, () => {
      const page = html({ base, segments: [middle], mode, proposalView: true });
      const drawn = all(page, "p").filter((p) => p.includes("Second."));
      expect(drawn).toEqual(["One. Two. Second. Three."]);
      expect([all(page, "del"), all(page, "ins")]).toEqual([["Two."], ["Second."]]);
      expect(page.match(/One\./g)).toHaveLength(1);
      expect(attrsOf(page, "data-line").filter((n) => Number(n) < 4)).toEqual(mode === "redline" ? ["0", "1", "3"] : ["1", "3"]);
    });

  it("names every proposal that changes the paragraph beside it", () => {
    const last: Segment = { kind: "edit", base: [3, 4], lines: ["Third."], from: ["2"] };
    const page = html({ base, segments: [rewrite, last] });
    expect(all(page, "p").slice(0, 1)).toEqual(["One. First. Two. Three. Third."]);
    expect(attrsOf(page, "data-owners")).toContain("1 2");
  });
});

it("draws a paragraph once where one change adds a sentence to it and another a paragraph after it", () => {
  const segments = [add(2, ["Added."]), add(4, ["", "New paragraph."])];
  const page = html({ base, segments, mode: "changes-only", proposalView: true });
  expect(page.match(/Three\./g)).toHaveLength(1);
  expect(all(page, "p")).toEqual(["One. Added. Two. Three.", "New paragraph."]);
  // Alone, the new paragraph has the one before it for context.
  expect(all(html({ base, segments: segments.slice(1), mode: "changes-only", proposalView: true }), "p")).toEqual([
    "One. Two. Three.",
    "New paragraph.",
  ]);
});

describe("a paragraph break", () => {
  it("is drawn as a sign, added or struck, where sentences that stay are parted or joined", () => {
    const parted = html({ base, segments: [add(2, [""])] });
    expect(all(parted, "ins")).toEqual(["¶"]);
    expect(all(parted, "p")).toEqual(["One. ¶", "Two. Three.", "Four."]);
    const withWords = html({ base, segments: [add(2, ["Added.", ""])], mode: "changes-only", proposalView: true });
    expect(all(withWords, "p")).toEqual(["One. Added. ¶", "Two. Three."]);
    const joined = html({ base, segments: [{ kind: "edit", base: [4, 5], lines: [], from: ["1"] }] });
    expect(all(joined, "del")).toEqual(["¶"]);
  });

  it("is not drawn around a new paragraph, nor in the proposed wording", () => {
    expect(html({ base, segments: [add(4, ["", "New paragraph."])] })).not.toContain("¶");
    expect(html({ base, segments: [add(2, [""])], proposed: true, proposalView: true })).not.toContain("¶");
    expect(html({ base, segments: [add(2, [""])], mode: "clean" })).not.toContain("¶");
  });
});

describe("an unfilled blank", () => {
  const blanks = { B1: { label: "the number of days", candidates: ["five", "seven"] } };
  const segments = [add(4, ["Wait [[B1]] days."])];
  const words = (props: Record<string, unknown>) => all(html({ base, segments, ...props }), "ins");

  it("reads as its label, and never as its name", () => {
    expect(words({ blanks })).toEqual(["Wait the number of days days."]);
    expect(words({ blanks, literalBlanks: true, picks: { B1: "five" } })).toEqual(["Wait the number of days days."]);
    expect(words({ scopedBlanks: { 1: blanks }, scopedPicks: {} })).toEqual(["Wait the number of days days."]);
    expect(words({})).toEqual(["Wait to be chosen days."]);
    expect(words({ scopedBlanks: { 2: blanks }, scopedPicks: {} })).toEqual(["Wait to be chosen days."]);
  });
  it("reads as the value picked", () => {
    expect(words({ blanks, picks: { B1: "five" } })).toEqual(["Wait five days."]);
  });
});

it("keeps the bullets, quotes and table rows of a new section on lines of their own", () => {
  const added = ["", "### B", "", "The Party may:", "- run candidates", "- draft law", "> quoted", "| a | b |", "after"];
  const page = html({ base: ["## A", "Text."], segments: [add(2, added)] });
  expect(all(page, "p").slice(-6)).toEqual(["The Party may:", "- run candidates", "- draft law", "> quoted", "| a | b |", "after"]);
});

it("draws nothing for a blank line added where there is one already", () => {
  const blank = html({ base, segments: [add(5, [""])] });
  expect(all(blank, "ins")).toEqual([]);
  expect(all(blank, "p")).toEqual(["One. Two. Three.", "Four."]);
  expect(blank).not.toContain('class="hunk');
  // The same place with words in it is drawn: the check above is not empty.
  expect(html({ base, segments: [add(5, ["Added."])] })).toContain("<ins>");
});

describe("a new plank on its proposal's page", () => {
  const platform = splitlines(readFileSync(new URL("../../texts/lprc/platform.md", import.meta.url), "utf8"));
  const structure = { level1: "Section", level2: "Plank", numbering: "decimal", level2_marker: "N", item_markers: [] as string[] } as const;
  const edits: Edit[] = [[647, 647, ["### Museums", "", "Museums should be private.", ""]]];

  it("is not printed under the plank before it, nor beside that plank's words", () => {
    const merged = mergeEdits(platform, [["F", edits]]);
    const segments = numberedSegments(merged.segments, projectNumbering(platform, structure, merged));
    const page = html({ base: platform, segments, mode: "changes-only", proposalView: true, proposed: true, structure });
    expect(all(page, "h2")).toEqual(["3. The Community"]);
    // The planks after it follow, renumbered.
    expect(all(page, "h3").slice(0, 2)).toEqual(["3.10 Museums", "3.11 Science"]);
    expect(page).not.toContain("3.9 Libraries");
    expect(page).not.toContain("insertion-context");
  });
});

describe("whose words", () => {
  /** Two proposals' own changes of `adopted`, merged, as Combined draws them. */
  const both = (adopted: string[], a: string[], b: string[]) => {
    const proposals = new Map([
      ["A", editsOf(adopted, a) as Edit[]],
      ["B", editsOf(adopted, b) as Edit[]],
    ]);
    return html({ base: adopted, segments: mergeEdits(adopted, [...proposals]).segments, proposals, numbered: true });
  };

  it("is said only where asked", () => {
    const segments: Segment[] = [{ ...rewrite, from: ["2"] }, add(4, ["Added."])];
    expect(attrsOf(html({ base, segments }), "data-by")).toEqual([]);
    expect(attrsOf(html({ base, segments, numbered: true }), "data-by")).toEqual(["#2", "#1"]);
  });

  it("names the last of the lines one proposal adds in a row", () => {
    const segments: Segment[] = [{ ...rewrite, from: ["2"] }, add(4, ["Added.", "More."])];
    expect(attrsOf(html({ base, segments, numbered: true }), "data-by")).toEqual(["#2", "#1"]);
  });

  it("credits each word of a composed heading to its own proposal", () => {
    const page = both(
      ["### 4. Officers and duties of the board", "Text."],
      ["### 4. Leaders and duties of the board", "Text."],
      ["### 4. Officers and duties of the council", "Text."],
    );
    expect(attrsOf(page, "data-by")).toEqual(["#A", "#B"]);
  });

  it("lists what each proposal made of a sentence redrawn from both", () => {
    const page = both(
      ["Every registered member may vote for offices in the member's home district."],
      ["Every member registered for a month may vote for offices in the member's home district."],
      ["Every registered member may vote for every office."],
    );
    expect(attrsOf(page, "data-by")).toEqual(["#A #B"]);
    expect(flat(page)).toContain("2 changes combined here · #A #B");
    expect(attrsOf(page, "class")).toContain("versions is-closed");
  });
});
