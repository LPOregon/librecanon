import { beforeEach, expect, it, vi } from "vitest";
import { dropFormWords, FORM_DRAFT, formWords, keepFormWords, type FormKey } from "./formDraft";

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  });
});
const mine: FormKey = { owner: "marta", set: "bylaws", number: 4, form: "title" };

it("gives the words back to the account that typed them, in the form they were typed in", () => {
  keepFormWords(mine, "Four terms");
  expect(formWords(mine)).toBe("Four terms");
  expect(formWords({ ...mine, number: 5 })).toBeUndefined();
  expect(formWords({ ...mine, form: "outcome" })).toBeUndefined();
  expect(formWords({ ...mine, set: "rules" })).toBeUndefined();
  dropFormWords();
  expect(formWords(mine)).toBeUndefined();
});

it("removes another account's words instead of reading them, and keeps none without a known account", () => {
  keepFormWords(mine, "Four terms");
  expect(formWords({ ...mine, owner: undefined })).toBeUndefined();
  expect(formWords({ ...mine, owner: "sam" })).toBeUndefined();
  expect(kept.has(FORM_DRAFT)).toBe(false);
  keepFormWords({ ...mine, owner: undefined }, "x");
  expect(kept.size).toBe(0);
});

it("reads a value it does not know as none", () => {
  kept.set(FORM_DRAFT, "{");
  expect(formWords(mine)).toBeUndefined();
  kept.set(FORM_DRAFT, JSON.stringify({ ...mine, words: 5 }));
  expect(formWords(mine)).toBeUndefined();
});
