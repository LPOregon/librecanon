import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { closeNote, closeRows, handoverMarkdown, originText, ratifyStatuses } from "./newTerm";
import type { PlacementEntry, SetSnapshot, SnapProposal, Snapshot } from "./snapshot";

const lpNational = (): SetSnapshot =>
  (JSON.parse(readFileSync(fileURLToPath(new URL("../../public/data/snapshot.json", import.meta.url)), "utf-8")) as Snapshot).sets.find((s) => s.id === "lp-national")!;

const decided = (p: SnapProposal, status: string, extra: Partial<SnapProposal> = {}): SnapProposal =>
  ({ ...p, status, locked: true, statusHistory: [{ id: `d${p.number}`, status, tally: { yes: 7, no: 2, abstain: 0 }, date: "2026-05-01" }], ...extra }) as SnapProposal;
const cutVote = (decision: string): PlacementEntry => ({ id: "v1", decision, question: "Remove it from the report?", placement: "cut", carried: true, boundRev: 1, by: "Chair", note: "Out of scope for this convention", withoutObjection: true });

function fixture() {
  const s = lpNational();
  const [a, b, c, d, e] = s.proposals;
  const proposals = [
    decided(a!, "keep"),
    decided(b!, "keep", { placementHistory: [cutVote(`d${b!.number}`)] }),
    { ...c!, status: "hold" },
    { ...d!, status: "hold", behind: { onto: "adopted", result: "empty" } },
    { ...e!, title: "Fix *bold* [link](x) <b>", parentId: a!.id, status: "pending" },
    { ...s.proposals[5]!, state: "closed" },
  ] as SnapProposal[];
  return { set: { ...s, proposals } as SetSnapshot, a: a!, b: b!, c: c!, d: d!, e: e! };
}

describe("closeRows", () => {
  it("groups each open proposal by where it stands and suggests carry or close", () => {
    const { set, a, b, c, d, e } = fixture();
    const rows = closeRows(set);
    // Top-level ones by number, then amendments; the closed one is left out.
    expect(rows.map((r) => r.number)).toEqual([a.number, b.number, c.number, d.number, e.number]);
    const by = new Map(rows.map((r) => [r.number, r]));
    expect(by.get(a.number)).toMatchObject({ group: "recommended", suggested: { kind: "close" } });
    expect(by.get(b.number)).toMatchObject({ group: "cut", reason: "Out of scope for this convention", suggested: { kind: "close" } });
    expect(by.get(c.number)).toMatchObject({ group: "held", suggested: { kind: "carry" } });
    expect(by.get(d.number)).toMatchObject({ group: "held", behind: "empty", suggested: { kind: "close" } });
    expect(by.get(e.number)).toMatchObject({ group: "amendment", suggested: { kind: "close" } });
  });

  it("never suggests carrying an amendment, even under a carry-forward status", () => {
    const { set, a, e } = fixture();
    const held = { ...set, proposals: set.proposals.map((p) => (p.number === e.number ? { ...p, parentId: a.id, status: "hold" } : p)) } as SetSnapshot;
    expect(closeRows(held).find((r) => r.number === e.number)?.suggested).toEqual({ kind: "close" });
  });

  it("uses the cut vote's question when it has no note", () => {
    const { set, b } = fixture();
    const vote = { ...cutVote(`d${b.number}`), note: undefined };
    const s = { ...set, proposals: set.proposals.map((p) => (p.number === b.number ? { ...p, placementHistory: [vote] } : p)) } as SetSnapshot;
    expect(closeRows(s).find((r) => r.number === b.number)?.reason).toBe("Remove it from the report?");
  });
});

describe("origin and notes", () => {
  it("names the old number, id, cycle, report number, first passage and outcome", () => {
    expect(originText({ number: 12, id: "C", cycle: "2027", reportNumber: "3" }, "2027", "Not reached")).toBe("Carried forward from #12 (C), 2027, report 3, passed-first 2027: Not reached");
    expect(originText({ number: 4, id: "B", cycle: "2024-26" }, undefined)).toBe("Carried forward from #4 (B), 2024-26");
  });
  it("records what a carried proposal became on the old one's close", () => {
    expect(closeNote("", 31)).toBe("Carried forward as #31");
    expect(closeNote("Not reached", 31)).toBe("Not reached; carried forward as #31");
    expect(closeNote("Failed")).toBe("Failed");
    expect(closeNote("")).toBeNull();
  });
  it("offers only decided package statuses for proposals as the ratify status", () => {
    expect(ratifyStatuses(lpNational()).map((s) => s.id)).toEqual(["keep"]);
  });
});

describe("handoverMarkdown", () => {
  it("lists every group under its heading with the standing decision, reason and outcome, and escapes titles", () => {
    const { set, a, c, e } = fixture();
    const rows = closeRows(set);
    const outcomes = new Map([
      [a.number, { outcome: { kind: "close" as const }, note: "Not reached" }],
      [c.number, { outcome: { kind: "carry" as const }, note: "" }],
    ]);
    const md = handoverMarkdown(set, rows, outcomes, [{ from: c.number, number: 99, id: "Q" }]);
    for (const h of ["## Recommended", "## Removed from the report", "## Held or undecided", "## Amendments", "## Carried forward as"]) expect(md).toContain(h);
    expect(md).not.toContain("## If time permits");
    expect(md).toContain(`#${a.number} (${a.id})`);
    expect(md).toContain("Keep · 7–2–0 · 2026-05-01 — Outcome: Not reached");
    expect(md).toContain("Reason: Out of scope for this convention");
    expect(md).toContain(`#${c.number} (${c.id}) → #99 (Q)`);
    expect(md).toContain("Fix \\*bold\\* \\[link\\](x) \\<b\\>");
  });
});
