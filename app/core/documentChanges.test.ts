import { expect, it } from "vitest";
import { adoptedNote, changedText, ideasOn, proposalsOn } from "./documentChanges";
import type { DrawnBlock } from "./drawn";
import { editsOf } from "./merge/difflib";
import { splitlines } from "./merge/merge";
import type { IdeaSummary } from "./passageIdeas";
import type { SetSnapshot, SnapProposal } from "./snapshot";

const OLD = `---
title: "Bylaws"
adopted: "2026"
---
# Bylaws

## Article I. Board

### Sec. 1. Seats

There are ten seats.

### Sec. 2. Notice

Notice is posted for ten days.

## Article II. Dues

Dues are owed in May.
`;
const NEW = OLD.replace('"2026"', '"12 December 2026, special meeting"')
  .replace("ten seats.", "twelve seats.\nEach lasts a year.")
  .replace("for ten days", "for thirty days")
  .replace("in May", "in June");
const words = (blocks: DrawnBlock[]) =>
  blocks
    .flatMap((b) => b.pieces)
    .flatMap((p) => (p.kind === "parts" ? p.parts : []))
    .filter((p) => p.change !== "same")
    .map((p) => (p.change === "del" ? "-" : "+") + p.tokens.map((t) => ("text" in t ? t.text.trim() : "")).join(""));
const changes = { sha: "new", previousSha: "old", previous: OLD };
const { passages } = changedText(OLD, NEW);

it("lists each changed passage under the headings the one before it did not draw, never the file's own heading lines", () => {
  expect(passages.map((p) => p.headings)).toEqual([
    ["## Article I. Board", "### Sec. 1. Seats"],
    ["### Sec. 2. Notice"],
    ["## Article II. Dues"],
  ]);
  expect(passages.map((p) => words(p.blocks))).toEqual([
    ["-ten", "+twelve", "+Each lasts a year."],
    ["-ten", "+thirty"],
    ["-May", "+June"],
  ]);
  const at = ([a, b]: [number, number], text: string) => text.split("\n").slice(a, b).join("|");
  expect(at(passages[0]!.was, OLD)).toBe("There are ten seats.");
  expect(at(passages[0]!.now, NEW)).toBe("There are twelve seats.|Each lasts a year.");
});

it("finds no passage where only the adoption line or blank lines changed", () => {
  expect(changedText(OLD, OLD.replace("2026", "2027")).passages).toEqual([]);
  expect(changedText(OLD, `${OLD}\n\n`).passages).toEqual([]);
});

it("reads the adoption line as the import and as plain YAML write it", () => {
  expect(adoptedNote(NEW)).toBe("12 December 2026, special meeting");
  expect(adoptedNote("---\nadopted: 'Board''s copy'\n---\n")).toBe("Board's copy");
  expect(adoptedNote("# No front matter")).toBeUndefined();
});

const proposal = (id: string, over: Partial<SnapProposal>) => ({ id, state: "open", edits: {}, ...over }) as SnapProposal;
const on = (base: string, from: string, to: string) => editsOf(splitlines(base), splitlines(base.replace(from, to)));

it("names the open proposals whose own change is on a passage, and how each stands", () => {
  const amended = NEW.replace("thirty days", "forty days");
  const parent = on(NEW, "thirty days", "forty days");
  const set = {
    proposals: [
      proposal("B", {
        behind: { onto: "adopted", result: "conflict", written: { bylaws: { base: OLD, edits: on(OLD, "ten seats", "nine seats") } } },
      }),
      proposal("J", { restatedAt: "2026-12-13", edits: { bylaws: parent } }),
      proposal("J.1", { parentId: "J", edits: { bylaws: [...parent, ...on(amended, "in June", "in July")] } }),
      proposal("K", { behind: { onto: "adopted", result: "rebased" }, edits: { bylaws: on(NEW, "in June", "in July") } }),
      proposal("M", { edits: { bylaws: on(NEW, "Each lasts a year.", "Each lasts two years.") } }),
      proposal("W", { state: "withdrawn", edits: { bylaws: on(NEW, "in June", "in July") } }),
    ],
  } as unknown as SetSnapshot;
  expect(passages.map((p) => proposalsOn(set, "bylaws", OLD, p))).toEqual([
    [
      { id: "B", how: "unfit" },
      { id: "M", how: "current" },
    ],
    [{ id: "J", how: "restated" }],
    [
      { id: "J.1", how: "current" },
      { id: "K", how: "earlier" },
    ],
  ]);
});

it("counts the open comments on the earlier wording of a passage, and names the suggestions on it", () => {
  const line = OLD.split("\n").indexOf("There are ten seats.");
  const idea = (ideaId: string, over: Partial<IdeaSummary>): IdeaSummary => ({
    ideaId,
    anchor: { docId: "bylaws", sha: "old", start: line, end: line + 1 },
    title: "",
    author: "Dev",
    at: "2026-12-01T00:00:00Z",
    resolvedAt: null,
    filed: null,
    earlierExcerpt: "There are ten seats.",
    ...over,
  });
  const ideas = [
    idea("a", {}),
    idea("b", {}),
    idea("closed", { resolvedAt: "2026-12-02" }),
    idea("standing", { earlierExcerpt: "## Article II. Dues" }),
    idea("nine", { changes: [{ docId: "bylaws", baseSha: "old", text: OLD.replace("ten seats", "nine seats") }] }),
    idea("july", { author: "Ruth", changes: [{ docId: "bylaws", baseSha: "new", text: NEW.replace("in June", "in July") }] }),
  ];
  expect(passages.map((p) => ideasOn(ideas, "bylaws", changes, NEW, p))).toEqual([
    { suggestions: [{ ideaId: "nine", author: "Dev", fits: false }], comments: 2 },
    { suggestions: [], comments: 0 },
    { suggestions: [{ ideaId: "july", author: "Ruth", fits: true }], comments: 0 },
  ]);
});
