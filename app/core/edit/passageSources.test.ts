import { describe, expect, it } from "vitest";
import type { Edit } from "../merge/merge";
import type { SetSnapshot, SnapProposal } from "../snapshot";
import { acceptSource, freshOffers, inputsKey, keptPicks, pinnedSet, pinSources, sourceUpdates, wordingOver } from "./passageSources";
import { NO_SOURCES, offersFor } from "./workbench";

const prop = (id: string, revision: number, edits: Edit[], more: Partial<SnapProposal> = {}): SnapProposal =>
  ({
    id,
    number: 1,
    title: id,
    state: "open",
    status: "discussing",
    depth: 0,
    revision,
    edits: { bylaws: edits },
    alternatives: [],
    blanks: {},
    ...more,
  }) as unknown as SnapProposal;
const setOf = (proposals: SnapProposal[]): SetSnapshot =>
  ({
    id: "s",
    config: {},
    editions: [],
    proposals,
    documents: [{ id: "bylaws", base: { sha: "x", text: "a\nb\nc\nd\ne\nf" } }],
  }) as unknown as SetSnapshot;
const RANGES = [{ docId: "bylaws", range: [1, 3] as [number, number] }];
const B2 = prop("B", 2, [[1, 2, ["b2"]]]);

describe("pinning", () => {
  it("pins a source when it is ticked and keeps that revision while the live record moves on", () => {
    const pins = pinSources(setOf([B2]), {}, ["B"]);
    expect(pins["B"]!.revision).toBe(2);
    const live = setOf([prop("B", 3, [[1, 2, ["b3"]]])]);
    expect(pinSources(live, pins, ["B"])["B"]!.revision).toBe(2);
    expect(pinnedSet(live, pins).proposals[0]!.edits["bylaws"]).toEqual([[1, 2, ["b2"]]]);
  });
  it("drops the pin on untick, so a later tick takes the revision then current", () => {
    const pins = pinSources(setOf([B2]), {}, ["B"]);
    expect(pinSources(setOf([B2]), pins, [])).toEqual({});
    expect(pinSources(setOf([prop("B", 3, [[1, 2, ["b3"]]])]), {}, ["B"])["B"]!.revision).toBe(3);
  });
  it("a pinned proposal that is withdrawn live reads withdrawn in the pinned set", () => {
    const pins = pinSources(setOf([B2]), {}, ["B"]);
    const pinned = pinnedSet(setOf([{ ...B2, state: "withdrawn" } as SnapProposal]), pins).proposals[0]!;
    expect([pinned.state, pinned.revision]).toEqual(["withdrawn", 2]);
  });
  it("only the merge inputs are pinned: everything else a reader may see is the live record's", () => {
    const pins = pinSources(setOf([{ ...B2, comments: [{ by: "Old", body: "x" }] } as unknown as SnapProposal]), {}, ["B"]);
    expect(Object.keys(pins["B"]!).sort()).toEqual(["blanks", "edits", "revision", "wordingFrom"]);
    const live = setOf([
      {
        ...prop("B", 3, [[1, 2, ["b3"]]]),
        title: "Retitled",
        comments: [],
        behind: { onto: "adopted", result: "conflict" },
      } as unknown as SnapProposal,
    ]);
    const merged = pinnedSet(live, pins).proposals[0]!;
    expect([merged.title, merged.comments, merged.behind?.result, merged.revision, merged.edits["bylaws"]]).toEqual([
      "Retitled",
      [],
      "conflict",
      2,
      [[1, 2, ["b2"]]],
    ]);
  });
});

