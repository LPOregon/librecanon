import { describe, expect, it } from "vitest";
import { ANONYMOUS } from "./redact";
import {
  answerable,
  declarable,
  declarablePick,
  declaredAgainst,
  isNoChange,
  minorityNext,
  minorityView,
  reportsAgainst,
  ruleFor,
  signerLine,
  waitingForSigners,
} from "./minority";
import type { SetSnapshot, Snapshot, SnapProposal, StatusEntry } from "./snapshot";

const statuses = [
  { id: "discussing", label: "Discussing", applies_to: ["proposal"] },
  { id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true },
];
const set = (proposals: SnapProposal[], extra: Record<string, unknown> = {}): SetSnapshot =>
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
    proposals,
    editions: [],
  }) as unknown as SetSnapshot;
const snap = (rule: Snapshot["minorityReport"] = { allowed: true, minSigners: 1 }): Snapshot =>
  ({ minorityReport: rule }) as unknown as Snapshot;
const prop = (id: string, number: number, over: Partial<SnapProposal> = {}): SnapProposal =>
  ({
    id,
    number,
    state: "open",
    status: "discussing",
    locked: false,
    depth: 0,
    statusHistory: [],
    alternatives: [],
    ...over,
  }) as unknown as SnapProposal;
const decided = (
  id: string,
  number: number,
  history: StatusEntry[] = [{ id: "1", status: "recommended" }],
  over: Partial<SnapProposal> = {},
) => prop(id, number, { status: "recommended", locked: true, statusHistory: history, ...over });
const report = (signers: Array<{ name: string; note?: string }>, extra: Partial<NonNullable<SnapProposal["minorityReport"]>> = {}) => ({
  for: "A",
  declaredAt: "2026-11-20T00:00:00Z",
  signers,
  ...extra,
});

describe("ruleFor", () => {
  it("takes the instance's rule when the set has none, with RONR as the basis by default", () => {
    expect(ruleFor(snap({ allowed: true, minSigners: 3 }), set([]))).toEqual({ allowed: true, minSigners: 3, basis: "RONR" });
  });
  it("lets the set override each field on its own", () => {
    expect(
      ruleFor(snap({ allowed: true, minSigners: 3, basis: "Bylaws Art. 9" }), set([], { minority_report: { allowed: false } })),
    ).toEqual({ allowed: false, minSigners: 3, basis: "Bylaws Art. 9" });
    expect(ruleFor(snap(), set([], { minority_report: { min_signers: 4, basis: "Rule 5" } }))).toEqual({
      allowed: true,
      minSigners: 4,
      basis: "Rule 5",
    });
  });
});

