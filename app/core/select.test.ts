import { describe, expect, it } from "vitest";
import type { SetSnapshot, SnapProposal } from "./snapshot";
import {
  behindMark,
  closeSelection,
  cycleProposals,
  cyclesOf,
  packageIds,
  selectableIds,
  selectionForMerge,
  undecidedIds,
  underDecidedAgainst,
  leftOutOfAll,
} from "./select";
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

it("credits a change to the parent, not to a selected amendment whose wording the parent already holds", () => {
  const byId = new Map([
    ["p", p("p")],
    ["c", { ...p("c", "p"), behind: { onto: "p", result: "empty" } } as SnapProposal],
    ["d", p("d", "p")],
  ]);
  expect(selectionForMerge(byId, ["p", "c"])).toEqual(["p"]);
  expect(selectionForMerge(byId, ["c"])).toEqual(["c"]);
  expect(selectionForMerge(byId, ["p", "c", "d"])).toEqual(["d"]);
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

it("does not select a proposal the committee decided against, one withdrawn, or one folded or closed (B14)", () => {
  const statuses = [
    { id: "open", label: "Discussing", applies_to: ["proposal", "amendment"] },
    { id: "keep", label: "Keep", applies_to: ["proposal"], decided: true, in_package: true },
    { id: "cut", label: "Cut", applies_to: ["proposal"], decided: true },
    { id: "adopted", label: "Adopted", applies_to: ["amendment"], decided: true, enables_fold: true },
  ];
  const row = (id: string, status: string, extra: Partial<SnapProposal> = {}) =>
    ({ id, status, state: "open", locked: status !== "open", ...extra }) as SnapProposal;
  const set = {
    config: { statuses },
    proposals: [
      row("A", "open"),
      row("B", "keep"),
      row("C", "cut"),
      row("C.a1", "open", { parentId: "C" }),
      row("B.a1", "open", { parentId: "B", state: "withdrawn" }),
      row("B.a2", "adopted", { parentId: "B" }),
      row("B.a3", "adopted", { parentId: "B", state: "closed", folded: true } as Partial<SnapProposal>),
      // Reopened: the status is still "cut" but nothing stands.
      row("D", "cut", { locked: false }),
    ],
  } as unknown as SetSnapshot;
  expect(selectableIds(set, ["A", "B", "C", "C.a1", "B.a1", "B.a2", "B.a3", "D", "not-loaded-yet"])).toEqual([
    "A",
    "B",
    "B.a2",
    "D",
    "not-loaded-yet",
  ]);
});

it("does not select a minority report that asks for no change", () => {
  const item = (id: string, edits: SnapProposal["edits"], minorityReport?: object) =>
    ({ id, state: "open", status: "s", edits, ...(minorityReport && { minorityReport }) }) as SnapProposal;
  const own = { d: [[0, 1, ["x"]]] } as unknown as SnapProposal["edits"];
  const set = {
    config: { statuses: [{ id: "s", label: "S" }] },
    proposals: [item("1", own), item("2", {}, { for: "1" }), item("3", own, { for: "1" })],
  } as unknown as SetSnapshot;
  expect(selectableIds(set, ["1", "2", "3"])).toEqual(["1", "3"]);
});

it("the Notice names as not in it only the competing versions still to be decided", () => {
  const statuses = [
    { id: "carried", label: "Carried", decided: true, in_package: true },
    { id: "lost", label: "Lost", decided: true },
    { id: "talking", label: "Talking" },
  ];
  const item = (id: string, over: Partial<SnapProposal> = {}) =>
    ({ id, state: "open", status: "talking", locked: false, ...over }) as SnapProposal;
  const set = {
    config: { statuses },
    proposals: [
      item("open"),
      item("voting", { locked: true }),
      item("cut", { status: "lost", locked: true }),
      item("carried", { status: "carried", locked: true }),
      item("withdrawn", { state: "withdrawn" }),
      item("folded", { state: "closed", folded: true }),
    ],
  } as unknown as SetSnapshot;
  expect(undecidedIds(set, ["open", "voting", "cut", "carried", "withdrawn", "folded"])).toEqual(["open", "voting"]);
});

describe("behindMark", () => {
  it("marks what is still open, one whose vote is open included, and nothing withdrawn or under a decision against", () => {
    const behind = { onto: "adopted", result: "rebased" } as const;
    const p = (id: string, over: object = {}) =>
      ({ id, state: "open", status: "open", statusHistory: [], locked: false, behind, ...over }) as unknown as SnapProposal;
    const no = { status: "no", statusHistory: [{ id: "1", status: "no" }], locked: true };
    const proposals = [
      p("voting", { locked: true }),
      p("no", no),
      p("under", { parentId: "no" }),
      p("gone", { state: "withdrawn" }),
      p("folded", { state: "closed", folded: true }),
      p("in", { state: "closed", folded: true, behind: { onto: "adopted", result: "empty" } }),
    ];
    const set = {
      proposals,
      config: { statuses: [{ id: "no", label: "No", applies_to: ["proposal"], decided: true }] },
    } as unknown as SetSnapshot;
    expect(proposals.filter((x) => behindMark(set, x)).map((x) => x.id)).toEqual(["voting", "in"]);
  });
});

describe("underDecidedAgainst", () => {
  it("holds for a proposal decided against and for the amendments under it", () => {
    const p = (id: string, over: object = {}) =>
      ({ id, status: "open", statusHistory: [], locked: false, ...over }) as unknown as SnapProposal;
    const no = { status: "no", statusHistory: [{ id: "1", status: "no" }], locked: true };
    const proposals = [p("A", no), p("a1", { parentId: "A" }), p("B")];
    const set = {
      proposals,
      config: { statuses: [{ id: "no", label: "No", applies_to: ["proposal"], decided: true }] },
    } as unknown as SetSnapshot;
    expect(proposals.map((x) => underDecidedAgainst(set, x))).toEqual([true, true, false]);
  });
});

it('leaves out of "All" what is open and decided against, and what is under it, but not what stays', () => {
  const set = {
    config: {
      statuses: [
        { id: "new", label: "New" },
        { id: "no", label: "Not recommended", decided: true },
      ],
    },
    proposals: [
      { id: "A", status: "no", locked: true, state: "open" },
      { id: "A.1", status: "new", state: "open", parentId: "A" },
      { id: "A.2", status: "new", state: "open", parentId: "A" },
      { id: "B", status: "no", locked: true, state: "closed" },
      { id: "C", status: "new", state: "open" },
    ],
  } as unknown as SetSnapshot;
  expect([...leftOutOfAll(set, () => false)]).toEqual(["A", "A.1", "A.2"]);
  // A declared minority report stays, even where it is under one decided against.
  expect([...leftOutOfAll(set, (p) => p.id === "A.2")]).toEqual(["A", "A.1"]);
  expect([...leftOutOfAll(set, (p) => p.id === "A")]).toEqual([]);
});
