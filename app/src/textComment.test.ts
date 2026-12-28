import { beforeEach, expect, test, vi } from "vitest";
import type { SetSnapshot } from "../core/snapshot";
import { COMMENT_DRAFTS, forgetRecord, textComment } from "../core/state";
import { forgetComment, openComment, patchComment, posting, restoreComment, titleOf } from "./textComment";

const set = { id: "s", documents: [{ id: "d", base: { sha: "abc", text: "" } }] } as unknown as SetSnapshot;
const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  textComment.set(null);
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  });
});

test("the first line, cut to 120 characters, is the title", () => {
  expect(titleOf("\n  Is this  still so?\nIt was 2019.")).toBe("Is this still so?");
  expect(titleOf("x".repeat(300))).toHaveLength(120);
  expect(titleOf(" \n ")).toBe("");
  // Breaks the Worker refuses in a title, and a cut that would split a pair.
  expect(titleOf("One\u0085two\u001cthree")).toBe("One two three");
  expect(titleOf("x".repeat(119) + "\u{1F600}")).toBe("x".repeat(119));
});

test("what is posted keeps the id it was opened with, after a reload too", async () => {
  const opened = openComment(set, { doc: "d", start: 4, end: 5, quote: "two words" }, "me")!;
  patchComment(opened.ideaId, { body: "Why?\nBecause." });
  textComment.set(null);
  const back = restoreComment("me", "s")!;
  const post = vi.fn();
  await posting(back)(post, "owner");
  expect(post).toHaveBeenCalledWith("/api/passage-ideas", {
    set: "s",
    ideaId: opened.ideaId,
    title: "Why?",
    question: "Why?\nBecause.",
    quote: "two words",
    anchor: { docId: "d", sha: "abc", start: 4, end: 5 },
  });
});

test("another person or set gets nothing back, and a forgotten comment is gone", () => {
  const c = openComment(set, { doc: "d", start: 0, end: 1 }, "me")!;
  expect(restoreComment("you", "s")).toBeNull();
  expect(restoreComment("me", "other")).toBeNull();
  expect(restoreComment(undefined, "s")).toBeNull();
  forgetComment(c);
  expect(restoreComment("me", "s")).toBeNull();
  expect(textComment.get()).toBeNull();
});

test("putting away a sent comment leaves a newer one alone", () => {
  const first = openComment(set, { doc: "d", start: 0, end: 1 }, "me")!;
  const second = openComment(set, { doc: "d", start: 2, end: 3 }, "me")!;
  forgetComment(first);
  patchComment(first.ideaId, { body: "late" });
  expect(textComment.get()).toEqual(second);
  expect(restoreComment("me", "s")).toEqual(second);
});

test("forgetting the record closes the box", () => {
  openComment(set, { doc: "d", start: 0, end: 1 }, "me");
  expect(kept.has(COMMENT_DRAFTS)).toBe(true);
  forgetRecord();
  expect(textComment.get()).toBeNull();
});
