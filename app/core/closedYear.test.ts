import { describe, expect, it } from "vitest";
import {
  carriedOverWords,
  closedChip,
  closedHeading,
  closedRowWords,
  latestClose,
  MAX_NOTE,
  OUTCOME_NOTES,
  outcomeLine,
  outcomeTarget,
  yearClosedLine,
} from "./closedYear";
import { MAX_NOTE as longest, OUTCOME_NOTES as offered } from "./newTerm";
import { endedWords, takenNote } from "./proposalView";
import { ANONYMOUS } from "./redact";
import type { SetSnapshot, SnapProposal, StateEvent } from "./snapshot";

let n = 0;
const closed = (note?: string, over: Record<string, unknown> = {}): SnapProposal => {
  n++;
  return {
    id: `P${n}`,
    number: n,
    cycle: "2027",
    state: "closed",
    status: "review",
    locked: false,
    statusHistory: [],
    considerationHistory: [],
    stateHistory: [{ id: String(100 + n), event: "cycle-closed", by: "Marta Reyes", date: "2027-12-31", ...(note && { note }) }],
    edits: {},
    comments: [],
    ...over,
  } as unknown as SnapProposal;
};
const recommended = { status: "rec", locked: true, statusHistory: [{ id: "5", status: "rec", tally: { yes: 8, no: 0, abstain: 0 } }] };
const setOf = (...proposals: SnapProposal[]) =>
  ({
    config: {
      cycle: "2028",
      statuses: [
        { id: "review", label: "Under review", applies_to: ["proposal"] },
        { id: "rec", label: "Recommended", decided: true, in_package: true, applies_to: ["proposal"] },
      ],
      documents: [],
    },
    documents: [],
    proposals,
  }) as unknown as SetSnapshot;
const outcome = (p: SnapProposal, id: string, note: string, by = "Marta Reyes"): SnapProposal => ({
  ...p,
  stateHistory: [...p.stateHistory, { id, event: "outcome", by, date: "2028-01-03", note, closes: p.stateHistory[0]!.id }],
});

it("offers the notes the close form offers, at its length", () => expect([OUTCOME_NOTES, MAX_NOTE]).toEqual([offered, longest]));

describe("a closed year", () => {
  const next = { ...closed(), number: 90, id: "Z", cycle: "2028", state: "open", stateHistory: [] } as unknown as SnapProposal;
  const parent = closed("Adopted as recommended", { id: "W" });
  const set = setOf(
    parent,
    closed("Adopted as recommended."),
    closed("Adopted with changes: eighteen dollars"),
    closed("Failed"),
    closed("Failed to reach a quorum"),
    closed("Carried forward as #90"),
    closed("Not reached; carried forward as #90"),
    closed(),
    outcome(closed(), "300", "Failed"),
    // Not counted: folded, taken into its parent, or a report printed with the report.
    closed(undefined, { folded: true, parentId: "W" }),
    closed(takenNote("W"), { parentId: "W" }),
    closed(undefined, { minorityReport: { for: "W", signers: [] } }),
    next,
  );
  it("counts its outcomes in words, the latest where one was recorded since", () => {
    expect(closedHeading(set, "2027")).toBe(
      "2027, closed · 2 adopted as recommended · 1 adopted with changes · 2 failed · 2 carried over · 1 other · 1 with no outcome recorded",
    );
    expect(yearClosedLine(set, "2027")).toBe("The 2027 cycle closed: 3 adopted, 2 failed, 2 carried over.");
    expect(yearClosedLine(setOf(closed()), "2027")).toBe("The 2027 cycle closed.");
  });
  it("is known by the last event of its close", () => {
    expect(latestClose(setOf(next))).toBeUndefined();
    const other = closed("Failed", { cycle: "2026", stateHistory: [{ id: "7", event: "cycle-closed", by: "x", date: "2099-01-01" }] });
    expect(latestClose(setOf(parent, other))).toEqual({ cycle: "2027", event: Number(parent.stateHistory[0]!.id) });
  });
  it("counts one the meeting decided and the committee brought back as what the meeting did", () => {
    const back = setOf(closed("Failed; carried forward as #90"), closed("Not reached; carried forward as #90"), next);
    expect(closedHeading(back, "2027")).toBe("2027, closed · 1 failed · 1 carried over");
    expect(yearClosedLine(back, "2027")).toBe("The 2027 cycle closed: 1 failed, 1 carried over.");
    expect(closedChip(back, back.proposals[0]!)?.chip).toBe("Failed");
    expect(closedChip(back, back.proposals[1]!)?.chip).toBe("Carried over");
  });
  it("says of a minority report that it has no outcome of its own, not that one is missing", () => {
    const report = set.proposals.find((p) => p.minorityReport)!;
    expect(endedWords(set, report)).toBe("Closed with the 2027 cycle: a minority report, with no outcome of its own.");
    expect(endedWords(set, set.proposals[7]!)).toContain("No outcome was recorded at the close.");
  });
  it("says on each row how it ended", () => {
    const rows = set.proposals.filter((p) => !p.folded).map((p) => closedRowWords(set, p));
    expect(rows.slice(1, 4)).toEqual([
      "closed with the cycle: Adopted as recommended",
      "closed with the cycle. Adopted with changes: eighteen dollars",
      "closed with the cycle: Failed",
    ]);
    expect(rows.slice(5)).toEqual([
      "closed with the cycle", // what it went on as is a link
      "closed with the cycle: Not reached",
      "closed with the cycle: no outcome recorded",
      "closed with the cycle: Failed",
      "closed with the cycle: its wording was taken into #W",
      "closed with the cycle: a minority report, with no outcome of its own",
      "",
    ]);
    expect(carriedOverWords(parent)).toBe("Carried over from 2027");
  });
});

