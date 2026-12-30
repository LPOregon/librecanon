import { describe, expect, it } from "vitest";
import {
  otherSide,
  boundWording,
  countOf,
  droppedByReopening,
  guidanceOf,
  amendedWords,
  mannerText,
  placedInPackage,
  placementOf,
  printedDecisions,
  recordedBy,
  rollTally,
  stageOf,
  standingDecision,
  restated,
  restatedWords,
} from "./decision";
import type { Correction, PlacementEntry, SetSnapshot, SnapProposal, StatusEntry, Wording } from "./snapshot";

const statuses = [
  { id: "discussing", label: "Discussing", applies_to: ["proposal"] },
  { id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true, in_package: true },
  { id: "noted", label: "Noted", applies_to: ["proposal"], decided: true },
];
const set = (extra: Record<string, unknown> = {}): SetSnapshot =>
  ({
    id: "birthday-party",
    config: {
      v: 2,
      id: "birthday-party",
      name: "TBP",
      short: "birthday-party",
      cycle: "2027",
      statuses,
      template: [],
      documents: [],
      ...extra,
    },
    documents: [],
    proposals: [],
    editions: [],
  }) as unknown as SetSnapshot;
const entry = (over: Partial<StatusEntry> = {}): StatusEntry => ({ id: "1", status: "recommended", ...over });
const prop = (over: Partial<SnapProposal> = {}): SnapProposal =>
  ({ id: "A", status: "discussing", locked: false, statusHistory: [], ...over }) as unknown as SnapProposal;

describe("stageOf", () => {
  it("says a draft may still be revised", () => {
    expect(stageOf(set(), prop())).toMatchObject({ kind: "draft", text: "Open. Its author can still change it.", entry: null });
    // peg.md #F: a declared minority report is frozen, so the stage does not invite the author to revise it.
    expect(stageOf(set(), prop({ minorityReport: { for: "A", declaredAt: "2026-11-01", signers: [] } })).text).not.toContain(
      "can still change",
    );
  });
  it("says a locked proposal cannot be edited by its author", () => {
    expect(stageOf(set(), prop({ locked: true })).text).toBe(
      "Vote open: the author cannot edit it; the chair can record agreed wording, or a member can propose an amendment",
    );
  });
  it("names the decision and its tally", () => {
    const e = entry({ tally: { yes: 7, no: 2, abstain: 0 } });
    expect(stageOf(set(), prop({ status: "recommended", locked: true, statusHistory: [e] }))).toEqual({
      kind: "decided",
      text: "Recommended 7 yes, 2 no, 0 abstain",
      entry: e,
    });
  });
  it("names a decision with no count without breaking", () => {
    expect(stageOf(set(), prop({ status: "recommended", locked: true, statusHistory: [entry()] })).text).toBe("Recommended");
  });
});

describe("stageOf for a withdrawn or closed proposal", () => {
  it("says withdrawn, not that its author can still change it", () => {
    expect(stageOf(set(), prop({ state: "withdrawn" })).text).toBe("Withdrawn");
  });
  it("says closed with the cycle", () => {
    expect(stageOf(set(), prop({ state: "closed" })).text).toBe("Closed with the cycle");
    expect(stageOf(set(), prop({ state: "closed", folded: true, parentId: "5" })).text).toBe("Folded into #5");
  });
});

it("a decision that keeps a proposal out of the package says what became of its amendments, whatever the status's id", () => {
  const declined = { id: "declined", label: "Declined", applies_to: ["proposal" as const], decided: true };
  expect(amendedWords(declined)).toBe(", with its amendments");
  expect(mannerText(entry({ withoutObjection: true, asAmended: true }), declined)).toBe("without objection · with its amendments");
  expect(amendedWords({ ...declined, in_package: true })).toBe(" as amended");
  // An amendment's own "Adopted" is not a proposal left out of the report.
  expect(amendedWords({ ...declined, applies_to: ["amendment"], enables_fold: true })).toBe(" as amended");
});

