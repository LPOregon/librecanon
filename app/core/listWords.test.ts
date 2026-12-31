import { describe, expect, it } from "vitest";
import { arrivalWords, leftSelectionWords, noLongerFits, rivalStanding } from "./listWords";
import type { SetSnapshot, SnapProposal } from "./snapshot";

const p = (id: string, patch: Partial<SnapProposal> = {}): SnapProposal =>
  ({
    id,
    number: 1,
    state: "open",
    status: "proposed",
    locked: false,
    edits: {},
    alternatives: [],
    statusHistory: [],
    stateHistory: [],
    ...patch,
  }) as unknown as SnapProposal;
const statuses = [
  { id: "proposed", label: "Under review", applies_to: ["proposal"] },
  { id: "recommended", label: "Recommended", decided: true, in_package: true, applies_to: ["proposal"] },
  { id: "not-recommended", label: "Not recommended", decided: true, applies_to: ["proposal"] },
];
const set = (...proposals: SnapProposal[]) => ({ proposals, config: { statuses } }) as unknown as SetSnapshot;
const against = { status: "not-recommended", locked: true };

describe("what left the selection", () => {
  it("says why, one sentence for each reason", () => {
    const s = set(
      p("Q", against),
      p("R", against),
      p("S", { state: "withdrawn" }),
      p("S.a1", { parentId: "S" }),
      p("T", { state: "closed" }),
      p("U.a1", { ...against, parentId: "U" }),
      p("Q.a1", { parentId: "Q" }),
    );
    expect(leftSelectionWords(s, ["Q"])).toBe("#Q left the selection: it was not recommended.");
    expect(leftSelectionWords(s, ["Q", "R"])).toBe("#Q and #R left the selection: they were not recommended.");
    expect(leftSelectionWords(s, ["S", "T"])).toBe("#S left the selection: it was withdrawn. #T left the selection: it is closed.");
    expect(leftSelectionWords(s, ["S.a1"])).toBe("#S.a1 left the selection: the proposal it amends was withdrawn.");
    expect(leftSelectionWords(s, ["U.a1"])).toBe("#U.a1 left the selection: it was decided against.");
    expect(leftSelectionWords(s, ["Q.a1"])).toBe("#Q.a1 left the selection: the proposal it amends was decided against.");
    expect(leftSelectionWords(s, ["nobody"])).toBe("");
  });
});

describe("one the committee had recommended", () => {
  it("is no longer recommended", () => {
    const history = [
      { id: "1", status: "recommended" },
      { id: "2", status: "recommended", reconsiders: "1" },
      { id: "3", status: "not-recommended" },
    ] as SnapProposal["statusHistory"];
    const turned = p("Q", { ...against, statusHistory: history });
    expect(leftSelectionWords(set(turned), ["Q"])).toBe("#Q left the selection: it is no longer recommended.");
  });
});

describe("arriving on Combined", () => {
  it("does not say one is showing when it no longer fits", () => {
    expect(arrivalWords(["B"], ["B"])).toBe(noLongerFits(["B"]));
    expect(arrivalWords(["B"], ["B"])).not.toContain("Showing");
    expect(arrivalWords(["A", "B"], ["B"])).toBe(`Showing #A in the combined text. It is now your selection. ${noLongerFits(["B"])}`);
    expect(arrivalWords(["A"], [])).toBe("Showing #A in the combined text. It is now your selection.");
  });
});

it("says where a competing version stands once there is something to say", () => {
  const s = set();
  expect(rivalStanding(s, p("O", { status: "recommended", locked: true }))).toBe("recommended");
  expect(rivalStanding(s, p("P", against))).toBe("not recommended");
  expect(rivalStanding(s, p("P", { state: "withdrawn" }))).toBe("withdrawn");
  expect(rivalStanding(s, p("P"))).toBe("");
});
