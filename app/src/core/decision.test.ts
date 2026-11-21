import { describe, expect, it } from "vitest";
import { guidanceOf, mannerText, rollTally, stageOf, standingDecision } from "./decision";
import type { SetSnapshot, SnapProposal, StatusEntry } from "./snapshot";

const statuses = [
  { id: "discussing", label: "Discussing", applies_to: ["proposal"] },
  { id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true },
];
const set = (extra: Record<string, unknown> = {}): SetSnapshot =>
  ({ id: "lpo", config: { v: 2, id: "lpo", name: "LPO", short: "lpo", cycle: "2027", statuses, template: [], documents: [], ...extra }, documents: [], proposals: [], editions: [] }) as unknown as SetSnapshot;
const entry = (over: Partial<StatusEntry> = {}): StatusEntry => ({ id: "1", status: "recommended", ...over });
const prop = (over: Partial<SnapProposal> = {}): SnapProposal => ({ id: "A", status: "discussing", locked: false, statusHistory: [], ...over }) as unknown as SnapProposal;

describe("stageOf", () => {
  it("says a draft may still be revised", () => {
    expect(stageOf(set(), prop())).toMatchObject({ kind: "draft", text: "Draft: the author may still revise", entry: null });
  });
  it("says a locked proposal's wording is frozen", () => {
    expect(stageOf(set(), prop({ locked: true })).text).toBe("Under consideration: the wording is frozen; propose an amendment to change it");
  });
  it("names the decision and its tally", () => {
    const e = entry({ tally: { yes: 7, no: 2, abstain: 0 } });
    expect(stageOf(set(), prop({ status: "recommended", locked: true, statusHistory: [e] }))).toEqual({ kind: "decided", text: "Recommended 7–2–0", entry: e });
  });
  it("names a decision with no count without breaking", () => {
    expect(stageOf(set(), prop({ status: "recommended", locked: true, statusHistory: [entry()] })).text).toBe("Recommended");
  });
});

describe("stageOf for a withdrawn or closed proposal", () => {
  it("says withdrawn, not that the author may still revise", () => {
    expect(stageOf(set(), prop({ state: "withdrawn" })).text).toBe("Withdrawn");
  });
  it("says closed with the cycle", () => {
    expect(stageOf(set(), prop({ state: "closed" })).text).toBe("Closed with the cycle");
  });
});

describe("mannerText", () => {
  it("joins without objection and as amended", () => {
    expect(mannerText(entry({ withoutObjection: true, asAmended: true }))).toBe("without objection · as amended");
  });
  it("is the tally alone when nothing else is recorded", () => {
    expect(mannerText(entry({ tally: { yes: 7, no: 2, abstain: 0 } }))).toBe("7–2–0");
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
    expect(rollTally([{ member: "a", vote: "yes" }, { member: "b", vote: "no" }, { member: "c", vote: "absent" }, { member: "d", vote: "yes" }])).toEqual({ yes: 2, no: 1, abstain: 0 });
  });
  it("is 0–0–0 when everyone is absent", () => {
    expect(rollTally([{ member: "a", vote: "absent" }])).toEqual({ yes: 0, no: 0, abstain: 0 });
  });
});

describe("guidanceOf", () => {
  it("shows an unconfigured rule as null and a configured one whole", () => {
    const quorum = { label: "Majority of members", basis: "Bylaws Art. IV" };
    expect(guidanceOf(set({ committee_rules: { quorum } }))).toEqual([
      { title: "Committee recommendation", rule: null },
      { title: "Committee quorum", rule: quorum },
    ]);
  });
  it("is two unconfigured entries with no committee_rules", () => {
    expect(guidanceOf(set()).map((g) => g.rule)).toEqual([null, null]);
  });
});