describe("mannerText", () => {
  it("joins without objection and as amended", () => {
    expect(mannerText(entry({ withoutObjection: true, asAmended: true }))).toBe("without objection · as amended");
  });
  it("says a reported consensus in words, ahead of everything but as amended", () => {
    expect(mannerText(entry({ consensus: true }))).toBe("by consensus");
    expect(mannerText(entry({ consensus: true, asAmended: true }))).toBe("by consensus · as amended");
  });
  it("is the tally alone when nothing else is recorded", () => {
    expect(mannerText(entry({ tally: { yes: 7, no: 2, abstain: 0 } }))).toBe("7 yes, 2 no, 0 abstain");
  });
  it("is empty for no count", () => {
    expect(mannerText(entry())).toBe("");
  });
});

describe("standingDecision", () => {
  it("is the latest decided entry when the proposal stands decided", () => {
    const e = entry({ id: "1" });
    expect(standingDecision(set(), prop({ status: "recommended", locked: true, statusHistory: [e] }))).toBe(e);
  });
  it("is null once a later entry reconsiders it", () => {
    const history = [entry({ id: "1" }), { id: "2", status: "recommended", reconsiders: "1" } as StatusEntry];
    expect(standingDecision(set(), prop({ status: "discussing", locked: false, statusHistory: history }))).toBeNull();
  });
  it("is the later decision when a reconsidered one was decided again", () => {
    const later = entry({ id: "3" });
    const history = [entry({ id: "1" }), { id: "2", status: "recommended", reconsiders: "1" } as StatusEntry, later];
    expect(standingDecision(set(), prop({ status: "recommended", locked: true, statusHistory: history }))).toBe(later);
  });
  it("is null when every decided entry was reconsidered, even if the stored status is still decided", () => {
    const history = [entry({ id: "1" }), { id: "2", status: "recommended", reconsiders: "1" } as StatusEntry];
    expect(standingDecision(set(), prop({ status: "recommended", locked: true, statusHistory: history }))).toBeNull();
  });
  it("is null when the proposal is not decided", () => {
    expect(standingDecision(set(), prop({ locked: true }))).toBeNull();
  });
});

describe("rollTally", () => {
  it("counts yes, no and abstain, and not absent", () => {
    expect(
      rollTally([
        { member: "a", vote: "yes" },
        { member: "b", vote: "no" },
        { member: "c", vote: "absent" },
        { member: "d", vote: "yes" },
      ]),
    ).toEqual({ yes: 2, no: 1, abstain: 0 });
  });
  it("counts nothing when everyone is absent", () => {
    expect(rollTally([{ member: "a", vote: "absent" }])).toEqual({ yes: 0, no: 0, abstain: 0 });
  });
});

describe("guidanceOf", () => {
  it("shows the Robert's Rules default, labelled, for an unconfigured rule and a configured one whole", () => {
    const quorum = { label: "Majority of members", basis: "Bylaws Art. IV" };
    expect(guidanceOf(set({ committee_rules: { quorum } }))).toEqual([
      {
        title: "Committee recommendation",
        isDefault: true,
        rule: expect.objectContaining({ basis: "Robert's Rules default, if your bylaws adopt it" }),
      },
      { title: "Committee quorum", rule: quorum },
    ]);
  });
  it("is two Robert's Rules defaults, never the organization's, with no committee_rules", () => {
    expect(guidanceOf(set()).map((g) => g.rule?.basis)).toEqual([
      "Robert's Rules default, if your bylaws adopt it",
      "Robert's Rules default, if your bylaws adopt it",
    ]);
  });
});

