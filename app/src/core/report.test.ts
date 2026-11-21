import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { SetSnapshot, SnapProposal, Snapshot } from "./snapshot";
import { conflictMap, conflictPairs, conflictsWith, moveId, reportList } from "./report";

const lpo = (): SetSnapshot =>
  (JSON.parse(readFileSync(fileURLToPath(new URL("../../public/data/snapshot.json", import.meta.url)), "utf-8")) as Snapshot).sets.find((s) => s.id === "lpo")!;

const doc = (s: SetSnapshot) => s.documents[0]!.id;
// A proposal that replaces base line 0..1 of the first document with `text`; two of them on the same line hard-conflict.
const mk = (s: SetSnapshot, id: string, number: number, text: string, extra: Partial<SnapProposal> = {}): SnapProposal =>
  ({ ...s.proposals[0]!, id, number, state: "open", parentId: undefined, status: "draft", statusHistory: [], stateHistory: [], edits: { [doc(s)]: [[0, 1, [text]]] }, ...extra }) as unknown as SnapProposal;
const withProposals = (s: SetSnapshot, proposals: SnapProposal[], report_order?: string[]): SetSnapshot =>
  ({ ...s, proposals, config: { ...s.config, report_order } }) as SetSnapshot;

describe("report order", () => {
  const s = lpo();
  const three = [mk(s, "a", 3, "A"), mk(s, "b", 1, "B"), mk(s, "c", 2, "C")];

  it("puts listed ids first in listed order, then the rest by number", () => {
    expect(reportList(withProposals(s, three, ["a"])).map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(reportList(withProposals(s, three, ["c", "a"])).map((p) => p.id)).toEqual(["c", "a", "b"]);
  });
  it("is all open top-level by number with no report_order", () => {
    expect(reportList(withProposals(s, three)).map((p) => p.id)).toEqual(["b", "c", "a"]);
  });
  it("ignores unknown, withdrawn and non-open ids and omits amendments", () => {
    const list = [...three, mk(s, "w", 4, "W", { state: "withdrawn" }), mk(s, "k", 5, "K", { state: "closed" }), mk(s, "amd", 6, "M", { parentId: "a" })];
    expect(reportList(withProposals(s, list, ["zzz", "w", "k", "amd", "c"])).map((p) => p.id)).toEqual(["c", "b", "a"]);
  });
  it("moveId swaps with a neighbour and stops at the ends", () => {
    expect(moveId(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moveId(["a", "b", "c"], "a", -1)).toEqual(["a", "b", "c"]);
    expect(moveId(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
    expect(moveId(["a", "b", "c"], "z", 1)).toEqual(["a", "b", "c"]);
  });
});

describe("conflict counts", () => {
  const s = lpo();
  const set = withProposals(s, [
    mk(s, "a", 1, "A"),
    mk(s, "b", 2, "B"),
    mk(s, "kid", 3, "K", { parentId: "a" }),
    mk(s, "w", 4, "W", { state: "withdrawn" }),
    mk(s, "far", 5, "F", { edits: { [doc(s)]: [] } as never }),
  ]);
  const map = conflictMap(set);

  it("is symmetric and leaves out ancestor pairs, withdrawn and non-overlapping proposals", () => {
    expect(map.get("a")).toEqual(["b"]);
    expect(map.get("b")).toEqual(["a", "kid"]);
    expect(map.get("a")).not.toContain("kid");
    expect(map.has("w")).toBe(false);
    expect(map.get("far")).toEqual([]);
  });
  it("runs over the largest fixture well inside a second (O(n²) merges; ~15 open proposals)", () => {
    const t = performance.now();
    conflictMap(lpo());
    expect(performance.now() - t).toBeLessThan(1000);
  });
  it("counts each pair once", () => {
    expect(conflictPairs(new Map([["a", ["b"]], ["b", ["a"]]]))).toBe(1);
  });
  it("conflictsWith is false for selected ids and true for an unselected conflicting one", () => {
    expect(conflictsWith(map, "b", ["a"])).toBe(true);
    expect(conflictsWith(map, "a", ["a"])).toBe(false);
    expect(conflictsWith(map, "far", ["a"])).toBe(false);
  });
});
