import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { decidedOn, itemRoute } from "./meetingLine";
import type { SetSnapshot, Snapshot, SnapProposal } from "./snapshot";

const base = (JSON.parse(readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf8")) as Snapshot).sets.find(
  (s) => s.id === "birthday-party",
)!;
const patched = (patches: Record<string, Partial<SnapProposal>>): SetSnapshot => ({
  ...base,
  proposals: base.proposals.map((p) => ({ ...p, ...patches[p.id] })),
});
const decided = (date: string, over: Partial<SnapProposal> = {}): Partial<SnapProposal> => ({
  locked: true,
  status: "recommended",
  statusHistory: [{ id: "10", status: "recommended", date, by: "Ruth" }],
  ...over,
});

test("the line leads to a proposal's note in the text, and to an amendment's own page", () => {
  expect(itemRoute(base, "2")).toEqual({ kind: "text", set: "birthday-party", note: "2" });
  const amended = patched({ "3a": { parentId: "3" } });
  expect(itemRoute(amended, "3a")).toEqual({ kind: "proposal", set: "birthday-party", id: "3a" });
});

test("a change to no text leads to its page", () => {
  expect(itemRoute(patched({ "2": { edits: {} } }), "2")).toEqual({ kind: "proposal", set: "birthday-party", id: "2" });
});

test("decided today counts what the Decided filter lists under today", () => {
  const set = patched({
    "1": decided("2026-12-30"),
    "2": decided("2026-12-30"),
    "3": decided("2026-12-29"),
    "4": decided("2026-12-30", { state: "closed" }),
    // Reopened: nothing stands on it.
    "5": {
      locked: true,
      statusHistory: [
        { id: "10", status: "recommended", date: "2026-12-30", by: "Ruth" },
        { id: "11", status: "discussing", date: "2026-12-30", by: "Ruth", reconsiders: "10" },
      ],
    },
  });
  expect(decidedOn(set, "2026-12-30")).toBe(2);
  expect(decidedOn(set, "2026-12-31")).toBe(0);
});
