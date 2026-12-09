import { expect, test } from "vitest";
import { decidedTitle, histMeta } from "./proposalView";
import type { StatusEntry } from "./snapshot";

const entry = (over: Partial<StatusEntry>) => ({ id: 1, status: "adopted", ...over }) as StatusEntry;

test("a decided wording is titled with its date when it has one", () => {
  expect(decidedTitle(entry({}))).toBe("Wording decided");
  expect(decidedTitle(entry({ date: "2026-03-01" }))).toMatch(/^Wording decided .+/);
});

test("a history line lists who, when and which ballot, skipping what is missing", () => {
  expect(histMeta(entry({}))).toEqual([]);
  expect(histMeta(entry({ by: "Pat", ballot: "2" }))).toEqual(["Pat", "ballot 2"]);
});
