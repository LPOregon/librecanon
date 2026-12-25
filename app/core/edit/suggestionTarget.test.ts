import { expect, test } from "vitest";
import { applySuggestion, suggestionLines } from "./suggestionTarget";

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