describe("boundWording", () => {
  const withDocs = (baseTexts?: Record<string, string>): SetSnapshot =>
    ({ ...set(), documents: [{ id: "d", base: { sha: "now", text: "one\ntwo\n" } }], ...(baseTexts && { baseTexts }) }) as SetSnapshot;
  const wording = (edits: Wording["edits"], blanks: Wording["blanks"] = {}): Wording => ({
    boundRev: 1,
    baseShas: { d: "now" },
    blanks,
    edits,
  });
  const cur = prop({ edits: { d: [[1, 2, ["TWO"]]] }, blanks: { now: { label: "Current", candidates: ["x"] } } });

  it("says unrecorded when nothing was bound", () => {
    expect(boundWording(withDocs(), cur, {})).toEqual({ kind: "unrecorded" });
  });
  it("says unavailable for a binding with no wording or null edits", () => {
    expect(boundWording(withDocs(), cur, { boundRev: 1 })).toEqual({ kind: "unavailable" });
    expect(boundWording(withDocs(), cur, { boundRev: 1, wording: wording(null) })).toEqual({ kind: "unavailable" });
  });
  it('uses the current edits and the bound blanks for "current"', () => {
    const blanks = { b: { label: "Bound", candidates: ["y"] } };
    expect(boundWording(withDocs(), cur, { boundRev: 1, wording: wording("current", blanks) })).toEqual({
      kind: "shown",
      blanks,
      docs: [{ docId: "d", base: ["one", "two"], edits: [[1, 2, ["TWO"]]] }],
    });
  });
  it("reads a bound base from the current document or from baseTexts", () => {
    const edits = [[0, 1, ["ONE"]]] as Array<[number, number, string[]]>;
    expect(boundWording(withDocs(), cur, { boundRev: 1, wording: wording({ d: { baseSha: "now", edits } }) })).toMatchObject({
      docs: [{ base: ["one", "two"], edits }],
    });
    expect(
      boundWording(withDocs({ old: "a\nb\n" }), cur, { boundRev: 1, wording: wording({ d: { baseSha: "old", edits } }) }),
    ).toMatchObject({ docs: [{ base: ["a", "b"], edits }] });
  });
  it("is unavailable when the base is in neither place", () => {
    expect(boundWording(withDocs(), cur, { boundRev: 1, wording: wording({ d: { baseSha: "gone", edits: [[0, 1, []]] } }) })).toEqual({
      kind: "unavailable",
    });
  });
  it("still shows a document the set no longer has, from baseTexts, or says unavailable", () => {
    const edits = [[0, 1, ["X"]]] as Array<[number, number, string[]]>;
    const w = wording({ gone: { baseSha: "old", edits } });
    expect(boundWording(withDocs({ old: "a\nb\n" }), cur, { boundRev: 1, wording: w })).toMatchObject({
      kind: "shown",
      docs: [{ docId: "gone", base: ["a", "b"], edits }],
    });
    expect(boundWording(withDocs(), cur, { boundRev: 1, wording: w })).toEqual({ kind: "unavailable" });
  });
  it("leaves out a document whose bound edits are empty", () => {
    expect(boundWording(withDocs(), cur, { boundRev: 1, wording: wording({ d: { baseSha: "now", edits: [] } }) })).toMatchObject({
      kind: "shown",
      docs: [],
    });
  });
});

describe("corrected counts", () => {
  const fix = (id: string, yes: number): Correction => ({
    id,
    tally: { yes, no: 3, abstain: 1 },
    reason: "Miscopied",
    source: "Minutes",
    by: "Chair",
    date: "2026-11-14",
    recordedAt: "2026-11-15T00:00:00Z",
  });
  it("takes the latest of two corrections, and says the count was corrected", () => {
    const e = entry({ tally: { yes: 9, no: 2, abstain: 1 }, corrections: [fix("7", 7), fix("8", 8)] });
    expect(countOf(e)).toEqual({ tally: { yes: 8, no: 3, abstain: 1 }, corrected: true });
    expect(mannerText(e)).toBe("8 yes, 3 no, 1 abstain · count corrected");
  });
  it("keeps the recorded count when nothing was corrected", () => {
    expect(countOf(entry({ tally: { yes: 9, no: 2, abstain: 1 } }))).toEqual({ tally: { yes: 9, no: 2, abstain: 1 }, corrected: false });
    expect(mannerText(entry({ tally: { yes: 9, no: 2, abstain: 1 } }))).toBe("9 yes, 2 no, 1 abstain");
  });
});