it("shows a closed proposal's outcome as its chip and the committee's decision as a line; no chip where nothing was decided or noted", () => {
  const chip = (p: SnapProposal) => closedChip(setOf(p), p);
  const decision = "Committee: Recommended · 8 yes, 0 no, 0 abstain";
  expect(chip(closed("Failed", recommended))).toEqual({ chip: "Failed", decision });
  expect(chip(closed("Adopted with changes: eighteen", recommended))).toEqual({ chip: "Adopted with changes", decision });
  expect(chip(closed(undefined, recommended))).toEqual({ chip: "No outcome recorded", decision });
  expect(chip(closed("Referred to the board"))).toEqual({ chip: "Referred to the board", decision: null });
  expect(chip(closed("Referred to the board, which will report in the spring"))!.chip).toBe("Outcome noted");
  expect(chip(closed())).toEqual({ chip: null, decision: null });
  expect(chip(closed(undefined, { ...recommended, folded: true, parentId: "W" }))).toEqual({ chip: "Folded into #W", decision });
  expect(chip(closed(takenNote("W"), { parentId: "W" }))).toEqual({ chip: "In #W", decision: null });
  expect(chip(closed(undefined, { state: "open" }))).toBeNull();
});

it("sends an outcome against the latest one, or the close, and tells what stood before it", () => {
  const bare = closed();
  const first = outcome(bare, "301", "Failed");
  const second = outcome(first, "302", "Adopted as recommended");
  const target = (p: SnapProposal) => outcomeTarget(setOf(p), p);
  expect(target(bare)).toEqual({ event: Number(bare.stateHistory[0]!.id), label: "Add outcome" });
  expect(target(second)).toEqual({ event: 302, label: "Correct outcome" });
  expect(target(closed(undefined, { folded: true }))).toBeNull();
  const line = (p: SnapProposal) => outcomeLine(p, p.stateHistory.at(-1)! as StateEvent);
  expect(line(first)).toBe("Outcome recorded by Marta Reyes, 3 Jan 2028: was no outcome recorded.");
  expect(line(second)).toBe("Outcome corrected by Marta Reyes, 3 Jan 2028: was “Failed”.");
  expect(line(outcome(closed("Carried forward as #90"), "303", "Failed", ANONYMOUS))).toBe(
    "Outcome recorded, 3 Jan 2028: was no outcome recorded.",
  );
});