describe("minorityView", () => {
  const target = decided("A", 1, [
    {
      id: "1",
      status: "recommended",
      roll: [
        { member: "Yes Voter", vote: "yes" },
        { member: "No Voter", vote: "no" },
        { member: "Absent One", vote: "absent" },
        { member: "Abstainer", vote: "abstain" },
      ],
    },
  ]);

  it("is null on a proposal that is not a minority report", () => {
    expect(minorityView(snap(), set([target]), target)).toBeNull();
  });
  it("counts the signers still needed below, at and above the minimum", () => {
    const view = (n: number, min: number) => {
      const m = prop("M", 2, { minorityReport: report(Array.from({ length: n }, (_, i) => ({ name: `S${i}` }))) });
      return minorityView(snap({ allowed: true, minSigners: min }), set([target, m]), m)!.needs;
    };
    expect([view(1, 3), view(3, 3), view(4, 3)]).toEqual([2, 0, 0]);
  });
  it("names the target and passes the declarer and signers through", () => {
    const m = prop("M", 2, { minorityReport: report([{ name: "Dee", note: "Except 2" }], { declaredBy: "Dee" }) });
    expect(minorityView(snap(), set([target, m]), m)).toMatchObject({
      for: target,
      declaredBy: "Dee",
      signers: [{ name: "Dee", note: "Except 2" }],
      reconsidered: false,
    });
  });
  it("says reconsidered while no decision stands after a reconsideration, and not once the committee decides again", () => {
    const m = prop("M", 2, { minorityReport: report([{ name: "Dee" }]) });
    const decide = { id: "1", status: "recommended" };
    const reconsider = { id: "2", status: "discussing", reconsiders: "1" };
    const reopened = prop("A", 1, { status: "discussing", locked: true, statusHistory: [decide, reconsider] });
    expect(minorityView(snap(), set([reopened, m]), m)!.reconsidered).toBe(true);
    const again = decided("A", 1, [decide, reconsider, { id: "3", status: "recommended" }]);
    expect(minorityView(snap(), set([again, m]), m)!.reconsidered).toBe(false);
  });
  it("on the item's own decision, flags a signer recorded other than yes: yes is the vote that asks for it", () => {
    const own = { ...target, minorityReport: report(["Yes Voter", "No Voter"].map((name) => ({ name }))) };
    expect(minorityView(snap(), set([own]), own)!.flags).toEqual([{ name: "No Voter", vote: "no" }]);
  });
  it("flags a signer recorded yes, abstain or absent on the target's roll, never one recorded no (SPEC §5)", () => {
    const m = prop("M", 2, {
      minorityReport: report(["Yes Voter", "No Voter", "Absent One", "Abstainer", "Not On Roll"].map((name) => ({ name }))),
    });
    expect(minorityView(snap(), set([target, m]), m)!.flags).toEqual([
      { name: "Yes Voter", vote: "yes" },
      { name: "Absent One", vote: "absent" },
      { name: "Abstainer", vote: "abstain" },
    ]);
  });
  it("reads a corrected roll, not the one first copied", () => {
    const corrected = decided("A", 1, [
      {
        id: "1",
        status: "recommended",
        roll: [{ member: "Yes Voter", vote: "yes" }],
        corrections: [
          {
            id: "2",
            tally: { yes: 0, no: 1, abstain: 0 },
            roll: [{ member: "Yes Voter", vote: "no" }],
            reason: "Miscopied",
            source: "Minutes",
            by: "Chair",
            date: "2026-11-20",
            recordedAt: "2026-11-20T00:00:00Z",
          },
        ],
      },
    ]);
    const m = prop("M", 2, { minorityReport: report([{ name: "Yes Voter" }]) });
    expect(minorityView(snap(), set([corrected, m]), m)!.flags).toEqual([]);
  });
  it("flags no one when the roll is missing, as in a redacted snapshot", () => {
    const bare = decided("A", 1);
    const m = prop("M", 2, { minorityReport: report([{ name: "Committee member" }]) });
    expect(minorityView(snap(), set([bare, m]), m)!.flags).toEqual([]);
  });
});

