import { describe, expect, it } from "vitest";
import {
  goesWithLine,
  goesWithNote,
  lastTie,
  leavable,
  MAX_TIED,
  tieChoices,
  tiedTogether,
  tieGroups,
  unselectedCompanions,
} from "./goesWith";
import type { SetSnapshot, SnapProposal } from "./snapshot";

const statuses = [
  { id: "open", label: "Under discussion", applies_to: ["proposal"], default: true },
  { id: "yes", label: "Recommended", applies_to: ["proposal"], decided: true, in_package: true },
  { id: "no", label: "Not recommended", applies_to: ["proposal"], decided: true },
  { id: "pending", label: "Pending", applies_to: ["amendment"], default: true },
];
const item = (id: string, more: Partial<SnapProposal> = {}): SnapProposal =>
  ({
    id,
    title: id,
    author: "Ann",
    state: "open",
    status: more.parentId ? "pending" : "open",
    statusHistory: [],
    considerationHistory: [],
    stateHistory: [],
    alternatives: [],
    locked: false,
    edits: {},
    body: [],
    ...more,
  }) as unknown as SnapProposal;
const setOf = (...proposals: SnapProposal[]) =>
  ({ id: "s", config: { statuses, documents: [] }, documents: [], proposals }) as unknown as SetSnapshot;
/** Items that go together. */
const group = (...items: SnapProposal[]) => items.map((p) => ({ ...p, goesWith: items.filter((q) => q !== p).map((q) => q.id) }));
const ids = (list: readonly SnapProposal[]) => list.map((p) => p.id);
const anyone = () => true;

describe("the words", () => {
  it("names one, two and more", () => {
    expect(goesWithLine({})).toBe("");
    expect(goesWithLine({ goesWith: ["B"] })).toBe("#B");
    expect(goesWithLine({ goesWith: ["B", "C"] })).toBe("#B and #C");
    expect(goesWithLine({ goesWith: ["B", "C", "D"] })).toBe("#B, #C and #D");
  });

  it("says in the history who is in the group now, or whom it left, on one line a backup takes", () => {
    expect(goesWithNote(["B", "C"], [])).toBe("Now with #B and #C");
    expect(goesWithNote([], ["B"])).toBe("No longer with #B");
    const long = Array.from({ length: 19 }, (_, i) => `${i}-${"x".repeat(60)}`);
    expect(goesWithNote(long, [])).toBe("Now with 19 other proposals");
  });

  it("finds the newest change of what it goes with", () => {
    const event = (id: string, e: string) => ({ id, event: e, by: "Ann", date: "2027-01-01" });
    expect(lastTie(item("A"))).toBe(0);
    const stateHistory = [event("3", "goes-with"), event("7", "goes-with"), event("9", "assigned")] as SnapProposal["stateHistory"];
    expect(lastTie(item("A", { stateHistory }))).toBe(7);
  });
});

describe("what can be tied", () => {
  it("offers open top-level proposals that are no report, and nothing already in the group", () => {
    const [a, b] = group(item("A"), item("B"));
    const report = item("R", { minorityReport: { for: "A", declaredAt: "", signers: [] } });
    const set = setOf(
      a!,
      b!,
      item("C"),
      item("C.a1", { parentId: "C" }),
      item("W", { state: "withdrawn" }),
      item("X", { state: "closed" }),
      report,
    );
    expect(ids(tieChoices(set, a!, anyone))).toEqual(["C"]);
    expect(ids(tieChoices(set, set.proposals[2]!, anyone))).toEqual(["A", "B"]);
    for (const at of [3, 4, 5, 6]) expect(tieChoices(set, set.proposals[at]!, anyone)).toEqual([]);
  });

  it("offers an author their own on either side", () => {
    const set = setOf(item("A", { author: "Ann" }), item("B", { author: "Bo" }), item("C", { author: "Cy" }));
    const own = (name: string) => (p: SnapProposal) => p.author === name;
    expect(ids(tieChoices(set, set.proposals[0]!, own("Ann")))).toEqual(["B", "C"]);
    expect(ids(tieChoices(set, set.proposals[0]!, own("Bo")))).toEqual(["B"]);
    expect(tieChoices(set, set.proposals[0]!, own("Dee"))).toEqual([]);
  });

  it("offers none that would put two competing versions together, declared on either side and through the groups", () => {
    const [b, c] = group(item("B"), item("C", { alternatives: ["A"] }));
    expect(tieChoices(setOf(item("A"), b!, c!), item("A"), anyone)).toEqual([]);
  });

  it("names everyone who will end up together, and stops at the most a group holds", () => {
    const [a, b] = group(item("A"), item("B"));
    const [c, d] = group(item("C"), item("D"));
    expect(ids(tiedTogether(setOf(a!, b!, c!, d!), a!, d!))).toEqual(["A", "B", "C", "D"]);
    const full = group(...Array.from({ length: MAX_TIED }, (_, i) => item(`F${i}`)));
    expect(tieChoices(setOf(item("A"), ...full), item("A"), anyone)).toEqual([]);
    const room = group(...Array.from({ length: MAX_TIED - 1 }, (_, i) => item(`F${i}`)));
    expect(tieChoices(setOf(item("A"), ...room), item("A"), anyone)).toHaveLength(MAX_TIED - 1);
  });

  it("lets one leave, a withdrawn one too, but nothing of a closed cycle", () => {
    const [a, b] = group(item("A", { state: "withdrawn" }), item("B"));
    expect(leavable(setOf(a!, b!), a!)).toBe(true);
    const [c, d] = group(item("C", { state: "withdrawn" }), item("D", { state: "closed" }));
    expect(leavable(setOf(c!, d!), c!)).toBe(false);
    expect(leavable(setOf(item("A")), item("A"))).toBe(false);
  });

  it("lists each group once, in the order of its first row", () => {
    const [a, d] = group(item("A"), item("D"));
    const [b, c] = group(item("B"), item("C"));
    expect(tieGroups([item("Z"), b!, a!, c!, d!]).map(ids)).toEqual([
      ["B", "C"],
      ["A", "D"],
    ]);
  });
});

