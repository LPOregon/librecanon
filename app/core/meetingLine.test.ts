import { readFileSync } from "node:fs";
import { describe, expect, it, test } from "vitest";
import { decidedOn, itemRoute, itemStands } from "./meetingLine";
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

describe("where the bar's item stands", () => {
  const DAY = "2026-12-30";
  const says = (set: SetSnapshot, id = "2", today = DAY) =>
    itemStands(
      set,
      set.proposals.find((p) => p.id === id)!,
      today,
    );
  const now = { lead: "Before the committee now", result: "", mark: "Before the committee now" };
  const held = (date: string, to: string): Partial<SnapProposal> => ({
    stateHistory: [{ id: "20", event: "held-over", date, to, note: "Waiting", by: "Ruth" }] as never,
  });

  it("is before the committee until something is recorded on it", () => {
    expect(says(base)).toEqual(now);
  });
  it("is just decided with the set's newest result, recorded today", () => {
    const entry = { id: "10", status: "recommended", date: DAY, by: "Ruth", withoutObjection: true };
    const set = patched({ "2": decided(DAY, { statusHistory: [entry] }), "3": decided(DAY, { statusHistory: [{ ...entry, id: "9" }] }) });
    expect(says(set)).toEqual({ lead: "Just decided", result: "Recommended, without objection", mark: "Just decided" });
    // Gone back to after a later result, or on another day: looked at again, with what stands on it.
    expect(says(set, "3")).toEqual({ ...now, result: "Recommended" });
    expect(says(set, "2", "2026-12-31")).toEqual({ ...now, result: "Recommended" });
  });
  it("is before the committee again once the result is taken back", () => {
    const reopened = { id: "11", status: "discussing", date: DAY, by: "Ruth", reconsiders: "10" };
    const set = patched({
      "2": { locked: true, statusHistory: [{ id: "10", status: "recommended", date: DAY, by: "Ruth" }, reopened] },
    });
    expect(says(set)).toEqual(now);
  });
  it("is held over on the day it was put off", () => {
    expect(says(patched({ "2": held(DAY, "2027-02-04") }))).toEqual({ lead: "Held over until 4 Feb 2027", result: "", mark: null });
    expect(says(patched({ "2": held("2026-12-01", "2027-02-04") }))).toEqual(now);
  });
  it("names all that one result was recorded for, and still says it of one once another is reopened", () => {
    const entry = (id: string, others: string[]) => ({
      ...{ id, status: "recommended", date: DAY, by: "Ruth", consensus: true },
      together: { group: "10", with: others },
    });
    const all = {
      "2": decided(DAY, { statusHistory: [entry("10", ["3", "5"])] }),
      "3": decided(DAY, { statusHistory: [entry("11", ["2", "5"])] }),
      "5": decided(DAY, { statusHistory: [entry("12", ["2", "3"])] }),
    };
    const said = { lead: "Just decided", result: "Recommended, by consensus", mark: "Just decided" };
    for (const id of ["2", "3", "5"]) expect(says(patched(all), id)).toEqual({ ...said, together: ["2", "3", "5"] });
    const again = { id: "13", status: "discussing", date: DAY, by: "Ruth", reconsiders: "12" };
    const one = patched({ ...all, "5": { locked: true, statusHistory: [entry("12", ["2", "3"]), again] } });
    expect(says(one, "2")).toEqual(said);
  });
});
