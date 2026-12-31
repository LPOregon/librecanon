/// <reference path="../vite-env.d.ts" />
import { expect, it } from "vitest";
import { render } from "svelte/server";
import { wordChanges } from "../../core/edit/changes";
import EditorReview from "./EditorReview.svelte";
import { withoutTags } from "../../test/html";

const page = (current: string, working: string) => {
  const changes = wordChanges(current, working).map((c) => ({ ...c, included: true }));
  const body = render(EditorReview, { props: { target: "Target", passages: [{ key: 1, label: "Rule 1", changes }] } }).body;
  return {
    names: [...body.matchAll(/aria-label="(Include[^"]*)"/g)].map((m) => m[1]),
    text: withoutTags(body, " ").replace(/\s+/g, " "),
  };
};

it("says what a paragraph break does, and lists no spacing a reader cannot see", () => {
  const split = page("The old Grounds Committee. A plot is not kept.", "The new Grounds Committee.\n\nA plot is not kept.");
  expect(split.names).toEqual([
    "Include in this proposal: change “old” to “new”",
    "Include in this proposal: Start a new paragraph after “…Grounds Committee.”",
  ]);
  expect(split.text).toContain("Start a new paragraph after “…Grounds Committee.”");
  const joined = page("The old Grounds Committee.\n\nA plot is not kept.", "The new Grounds Committee. A plot is not kept.");
  expect(joined.names[1]).toBe("Include in this proposal: Join this paragraph to the one before: “A plot is…”");
  // One change left to see is no choice.
  expect(page("The old Grounds Committee. A plot is not kept.", "The new Grounds Committee.\nA plot is not kept.").names).toEqual([]);
});

it("says a change of quote marks alone in words, one tick for all that go the same way", () => {
  const curled = page('The member\'s "roll" is kept.', "The member’s “roll” is held.");
  expect(curled.names).toEqual([
    "Include in this proposal: straight quotes to curly quotes, 3 places",
    "Include in this proposal: change “kept” to “held”",
  ]);
  expect(curled.text).toContain("Straight quotes to curly quotes, 3 places");
  const straightened = page("The “roll” is kept by the clerk.", 'The "roll" is kept by the registrar.');
  expect(straightened.names[0]).toBe("Include in this proposal: curly quotes to straight quotes, 2 places");
  const one = page("Say “aye now.", 'Say "aye then.');
  expect(one.names.join(" ")).not.toContain("“““");
});
