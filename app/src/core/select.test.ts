import { describe, expect, it } from "vitest";
import type { SetSnapshot, SnapProposal } from "./snapshot";
import { closeSelection, packageIds, selectionForMerge } from "./select";
import { hashFor, parseHash } from "./route";
const p = (id: string, parentId?: string) => ({ id, parentId }) as SnapProposal;
describe("closeSelection", () => {
  it("drops a redundant ancestor, keeps the child", () => {
    const byId = new Map([["4.0", p("4.0")], ["4.0.a1", p("4.0.a1", "4.0")]]);
    expect(closeSelection(byId, ["4.0", "4.0.a1"])).toEqual(["4.0.a1"]);
  });
  it("pulls in an unselected ancestor", () => {
    const byId = new Map([["4.0", p("4.0")], ["4.0.a1", p("4.0.a1", "4.0")]]);
    expect(closeSelection(byId, ["4.0.a1"])).toEqual(["4.0", "4.0.a1"]);
  });
});
it("selection URL round-trips", () => {
  const h = "#/lpo/combine?sel=2,3,4.2&order=2>9&blank.4.1.X=10";
  expect(hashFor(parseHash(h))).toBe(h);
});

it("merges only eligible explicit descendants", () => {
  const byId = new Map([["p", p("p")], ["c", p("c", "p")], ["u", p("u")]]);
  expect(selectionForMerge(byId, ["c"])).toEqual(["c"]);
  expect(selectionForMerge(byId, ["p", "c", "u"])).toEqual(["c", "u"]);
  byId.set("p", { ...p("p"), state: "withdrawn" });
  byId.set("g", p("g", "c"));
  expect(closeSelection(byId, ["c", "g"])).toEqual([]);
  expect(selectionForMerge(byId, ["c", "g", "u"])).toEqual(["u"]);
});

it("loads a recommended package without a recommendation removed from the report, or its amendments", () => {
  const statuses = [{ id: "recommended", label: "Recommended", applies_to: ["proposal", "amendment"], decided: true, in_package: true }];
  const decided = (id: string, extra: Partial<SnapProposal> = {}) => ({ id, number: 1, state: "open", status: "recommended", locked: true, statusHistory: [{ id: `d-${id}`, status: "recommended" }], ...extra }) as SnapProposal;
  const cut = { id: "v", decision: "d-a", question: "Remove it?", placement: "cut" as const, carried: true, boundRev: 1, by: "Chair" };
  const set = { id: "lpo", config: { statuses }, documents: [], editions: [], proposals: [decided("a", { placementHistory: [cut] }), decided("a1", { parentId: "a" }), decided("b"), decided("c", { placementHistory: [{ ...cut, decision: "d-c", carried: false }] })] } as unknown as SetSnapshot;
  expect(packageIds(set)).toEqual(["b", "c"]);
});
