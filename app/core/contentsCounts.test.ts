import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { countWords } from "./contentsCounts";
import { notedProposals } from "./edit/inline";
import type { Snapshot, SnapProposal } from "./snapshot";

const set = (JSON.parse(readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf-8")) as Snapshot).sets.find(
  (s) => s.id === "birthday-party",
)!;
const held = {
  id: 900,
  event: "held-over",
  by: "Chair",
  date: "2026-01-01",
  to: "2999-01-01",
} as unknown as SnapProposal["stateHistory"][number];
/** Every proposal the text notes, changed by `patch`; the article all of them would be counted on is the one asked about. */
const words = (patch: (p: SnapProposal, i: number) => Partial<SnapProposal>) => {
  const noted = notedProposals(set, "bylaws").map((p) => p.id);
  return countWords(
    { ...set, proposals: set.proposals.map((p) => (noted.includes(p.id) ? { ...p, ...patch(p, noted.indexOf(p.id)) } : p)) },
    "bylaws",
  ).get(242);
};
const decided = { locked: true, status: "recommended" } as const;

it("counts what is open in an article, and once nothing is, says what became of the changes still marked", () => {
  expect(words(() => ({}))).toMatch(/^\d+ open$/);
  expect(words(() => decided)).toMatch(/^\d+ decided$/);
  expect(words((p) => ({ stateHistory: [...p.stateHistory, held] }))).toMatch(/^\d+ held over$/);
  expect(words((p, i) => (i % 2 ? decided : { stateHistory: [...p.stateHistory, held] }))).toMatch(/^\d+ decided, \d+ held over$/);
  expect(words((_, i) => (i ? decided : {}))).toMatch(/^\d+ (open|decided)$/);
});

it("says nothing where the text marks nothing", () => {
  expect(words(() => ({ state: "withdrawn" }))).toBeUndefined();
});