describe("placementOf", () => {
  const vote = (id: string, placement: PlacementEntry["placement"], carried: boolean, decision = "1"): PlacementEntry => ({
    id,
    decision,
    question: "Q",
    placement,
    carried,
    boundRev: 1,
    by: "Chair",
  });
  const decided = (placementHistory: PlacementEntry[], statusHistory: StatusEntry[] = [entry()]) =>
    prop({ status: "recommended", locked: true, statusHistory, placementHistory });
  it("is the main report when no placement vote carried", () => {
    expect(placementOf(set(), decided([]))).toEqual({ placement: "primary", vote: null });
    expect(placementOf(set(), decided([vote("2", "cut", false)]))).toEqual({ placement: "primary", vote: null });
  });
  it("follows the last carried vote", () => {
    expect(placementOf(set(), decided([vote("2", "cut", true)]))?.placement).toBe("cut");
    const back = vote("3", "primary", true);
    expect(placementOf(set(), decided([vote("2", "reserve", true), back]))).toEqual({ placement: "primary", vote: back });
  });
  it("ignores a vote on a decision that was reconsidered", () => {
    const history = [entry(), entry({ id: "2", reconsiders: "1" }), entry({ id: "3" })];
    expect(placementOf(set(), decided([vote("4", "cut", true, "1")], history))).toEqual({ placement: "primary", vote: null });
  });
  it("is null for an amendment, an undecided item and a decision outside the package", () => {
    expect(placementOf(set(), prop({ parentId: "P", status: "recommended", locked: true, statusHistory: [entry()] }))).toBeNull();
    expect(placementOf(set(), prop())).toBeNull();
    expect(placementOf(set(), prop({ status: "noted", locked: true, statusHistory: [entry({ status: "noted" })] }))).toBeNull();
  });
  it("names the placement in the stage line", () => {
    expect(stageOf(set(), decided([vote("2", "reserve", true)])).text).toBe("Recommended · if time permits");
    expect(stageOf(set(), decided([vote("2", "cut", true)])).text).toBe("Recommended · removed from report");
  });
  it("takes an amendment out of the package with an ancestor that was cut", () => {
    const parent = { ...decided([vote("2", "cut", true)]), id: "P" } as SnapProposal;
    const child = prop({ id: "P.a1", parentId: "P", status: "recommended", locked: true, statusHistory: [entry()] });
    const s = { ...set(), proposals: [parent, child] } as SetSnapshot;
    expect(placedInPackage(s, parent)).toBe(false);
    expect(placedInPackage(s, child)).toBe(false);
  });
});

describe("droppedByReopening", () => {
  const vote = (placement: PlacementEntry["placement"], carried = true, decision = "1"): PlacementEntry => ({
    id: "9",
    decision,
    question: "Q",
    placement,
    carried,
    boundRev: 1,
    by: "Chair",
  });
  const rationale = (decision = "1") => ({
    id: "r",
    heading: "Why",
    text: "T",
    decision,
    revision: 1,
    acceptedBy: "Chair",
    acceptedAt: "2026-11-20",
  });
  const decided = (over: Partial<SnapProposal> = {}) => prop({ status: "recommended", locked: true, statusHistory: [entry()], ...over });

  it("is nothing for an undecided item, or a decision with nothing attached", () => {
    expect(droppedByReopening(set(), prop())).toEqual([]);
    expect(droppedByReopening(set(), decided())).toEqual([]);
  });
  it("names a report on the item's own decision as its own, not by a number", () => {
    const self = decided({ id: "A", state: "open", minorityReport: { for: "A", declaredAt: "", signers: [] } });
    expect(droppedByReopening({ ...set(), proposals: [self] } as SetSnapshot, self)).toEqual([
      "its minority report, which will answer a reopened decision",
    ]);
  });
  it("names a carried placement vote, accepted explanations and open minority reports on the standing decision", () => {
    const p = decided({ placementHistory: [vote("cut")], rationales: [rationale(), rationale()] });
    const s = {
      ...set(),
      proposals: [
        p,
        prop({ id: "B", state: "open", minorityReport: { for: "A", declaredAt: "x", signers: [] } }),
        prop({ id: "C", state: "withdrawn", minorityReport: { for: "A", declaredAt: "x", signers: [] } }),
      ],
    } as SetSnapshot;
    expect(droppedByReopening(s, p)).toEqual([
      "its placement vote (removed from the report)",
      "2 accepted report explanations",
      "the minority report #B, which will answer a reopened decision",
    ]);
  });
  it("ignores a vote that did not carry and anything attached to an earlier decision", () => {
    expect(
      droppedByReopening(
        set(),
        decided({ placementHistory: [vote("cut", false), vote("reserve", true, "0")], rationales: [rationale("0")] }),
      ),
    ).toEqual([]);
  });
});

