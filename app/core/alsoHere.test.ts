import { describe, expect, it } from "vitest";
import { alsoHere, locationsOf } from "./alsoHere";
import type { SetSnapshot, SnapProposal } from "./snapshot";

const text = [
  "# House Rules",
  "",
  "## Rule 1",
  "",
  "### 1.1 Quiet hours",
  "",
  "Quiet at ten.",
  "",
  "### 1.2 Pets",
  "",
  "One pet.",
  "",
].join("\n");
const p = (id: string, line: number, over: Partial<SnapProposal> = {}): SnapProposal =>
  ({
    id,
    number: id.charCodeAt(0) * 10 + (id.length > 1 ? Number(id.slice(3)) : 0),
    title: id,
    state: "open",
    status: "recommended",
    locked: true,
    alternatives: [],
    statusHistory: [{ id: "1", status: "recommended" }],
    placementHistory: [],
    edits: { rules: [[line, line + 1, ["Changed."]]] },
    ...over,
  }) as unknown as SnapProposal;
const set = (...proposals: SnapProposal[]): SetSnapshot =>
  ({
    id: "s",
    config: {
      statuses: [
        { id: "review", label: "Under review", applies_to: ["proposal"] },
        { id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true, in_package: true },
        { id: "against", label: "Not recommended", applies_to: ["proposal"], decided: true },
      ],
      documents: [{ id: "rules", title: "House Rules", structure: { level1: "Rule", level2: "Rule" } }],
    },
    documents: [{ id: "rules", base: { sha: "a", text } }],
    proposals,
  }) as unknown as SetSnapshot;
const named = (s: SetSnapshot, id: string) => {
  const { unit, others } = alsoHere(
    s,
    s.proposals.find((x) => x.id === id)!,
  );
  return [unit, ...others.map((o) => `${o.p.id} ${o.standing}${o.competes ? " competes" : ""}`)];
};
const open = { status: "review", locked: false, statusHistory: [] } as Partial<SnapProposal>;

describe("alsoHere", () => {
  it("names the open proposals on the same provision, with their standing, from both sides", () => {
    const s = set(p("G", 6), p("M", 6), p("N", 6, open), p("P", 10));
    expect(named(s, "G")).toEqual(["rule", "M recommended", "N undecided"]);
    expect(named(s, "M")).toEqual(["rule", "G recommended", "N undecided"]);
    expect(named(s, "P")).toEqual(["rule"]);
  });
  it("marks a declared competing version", () => {
    expect(named(set(p("G", 6), p("M", 6, { alternatives: ["G"] })), "G")).toEqual(["rule", "M recommended competes"]);
  });
  it("leaves out what is withdrawn, closed, decided against or already in the text, and the proposal's own family", () => {
    const against = { status: "against", statusHistory: [{ id: "1", status: "against" }] } as Partial<SnapProposal>;
    const s = set(
      p("G", 6),
      p("H", 6, { state: "withdrawn" } as Partial<SnapProposal>),
      p("I", 6, { state: "closed" } as Partial<SnapProposal>),
      p("J", 6, against),
      p("K", 6, { behind: { onto: "adopted", result: "empty" } } as Partial<SnapProposal>),
      p("G.a1", 6, { ...open, parentId: "G" }),
      p("G.a2", 6, { ...open, parentId: "G", edits: { rules: [[6, 7, ["Changed again."]]] } }),
    );
    expect(named(s, "G")).toEqual(["rule"]);
    expect(named(s, "G.a1")).toEqual(["rule", "G.a2 undecided"]);
  });
});

it("cites the provisions a proposal changes", () => {
  const s = set(p("G", 6));
  expect(locationsOf(s, s.proposals[0]!)).toEqual(["Rule 1 Rule 1.1"]);
});

it("names the shared places once a proposal changes more than one", () => {
  const two = p("G", 6, {
    edits: {
      rules: [
        [6, 7, ["Changed."]],
        [10, 11, ["Two pets."]],
      ],
    },
  });
  const s = set(two, p("M", 6), p("N", 10, open));
  const at = (id: string) =>
    alsoHere(
      s,
      s.proposals.find((x) => x.id === id)!,
    ).others.map((o) => [o.p.id, o.at]);
  expect(at("G")).toEqual([
    ["M", "Rule 1.1"],
    ["N", "Rule 1.2"],
  ]);
  // One place of its own: "this" says which.
  expect(at("M")).toEqual([["G", undefined]]);
});