describe("what Combined says is not selected", () => {
  const said = (set: SetSnapshot, ...picked: string[]) =>
    unselectedCompanions(set, picked).map(({ p, via, missing }) => `${p.id} ${via} ${missing.map((m) => m.id).join(" ")}`);

  it("says what a Depends on line names, each once, with where it stands and whether it can be added", () => {
    const set = setOf(
      item("P", { condition: "With #N and #O, and #N again; not #Zed" }),
      item("N", { status: "yes", locked: true }),
      item("O", { status: "no", locked: true }),
    );
    expect(unselectedCompanions(set, ["P"])).toEqual([
      {
        p: set.proposals[0],
        via: "depends",
        missing: [
          { id: "N", standing: "recommended", selectable: true },
          { id: "O", standing: "not recommended", selectable: false },
        ],
      },
    ]);
    expect(said(set, "P", "N")).toEqual(["P depends O"]);
    expect(said(set, "N")).toEqual([]);
  });

  it("offers to add none that competes with what is selected or with another named", () => {
    const set = setOf(
      item("P", { condition: "Only if #R does not pass; with #N or #O", alternatives: ["R"] }),
      item("R"),
      item("N"),
      item("O", { alternatives: ["N"] }),
    );
    expect(unselectedCompanions(set, ["P"])[0]!.missing.map((m) => [m.id, m.selectable])).toEqual([
      ["R", false],
      ["N", false],
      ["O", false],
    ]);
  });

  it("judges what an amendment amends with it, and lets one that cannot be added stand in nobody's way", () => {
    const set = setOf(
      item("P", { condition: "With #N.a1" }),
      item("Q", { alternatives: ["N"] }),
      item("N"),
      item("N.a1", { parentId: "N" }),
      item("R", { condition: "With #S or #W" }),
      item("S"),
      item("W", { state: "withdrawn", alternatives: ["S"] }),
    );
    const can = (...picked: string[]) => unselectedCompanions(set, picked).flatMap((u) => u.missing.map((m) => [m.id, m.selectable]));
    expect(can("P", "Q")).toEqual([["N.a1", false]]);
    expect(can("P")).toEqual([["N.a1", true]]);
    expect(can("R")).toEqual([
      ["S", true],
      ["W", false],
    ]);
  });

  it("says each group once, without what the line has named", () => {
    const [a, b, c] = group(item("A", { condition: "After #C" }), item("B"), item("C"));
    const set = setOf(a!, b!, c!);
    expect(said(set, "A", "B")).toEqual(["A depends C"]);
    expect(said(set, "B")).toEqual(["B goes A C"]);
    expect(said(set, "A", "B", "C")).toEqual([]);
  });

  it("counts a parent as selected with its amendment, ticked alone or beside it, and a folded amendment with its parent", () => {
    const set = setOf(
      item("P", { condition: "With #N and #N.a2" }),
      item("N"),
      item("N.a1", { parentId: "N" }),
      item("N.a2", { parentId: "N", state: "closed", folded: true }),
    );
    expect(said(set, "P", "N.a1")).toEqual([]);
    expect(said(set, "P", "N", "N.a1")).toEqual([]);
    expect(said(set, "P")).toEqual(["P depends N N.a2"]);
    // Still open, but its parent holds its words already: nothing of it is left to select.
    Object.assign(set.proposals[3]!, { state: "open", folded: undefined, behind: { onto: "N", result: "empty" } });
    expect(said(set, "P", "N")).toEqual([]);
  });
});