describe("reportsAgainst and declarable", () => {
  const a = decided("A", 1);
  const m2 = prop("M2", 5, { minorityReport: report([]) });
  const m1 = prop("M1", 3, { minorityReport: report([]) });
  const amendment = decided("A.a1", 2, undefined, { parentId: "A", depth: 1 });
  const undecided = prop("U", 4);
  const gone = decided("W", 6, undefined, { state: "withdrawn" });
  const answering = decided("R", 7, undefined, { minorityReport: report([], { for: "W" }) });
  const all = set([a, amendment, m1, undecided, m2, gone, answering]);

  it("lists the minority reports that answer a proposal, by number", () => {
    expect(reportsAgainst(all, a).map((p) => p.id)).toEqual(["M1", "M2"]);
    expect(reportsAgainst(all, undecided)).toEqual([]);
  });
  it("offers open top-level proposals with a standing decision that are not themselves minority reports, its own included", () => {
    expect(declarable(all, undecided).map((p) => p.id)).toEqual(["A"]);
    expect(declarable(all, a).map((p) => p.id)).toEqual(["A"]);
  });
  it("offers a proposal its own decision only where that decision stands and did not recommend it", () => {
    const own = decided("A", 1);
    const packaged = [...statuses, { id: "packaged", label: "Packaged", applies_to: ["proposal"], decided: true, in_package: true }];
    const inPackage = decided("B", 2, undefined, { status: "packaged" });
    expect(declarable(set([inPackage], { statuses: packaged }), inPackage)).toEqual([]);
    expect(declarable(set([own, undecided]), own).map((p) => p.id)).toEqual(["A"]);
    expect(declarablePick(set([own]), own)).toBe("A");
    const rival = decided("B", 8, undefined, { alternatives: ["A"] });
    expect(declarablePick(set([own, rival]), own)).toBe("B");
  });
  it("drops a withdrawn report from what answers a proposal, but still counts it as declared", () => {
    const dropped = prop("D", 9, { state: "withdrawn", minorityReport: report([]) });
    expect(reportsAgainst(set([a, dropped]), a)).toEqual([]);
    expect(declaredAgainst(set([a, dropped]), a).map((p) => p.id)).toEqual(["D"]);
  });
  it("lists the open reports short of signers and says when each kind is printed", () => {
    const short = prop("S", 9, { minorityReport: report([{ name: "Ada" }]) });
    const all = set([a, short]);
    const two = snap({ allowed: true, minSigners: 2 });
    expect(waitingForSigners(two, all).map((w) => [w.p.id, w.needs])).toEqual([["S", 1]]);
    expect(waitingForSigners(snap(), all)).toEqual([]);
    expect(waitingForSigners(snap({ allowed: false, minSigners: 1, basis: "No" }), all)).toEqual([]);
    expect(minorityNext(all, short, minorityView(two, all, short)!)).toBe(
      "It needs 1 more signer before it can be printed as a minority report.",
    );
    expect(minorityNext(all, short, minorityView(snap(), all, short)!)).toContain("only if #A is among the recommended proposals");
  });
  it("never lists a proposal as a report against itself", () => {
    const self = decided("S", 1, undefined, { minorityReport: report([], { for: "S" }) });
    expect(reportsAgainst(set([self]), self)).toEqual([]);
  });
  it("picks a decision to start from only when one is the item's own rival, never an unrelated one", () => {
    const rival = decided("B", 8);
    const beside = prop("C", 9, { alternatives: ["B"] });
    expect(declarablePick(set([a, rival, beside]), beside)).toBe("B");
    expect(declarablePick(set([a, rival, undecided]), undecided)).toBe("");
  });
  it("counts an alternative declared on either side, and picks nothing between two rivals", () => {
    const own = prop("C", 9);
    const naming = decided("B", 8, undefined, { alternatives: ["C"] });
    expect(declarablePick(set([a, naming, own]), own)).toBe("B");
    const both = prop("C", 9, { alternatives: ["A"] });
    expect(declarablePick(set([a, naming, both]), both)).toBe("");
  });
});

it("prints a signer's reservation beside their name, and keeps the stand-in name on a redacted record", () => {
  expect(signerLine({ name: "Ada", note: "the last clause only" })).toBe("Ada · Reservation: the last clause only");
  expect(signerLine({ name: "Ada" })).toBe("Ada");
  expect(signerLine({ name: ANONYMOUS, note: "the last clause only" })).toBe("Committee member · Reservation: the last clause only");
  expect(signerLine({ name: ANONYMOUS })).toBe(ANONYMOUS);
});

describe("a report that asks for no change", () => {
  const report = (over: Partial<SnapProposal> = {}) =>
    prop("B", 2, { edits: {}, minorityReport: { for: "A", declaredAt: "2027-01-01T00:00:00Z", signers: [] }, ...over });

  it("is a declared one on another decision with no wording", () => {
    expect(isNoChange(report())).toBe(true);
    expect(isNoChange(report({ edits: { bylaws: [] } }))).toBe(true);
    expect(isNoChange(report({ edits: { bylaws: [[1, 2, ["x"]]] } }))).toBe(false);
    expect(isNoChange(report({ behind: { onto: "adopted", result: "conflict" } }))).toBe(false);
    expect(isNoChange(report({ minorityReport: { for: "B", declaredAt: "2027-01-01T00:00:00Z", signers: [] } }))).toBe(false);
    expect(isNoChange(prop("B", 2, { edits: {} }))).toBe(false);
  });

  it("may answer an open, decided, top-level proposal that is not a report itself", () => {
    const a = decided("A", 1);
    expect(answerable(set([a, prop("C", 3), report()])).map((p) => p.id)).toEqual(["A"]);
    expect(answerable(set([{ ...a, state: "closed" }]))).toEqual([]);
    expect(answerable(set([{ ...a, behind: { onto: "adopted", result: "empty" } }]))).toEqual([]);
    expect(answerable(set([{ ...a, parentId: "C" }]))).toEqual([]);
  });
});
