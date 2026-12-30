import { describe, expect, it } from "vitest";
import { dependentsOf, dependsParts, renumbered } from "./dependsOn";
import type { SnapProposal } from "./snapshot";

const ids = new Set(["4", "4.0", "9", "7a.1", "5-alt", "12.a1"]);
const named = (line: string) => dependsParts(line, ids).flatMap((p) => p.id ?? []);

describe("dependsParts", () => {
  it("finds an id at the start, at the end and twice, and keeps every character", () => {
    const line = "#9 first, then #4.0 and again #9";
    expect(named(line)).toEqual(["9", "4.0", "9"]);
    expect(
      dependsParts(line, ids)
        .map((p) => p.text)
        .join(""),
    ).toBe(line);
  });

  it("leaves punctuation after an id as text", () => {
    expect(dependsParts("Only if #4.0.", ids)).toEqual([{ text: "Only if " }, { text: "#4.0", id: "4.0" }, { text: "." }]);
    expect(named("(#4), #9; #5-alt? #7a.1!")).toEqual(["4", "9", "5-alt", "7a.1"]);
  });

  it("reads a full stop with no space after it as the end of the id", () => {
    expect(named("Only if #9.Then it stands")).toEqual(["9"]);
    expect(named("#12.a9 and #4.5")).toEqual([]);
  });

  it("links an amendment id, and nothing that only starts like a known one", () => {
    expect(named("Unless #12.a1 passes")).toEqual(["12.a1"]);
    expect(named("#40, #4.1, #12, #9x and #x")).toEqual([]);
  });

  it("is one plain part when no id is named", () => {
    expect(dependsParts("If funded #", ids)).toEqual([{ text: "If funded #" }]);
  });
});

const p = (id: string, over: Partial<SnapProposal> = {}) =>
  ({ id, state: "open", cycle: "2027", statusHistory: [], stateHistory: [], ...over }) as unknown as SnapProposal;

describe("dependentsOf", () => {
  const named = p("9");
  const lists = (other: SnapProposal, on = named) => dependentsOf([on, other], on).map((q) => q.id);

  it("lists those whose line names the proposal, and not itself", () => {
    expect(lists(p("12", { condition: "Only if #9 passes" }))).toEqual(["12"]);
    expect(lists(p("12", { condition: "Only if #90 passes" }))).toEqual([]);
    expect(dependentsOf([p("9", { condition: "Not #9" })], named)).toEqual([]);
  });

  it("leaves out a withdrawn one, and a closed one unless both closed in one cycle", () => {
    const closed = p("12", { condition: "If #9", state: "closed" });
    expect(lists(p("12", { condition: "If #9", state: "withdrawn" }))).toEqual([]);
    expect(lists(closed)).toEqual([]);
    expect(lists(closed, p("9", { state: "closed" }))).toEqual(["12"]);
    expect(lists(closed, p("9", { state: "closed", cycle: "2028" }))).toEqual([]);
  });
});

describe("renumbered", () => {
  const carried = new Map([
    ["4", "D"],
    ["D", "E"],
  ]);

  it("names the copy of each carried proposal once, and leaves the rest as typed", () => {
    const known = new Set(["4", "4.0", "4-Alt", "D", "9"]);
    expect(renumbered("If #4 and #D pass, not #9.", known, carried)).toBe("If #D and #E pass, not #9.");
    expect(renumbered("Unless #4.0, #4.a1 or #4-Alt passes, see #4.", known, carried)).toBe("Unless #4.0, #4.a1 or #4-Alt passes, see #D.");
  });
});
