import { describe, expect, it } from "vitest";
import type { SetSnapshot, SnapProposal } from "./snapshot";
import { closeSelection, cycleProposals, cyclesOf, packageIds, selectionForMerge } from "./select";
import { hashFor, parseHash } from "./route";
const p = (id: string, parentId?: string) => ({ id, parentId }) as SnapProposal;
describe("closeSelection", () => {
  it("drops a redundant ancestor, keeps the child", () => {
    const byId = new Map([
      ["4.0", p("4.0")],
      ["4.0.a1", p("4.0.a1", "4.0")],
    ]);
    expect(closeSelection(byId, ["4.0", "4.0.a1"])).toEqual(["4.0.a1"]);
  });
  it("pulls in an unselected ancestor", () => {
    const byId = new Map([
      ["4.0", p("4.0")],
      ["4.0.a1", p("4.0.a1", "4.0")],
    ]);
    expect(closeSelection(byId, ["4.0.a1"])).toEqual(["4.0", "4.0.a1"]);
  });
});
it("selection URL round-trips", () => {
  const h = "#/birthday-party/combine?sel=2,3,4.2&order=2>9&blank.4.1.X=10";
  expect(hashFor(parseHash(h))).toBe(h);
});

it("merges only eligible explicit descendants", () => {
  const byId = new Map([
    ["p", p("p")],
    ["c", p("c", "p")],
    ["u", p("u")],
  ]);
  expect(selectionForMerge(byId, ["c"])).toEqual(["c"]);
  expect(selectionForMerge(byId, ["p", "c", "u"])).toEqual(["c", "u"]);
  byId.set("p", { ...p("p"), state: "withdrawn" });
  byId.set("g", p("g", "c"));
  expect(closeSelection(byId, ["c", "g"])).toEqual([]);
  expect(selectionForMerge(byId, ["c", "g", "u"])).toEqual(["u"]);
});

it("loads a recommended package without a recommendation removed from the report, or its amendments", () => {
  const statuses = [{ id: "recommended", label: "Recommended", applies_to: ["proposal", "amendment"], decided: true, in_package: true }];
  const decided = (id: string, extra: Partial<SnapProposal> = {}) =>
    ({
      id,
      number: 1,
      state: "open",
      status: "recommended",
      locked: true,
      statusHistory: [{ id: `d-${id}`, status: "recommended" }],
      ...extra,
    }) as SnapProposal;
  const cut = { id: "v", decision: "d-a", question: "Remove it?", placement: "cut" as const, carried: true, boundRev: 1, by: "Chair" };
  const set = {
    id: "birthday-party",
    config: { statuses },
    documents: [],
    editions: [],
    proposals: [
      decided("a", { placementHistory: [cut] }),
      decided("a1", { parentId: "a" }),
      decided("b"),
      decided("c", { placementHistory: [{ ...cut, decision: "d-c", carried: false }] }),
    ],
  } as unknown as SetSnapshot;
  expect(packageIds(set)).toEqual(["b", "c"]);
});

describe("cycles", () => {
  const q = (number: number, cycle: string, state: SnapProposal["state"] = "closed", folded?: boolean) =>
    ({ id: String(number), number, cycle, state, ...(folded && { folded }) }) as SnapProposal;
  const ids = (list: SnapProposal[]) => list.map((p) => p.number);
  it("an earlier cycle shows what New term closed in it; the current one shows everything else, a renamed label included", () => {
    // 2025 was closed by New term; 2027 is a label renamed to 2029 mid-cycle (an open, a withdrawn and a folded proposal still carry it).
    const set = {
      config: { cycle: "2029" },
      proposals: [
        q(1, "2025"),
        q(2, "2025", "withdrawn"),
        q(3, "2027", "open"),
        q(4, "2027", "withdrawn"),
        q(5, "2027", "closed", true),
        q(6, "2029", "open"),
      ],
    } as unknown as SetSnapshot;
    expect(ids(cycleProposals(set, "2029"))).toEqual([3, 4, 5, 6]);
    expect(ids(cycleProposals(set, "2025"))).toEqual([1, 2]);
    expect(cyclesOf(set)).toEqual(["2029", "2025"]);
  });
  it("cyclesOf lists the current cycle first, even with no proposal yet, then closed ones most recent first", () => {
    const set = {
      config: { cycle: "2031" },
      proposals: [q(1, "2025"), q(2, "2027"), q(3, "2025"), q(4, "2029"), q(5, "2029")],
    } as unknown as SetSnapshot;
    expect(cyclesOf(set)).toEqual(["2031", "2029", "2025", "2027"]);
  });
});
