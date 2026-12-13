import { expect, it } from "vitest";
import { rankingDraft, rankGrid } from "./ranking";
const vote = (order: string[], out: string[] = []) => ({ name: "x", order, out });
const items = ["A", "B", "C"];
it("closes gaps and scores omissions last, counting explicit cuts only", () => {
  expect(rankGrid(items, [vote(["Z", "B"], ["A"])])).toEqual([
    { id: "B", ranks: [1], median: 1, mean: 1, out: 0 },
    { id: "A", ranks: [null], median: 3, mean: 3, out: 1 },
    { id: "C", ranks: [null], median: 3, mean: 3, out: 0 },
  ]);
});
it("keeps report order for ties and empty grids", () => {
  expect(rankGrid(items, []).map((r) => r.id)).toEqual(items);
  expect(rankGrid(items, [vote(["B", "A", "C"]), vote(["B", "C", "A"])]).map((r) => [r.id, r.mean])).toEqual([
    ["B", 1],
    ["A", 2.5],
    ["C", 2.5],
  ]);
});
it("breaks equal even medians by mean", () => {
  const ids = Array.from({ length: 100 }, (_, i) => String(i));
  const votes = [
    [9, 8],
    [10, 11],
    [11, 10],
    [100, 12],
  ].map(([a, b]) => {
    const order = ids.slice(0, 98);
    order.splice(Math.min(a!, b!) - 1, 0, "");
    order.splice(Math.max(a!, b!) - 1, 0, "");
    order[a! - 1] = "A";
    order[b! - 1] = "B";
    return vote(order);
  });
  expect(
    rankGrid(["A", "B", ...ids.slice(0, 98)], votes)
      .filter((r) => ["A", "B"].includes(r.id))
      .map((r) => [r.id, r.median]),
  ).toEqual([
    ["B", 10.5],
    ["A", 10.5],
  ]);
});
it("keeps moves and omissions while the package changes", () => {
  expect(rankingDraft(["A", "B", "C", "D"], ["B", "Z", "A", "", "C"])).toEqual(["B", "A", "D", "", "C"]);
});
it("treats a draft with no divider as all ranked", () => {
  expect(rankingDraft(["A", "B", "C"], ["B", "A"])).toEqual(["B", "A", "C", ""]);
});
