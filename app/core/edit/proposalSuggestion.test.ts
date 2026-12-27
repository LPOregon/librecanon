import { expect, test } from "vitest";
import type { PassageRecord } from "../passageIdeas";
import type { SetSnapshot, SnapProposal } from "../snapshot";
import { changedPhrase, struckPassages, suggestionSpan, suggestionText } from "./proposalSuggestion";

const adopted = "## Heading\n\nAdopted wording.\n";
const parent = { id: "A", edits: { bylaws: [[2, 3, ["Parent wording."]]] } } as unknown as SnapProposal;
const amendment = {
  id: "A.a1",
  parentId: "A",
  edits: { bylaws: [[2, 3, ["Filed wording."]]] },
} as unknown as SnapProposal;
const set = {
  documents: [{ id: "bylaws", base: { text: adopted } }],
  proposals: [parent, amendment],
} as SetSnapshot;
const draft: NonNullable<PassageRecord["pendingDraft"]> = { title: "", blanks: {}, alternatives: [], sections: [], changes: [] };

test("suggestion text uses the pending draft's full replacement, with unlisted documents falling back to its base", () => {
  expect(suggestionText(set, amendment, "bylaws", undefined)).toContain("Filed wording.");
  expect(suggestionText(set, amendment, "bylaws", draft)).toContain("Parent wording.");
  expect(suggestionText(set, parent, "bylaws", draft)).toBe(adopted);
  expect(suggestionText(set, amendment, "bylaws", { ...draft, changes: [{ docId: "bylaws", baseSha: "base", text: "" }] })).toBe("");
});

test("the default span prefers a changed draft paragraph to a changed heading", () => {
  const pendingDraft = {
    ...draft,
    changes: [{ docId: "bylaws", baseSha: "base", text: "## New heading\n\nDraft wording.\n" }],
  };
  expect(suggestionSpan(set, amendment, pendingDraft)).toEqual({ docId: "bylaws", start: 2, end: 3 });
  expect(suggestionSpan(set, amendment, draft)).toBeUndefined();
  expect(suggestionSpan({ ...set, proposals: [amendment] }, amendment, pendingDraft)).toBeUndefined();
});

test("a deletion shifts later changed lines without becoming a phrase target", () => {
  const base = "Delete this.\nKeep this.\nOld wording.\n";
  const lines = ["Keep this.", "New wording."];
  expect(changedPhrase(base, lines, "wording")).toEqual({ start: 1, end: 2, startColumn: 4, endColumn: 11 });
  expect(changedPhrase(base, lines, "Keep this.")).toBeUndefined();
});

test("rejects a repeated phrase on one changed line or a single match on each of two changed lines", () => {
  expect(changedPhrase("Old.\n", ["New or New."], "New")).toBeUndefined();
  expect(changedPhrase("Old.\n", ["New line.", "New sentence."], "New")).toBeUndefined();
});

test("struck words are findable: each struck passage as adopted, with the lines of the proposal that stand there now", () => {
  const before = "## A\n\n### One\n\nNeighbour.\n\n### Two\n\nKeep this.\nStruck words here.\n\nLast.\n";
  // A sentence struck: the rest of its paragraph is what a suggestion replaces.
  expect(struckPassages(before, before.replace("Struck words here.\n", ""))).toEqual([
    { start: 8, end: 9, text: "Keep this. Struck words here." },
  ]);
  // A section struck whole leaves no lines of its own, so the block before it comes along.
  const [plank, ...rest] = struckPassages(before, before.replace("### Two\n\nKeep this.\nStruck words here.\n\n", ""));
  expect(rest).toEqual([]);
  expect(plank).toMatchObject({ start: 4, text: "Neighbour.\n\n### Two\n\nKeep this. Struck words here." });
  expect(before.split("\n").slice(plank!.start, plank!.end).join("\n").trim()).toBe("Neighbour.");
  expect(struckPassages(before, before.replace("Last.", "Last.\n\nAdded."))).toEqual([]);
});