describe("otherSide: a corrected count on the other side of the one that stands", () => {
  const t = (yes: number, no: number, abstain = 0) => ({ yes, no, abstain });
  it("is true when yes leads in one count and not the other", () => {
    expect(otherSide({ tally: t(2, 2, 1) }, t(3, 2, 1))).toBe(true);
    expect(otherSide({ tally: t(5, 2) }, t(2, 5))).toBe(true);
    expect(otherSide({ tally: t(3, 2) }, t(2, 2))).toBe(true); // a tie is not a lead
    expect(otherSide({ tally: t(5, 2) }, t(6, 1))).toBe(false);
    expect(otherSide({ tally: t(2, 5) }, t(2, 2))).toBe(false);
  });
  it("compares with the latest correction, and with a roll recorded without a tally", () => {
    const corrections = [{ tally: t(2, 5) }] as Correction[];
    expect(otherSide({ tally: t(5, 2), corrections }, t(6, 1))).toBe(true);
    const roll = [{ vote: "yes" }, { vote: "no" }, { vote: "no" }] as NonNullable<StatusEntry["roll"]>;
    expect(otherSide({ roll }, t(2, 1))).toBe(true);
    expect(otherSide({ roll }, t(1, 2))).toBe(false);
  });
  it("is false with no count to compare", () => expect(otherSide({}, t(1, 0))).toBe(false));
});

describe("restated: the decided wording, since placed on a newer text (SPEC §5)", () => {
  const p = prop({ revision: 3, wordingRevision: 1, restatedAt: "2026-12-01T00:00:00Z" });
  it("holds for a decision on this wording, once or twice restated", () => {
    expect(restated({ ...p, revision: 2 }, { boundRev: 1 })).toBe(true);
    expect(restated(p, { boundRev: 1 })).toBe(true);
    expect(restatedWords(1)).toBe("Decided on revision 1; restated on the adopted text since.");
  });
  it("does not hold when the wording changed since, nothing was restated since, or it is behind again", () => {
    expect(restated({ ...p, wordingRevision: 2 }, { boundRev: 1 })).toBe(false);
    expect(restated(p, { boundRev: 3 })).toBe(false);
    expect(restated(p, {})).toBe(false);
    expect(restated(prop({ revision: 3, wordingRevision: 1 }), { boundRev: 1 })).toBe(false);
    expect(restated({ ...p, behind: { onto: "adopted", result: "rebased" } }, { boundRev: 1 })).toBe(false);
  });
});

describe("printedDecisions", () => {
  const vote = (id: string, over: Partial<StatusEntry> = {}) =>
    entry({ id, date: "2026-12-30", tally: { yes: 8, no: 0, abstain: 0 }, ...over });
  const reopen = (id: string, of: string) => entry({ id, status: "discussing", reconsiders: of, date: "2026-12-30" });
  const ids = (history: StatusEntry[], standing?: string) => printedDecisions(history, standing).map((e) => e.id);

  it("prints a decision recorded again with the same result, count and date once, as the one that stands", () => {
    expect(ids([vote("1"), reopen("2", "1"), vote("3", { note: "Refitted." })], "3")).toEqual(["3"]);
    expect(ids([vote("1"), reopen("2", "1"), vote("3"), reopen("4", "3"), vote("5")], "5")).toEqual(["5"]);
  });
  it("keeps both when anything a reader would count differs", () => {
    for (const other of [
      { tally: { yes: 7, no: 1, abstain: 0 } },
      { date: "2026-12-18" },
      { status: "noted" },
      { asAmended: true },
      { tally: undefined, withoutObjection: true },
    ] as Partial<StatusEntry>[])
      expect(ids([vote("1", other), reopen("2", "1"), vote("3")], "3")).toEqual(["1", "2", "3"]);
  });
  it("compares the count that stands, so a corrected first count can match", () => {
    const corrections = [{ tally: { yes: 8, no: 0, abstain: 0 } } as Correction];
    expect(ids([vote("1", { tally: { yes: 0, no: 8, abstain: 0 }, corrections }), reopen("2", "1"), vote("3")], "3")).toEqual(["3"]);
  });
  it("stops at a decision in between, and leaves a history with no standing decision alone", () => {
    expect(ids([vote("1"), reopen("2", "1"), vote("3", { status: "noted" }), reopen("4", "3"), vote("5")], "5")).toHaveLength(5);
    expect(ids([vote("1"), reopen("2", "1")])).toEqual(["1", "2"]);
  });
});

it("names a recorder as one, and says nothing where names are hidden", () => {
  expect(recordedBy("Dev Anand")).toBe("recorded by Dev Anand");
  expect(recordedBy(undefined)).toBeUndefined();
  expect(recordedBy("Committee member")).toBeUndefined();
});
