import { render } from "svelte/server";
import { expect, it } from "vitest";
import type { Placement } from "../core/ideaPlace";
import IdeaWording from "./IdeaWording.svelte";
import { withoutComments } from "../test/html";

const front = '---\ntitle: "Bylaws"\nadopted: "2026"\n---\n';
const base = `${front}# Bylaws\n\n## Seats\n\nTen seats.\n\n## Dues\n\nDues are owed.\n`;
const text = base.replace("Ten", "Fifteen");
const drawn = (placed: Placement, now: string) =>
  withoutComments(render(IdeaWording, { props: { id: "i", now, placed } }).body)
    .replace(/<(?!\/?(ins|del)\b)[^>]*>/g, " ")
    .replace(/<(ins|del)[^>]*>/g, "<$1>")
    .replace(/\s+/g, " ")
    .trim();

it("draws only the changed passage against today's text when it fits", () => {
  const out = drawn({ docId: "bylaws", state: "fits", base, text }, base);
  expect(out).toMatch(/<del> ?Ten ?<\/del> ?<ins> ?Fifteen ?<\/ins> seats\./);
  expect(out).not.toMatch(/adopted|title|Dues|changed after/);
});

it("draws the earlier passage with the suggestion, then today's, when that was changed", () => {
  const out = drawn({ docId: "bylaws", state: "changed", base, text }, base.replace("Ten", "Twelve"));
  expect(out).toMatch(/^The passage was changed after this was written\. .*<ins> ?Fifteen.*The text today Twelve seats\.$/);
  expect(out).not.toMatch(/adopted:|title:|Dues/);
});

it("says only that the text changed when the earlier one is not at hand", () => {
  expect(drawn({ docId: "bylaws", state: "unknown" }, base)).toBe("The adopted text changed after this was written.");
});
