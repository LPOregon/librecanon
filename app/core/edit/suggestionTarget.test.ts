import { describe, expect, it, test } from "vitest";
import { applySuggestion, inContext, suggestionLines, suggestionStands } from "./suggestionTarget";

const source = "Notice: 30 days or 30 days. Keep quorum.\n";
const range = { docId: "bylaws", sha: "", start: 0, end: 1, startColumn: 19, endColumn: 26 };

test("changes only the selected occurrence", () => {
  expect(applySuggestion(source, range, "45 days")).toEqual({
    excerpt: "30 days",
    nextText: "Notice: 30 days or 45 days. Keep quorum.\n",
  });
});

test("rejects invalid bounds and split surrogate pairs", () => {
  expect(applySuggestion(source, { ...range, endColumn: 99 }, "")).toBeUndefined();
  expect(applySuggestion("A😀B\n", { ...range, startColumn: 2, endColumn: 3 }, "")).toBeUndefined();
});

test("preserves line endings and text around a multiline selection", () => {
  expect(applySuggestion("Yes, but\r\nonly once.\r\n", { ...range, end: 2, startColumn: 3, endColumn: 9 }, "")).toEqual({
    excerpt: ", but\r\nonly once",
    nextText: "Yes.\r\n",
  });
});

test("a suggestion is drawn as the whole lines it changes", () => {
  const drawn = suggestionLines(source, range, "45 days")!;
  expect([drawn.before, drawn.after].flat().join("|")).toBe(
    "Notice: 30 days or 30 days. Keep quorum.|Notice: 30 days or 45 days. Keep quorum.",
  );
  expect(suggestionLines(source, { ...range, endColumn: 99 }, "")).toBeUndefined();
});

const before = "Head\nAll libraries be entirely private.\nThis could be done in many ways.\nTail";
const after = before.replace("entirely", "wholly");
const lines = { start: 1, end: 3, docId: "d", sha: "" };
const excerpt = "All libraries be entirely private.\nThis could be done in many ways.";
const replacement = excerpt.replace("entirely", "wholly");

describe("suggestionStands", () => {
  it("is true once the lines read as suggested", () => {
    expect(suggestionStands(after, lines, excerpt, replacement)).toBe(true);
    expect(suggestionStands(before, lines, excerpt, replacement)).toBe(false);
  });
  it("finds part of a line, growing or shrinking", () => {
    const range = { start: 1, end: 2, startColumn: 17, endColumn: 25, docId: "d", sha: "" };
    expect(suggestionStands(after, range, "entirely", "wholly")).toBe(true);
    expect(suggestionStands(before, range, "entirely", "wholly")).toBe(false);
    expect(suggestionStands(before.replace("entirely", "entirely and"), range, "entirely", "entirely and")).toBe(true);
    expect(suggestionStands(before, range, "entirely private", "entirely")).toBe(false);
  });
  it("is not fooled by a longer word or number that begins with the suggestion", () => {
    const range = { start: 0, end: 1, startColumn: 4, endColumn: 6, docId: "d", sha: "" };
    for (const text of ["Pay 500 dollars.", "Pay 50th.", "Pay 50,000.", "Pay 50.5."])
      expect(suggestionStands(text, range, "40", "50")).toBe(false);
    for (const text of ["Pay 50 dollars.", "Pay 50.", "Pay 50, then.", "Pay 50"])
      expect(suggestionStands(text, range, "40", "50")).toBe(true);
  });
  it("takes a hyphenated word as one word", () => {
    const range = { start: 0, end: 1, startColumn: 4, endColumn: 12, docId: "d", sha: "" };
    for (const text of ["Pay two-thirds now.", "Pay two\u2011thirds now."])
      expect(suggestionStands(text, range, "one-half", "two")).toBe(false);
    expect(suggestionStands("Pay two - then three.", range, "one-half", "two")).toBe(true);
  });
  it("says nothing of a removal", () => {
    expect(suggestionStands(before, lines, excerpt, "")).toBe(false);
  });
});

describe("inContext", () => {
  it("sets the suggestion among its neighbouring lines, so only the changed words differ", () => {
    expect(inContext(before, lines, excerpt, replacement, true)).toEqual({
      old: before,
      new: after,
    });
    const range = { start: 1, end: 2, startColumn: 17, endColumn: 25, docId: "d", sha: "" };
    expect(inContext(before, range, "entirely", "wholly", true)).toEqual({
      old: "Head All libraries be entirely private. This could be done in many ways.",
      new: "Head All libraries be wholly private. This could be done in many ways.",
    });
  });
  it("adds no paragraph break for a removal, and no neighbours once the text has moved on", () => {
    expect(inContext(before, lines, excerpt, "", true).new).toBe("Head\nTail");
    expect(inContext("Other", lines, excerpt, replacement, false)).toEqual({ old: excerpt, new: replacement });
  });
});