describe("what changed since the sources were pinned", () => {
  const pins = pinSources(setOf([B2]), {}, ["B"]);
  it("an unrelated proposal changing, or the same inputs at the same revision, is nothing to review", () => {
    const D = prop("D", 1, [[5, 6, ["d"]]]);
    expect(sourceUpdates(setOf([B2, D]), pins, RANGES)).toEqual([]);
    expect(
      sourceUpdates(setOf([{ ...B2, title: "renamed", updatedAt: "later" } as SnapProposal, { ...D, revision: 2 }]), pins, RANGES),
    ).toEqual([]);
  });
  it("a title-only change, or an edit to another document or another part of this one, is not a change to review", () => {
    const retitled = setOf([{ ...B2, title: "New title", revision: 3 } as SnapProposal]);
    expect(sourceUpdates(retitled, pins, RANGES)).toEqual([]);
    const elsewhere = setOf([
      {
        ...B2,
        revision: 3,
        edits: {
          bylaws: [
            [1, 2, ["b2"]],
            [5, 6, ["far away"]],
          ],
          other: [[0, 1, ["x"]]],
        },
      } as unknown as SnapProposal,
    ]);
    expect(sourceUpdates(elsewhere, pins, RANGES)).toEqual([]);
  });
  it("a newly shared touching proposal is offered unchecked and named as new", () => {
    const C = prop("C", 1, [[2, 3, ["c"]]]);
    const before = offersFor(setOf([B2]), undefined, RANGES, NO_SOURCES);
    const known = new Set(before.map((o) => o.id));
    const now = offersFor(setOf([B2, C]), undefined, RANGES, { ...NO_SOURCES, ids: ["B"] });
    expect(freshOffers(now, known)).toEqual(["C"]);
    expect(now.find((o) => o.id === "C")!.state).toBe("selectable");
  });
  it("a new revision is an update, and the preview keeps the pinned one until it is accepted", () => {
    const live = setOf([prop("B", 3, [[1, 2, ["b3"]]])]);
    expect(sourceUpdates(live, pins, RANGES)).toEqual([
      { id: "B", pinnedRevision: 2, availableRevision: 3, key: inputsKey(live.proposals[0]!), state: "changed" },
    ]);
    expect(pinnedSet(live, pins).proposals[0]!.revision).toBe(2);
    // keeping revision 2 changes nothing, and the update can be reviewed again
    expect(sourceUpdates(live, pins, RANGES)).toHaveLength(1);
  });
  it("an upstream change to a source's effective edits is an update even though its revision did not move", () => {
    const live = setOf([prop("B", 2, [[1, 2, ["b-from-new-parent"]]])]);
    expect(sourceUpdates(live, pins, RANGES)[0]).toMatchObject({ id: "B", pinnedRevision: 2, availableRevision: 2, state: "changed" });
  });
  it("a revision that no longer touches the passage says so", () => {
    expect(sourceUpdates(setOf([prop("B", 3, [[5, 6, ["z"]]])]), pins, RANGES)[0]!.state).toBe("moved");
  });
  it("a withdrawn source, or one whose ancestor is withdrawn, or one gone from the record, is withdrawn", () => {
    expect(sourceUpdates(setOf([{ ...B2, state: "withdrawn" } as SnapProposal]), pins, RANGES)[0]!.state).toBe("withdrawn");
    const child = prop("B", 2, [[1, 2, ["b2"]]], { parentId: "P", depth: 1 });
    const childPins = pinSources(setOf([prop("P", 1, []), child]), {}, ["B"]);
    expect(sourceUpdates(setOf([prop("P", 1, [], { state: "withdrawn" }), child]), childPins, RANGES)[0]!.state).toBe("withdrawn");
    expect(sourceUpdates(setOf([]), pins, RANGES)[0]!.state).toBe("withdrawn");
  });
});

describe("accepting a revision", () => {
  const pins = pinSources(setOf([B2]), {}, ["B"]);
  const r3 = setOf([prop("B", 3, [[1, 2, ["b3"]]])]);
  const r4 = setOf([prop("B", 4, [[1, 2, ["b4"]]])]);
  it("takes exactly the revision that was reviewed and advances only that source", () => {
    const two = pinSources(setOf([B2, prop("E", 1, [[2, 3, ["e"]]])]), {}, ["B", "E"]);
    const live = setOf([prop("B", 3, [[1, 2, ["b3"]]]), prop("E", 2, [[2, 3, ["e2"]]])]);
    const got = acceptSource(live, two, "B", inputsKey(live.proposals[0]!));
    expect(got.accepted).toBe(true);
    expect([got.pins["B"]!.revision, got.pins["E"]!.revision]).toEqual([3, 1]);
  });
  it("refuses when a newer revision arrived after the one reviewed", () => {
    const reviewed = inputsKey(r3.proposals[0]!);
    const got = acceptSource(r4, pins, "B", reviewed);
    expect(got.accepted).toBe(false);
    expect(got.pins).toBe(pins);
    expect(acceptSource(r4, pins, "B", inputsKey(r4.proposals[0]!)).pins["B"]!.revision).toBe(4);
    // Competing versions related between the review and the acceptance leave what was reviewed as it was.
    const related = setOf([{ ...r3.proposals[0]!, revision: 4, wordingFrom: 3 }]);
    expect(acceptSource(related, pins, "B", reviewed).accepted).toBe(true);
  });
  it("cannot accept a source that is gone or withdrawn", () => {
    expect(acceptSource(setOf([]), pins, "B", "x").accepted).toBe(false);
    const w = setOf([{ ...prop("B", 3, [[1, 2, ["b3"]]]), state: "withdrawn" } as SnapProposal]);
    expect(acceptSource(w, pins, "B", inputsKey(w.proposals[0]!)).accepted).toBe(false);
  });
});

describe("keptPicks", () => {
  const defs = { X: { label: "Days", candidates: ["30", "45"] }, Y: { label: "Method", candidates: ["mail"] } };
  it("keeps a pick the accepted revision still offers and drops one it no longer offers", () => {
    expect(keptPicks({ X: "45", Y: "email" }, defs)).toEqual({ X: "45" });
  });
  it("drops a pick for a blank the revision removed, including names that only exist on Object.prototype", () => {
    expect(keptPicks({ Z: "30", constructor: "30", toString: "x" }, defs)).toEqual({});
  });
  it("keeps nothing when there was nothing picked", () => {
    expect(keptPicks({}, defs)).toEqual({});
  });
});

describe("wordingOver", () => {
  it("reads a proposal's own wording over a passage of the adopted text", () => {
    const base = ["a", "b", "c", "d"];
    expect(
      wordingOver(
        base,
        [
          [1, 2, ["B."]],
          [3, 4, ["D."]],
        ],
        [1, 3],
      ),
    ).toBe("B. c");
    expect(wordingOver(base, [[1, 3, []]], [0, 4])).toBe("a d");
  });
});
