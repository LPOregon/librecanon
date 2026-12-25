import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { splitlines, type Edit } from "../merge/merge";
import { paragraphAt } from "../outline";
import type { SetSnapshot, Snapshot, SnapProposal, StateEvent } from "../snapshot";
import {
  changeTitle,
  competing,
  drawnProposals,
  isOwn,
  missingReason,
  openCounts,
  reasonHeading,
  reasonInto,
  typeOn,
  versionsText,
  type Typist,
} from "./inline";

const fixture = (JSON.parse(readFileSync(new URL("../../public/data/snapshot.json", import.meta.url), "utf-8")) as Snapshot).sets.find(
  (s) => s.id === "birthday-party",
)!;
const DOC = "bylaws";
const base = splitlines(fixture.documents.find((d) => d.id === DOC)!.base.text);

const get = (set: SetSnapshot, id: string): SnapProposal => set.proposals.find((p) => p.id === id)!;
/** A copy of the fixture with one proposal patched. */
const patched = (id: string, patch: Partial<SnapProposal>): SetSnapshot => {
  const set = structuredClone(fixture);
  Object.assign(get(set, id), patch);
  return set;
};
const sides = (...ids: string[]): Array<[string, Edit[]]> => ids.map((id) => [id, get(fixture, id).edits[DOC]!]);
const rewrite = (line: number, ...swaps: Array<[string, string]>): Edit[] => [
  [line, line + 1, [swaps.reduce((l, [from, to]) => l.replace(from, to), base[line]!)]],
];
const heldOverEvent = { event: "held-over", to: "2027-03-01" } as StateEvent;

describe("drawnProposals", () => {
  const ids = (set: SetSnapshot) => drawnProposals(set, DOC).map((p) => p.id);
  it("is every open proposal", () => {
    expect(ids(fixture)).toEqual(fixture.proposals.map((p) => p.id));
    expect(drawnProposals(fixture, "no-such-document")).toEqual([]);
  });
  it("keeps a recommended one and drops the withdrawn, the amendment and the decided against", () => {
    expect(ids(patched("1", { locked: true, status: "recommended" }))).toContain("1");
    expect(ids(patched("1", { locked: true, status: "not-recommended" }))).not.toContain("1");
    expect(ids(patched("1", { state: "withdrawn" }))).not.toContain("1");
    expect(ids(patched("1", { parentId: "2" }))).not.toContain("1");
  });
});

describe("openCounts", () => {
  it("counts an article's open proposals, not the held over or the decided", () => {
    expect(openCounts(fixture, DOC).get(242)).toBe(8);
    expect(openCounts(patched("6", { stateHistory: [heldOverEvent] }), DOC).get(242)).toBe(7);
    expect(openCounts(patched("6", { locked: true, status: "recommended" }), DOC).get(242)).toBe(7);
  });
});

describe("competing and versionsText", () => {
  it("names the proposals that cannot pass with my change", () => {
    const all = fixture.proposals.map((p): [string, Edit[]] => [p.id, p.edits[DOC] ?? []]);
    expect(competing(base, rewrite(247, ["thirty", "twenty"]), all)).toEqual(["4.2", "4.3"]);
    expect(competing(base, rewrite(246, ["may attend", "shall attend"]), all)).toEqual([]);
  });
  it("says which versions compete and which can pass beside them", () => {
    expect(versionsText(base, sides("4.2", "4.3", "4.4"))).toEqual([
      "#4.2 and #4.3 compete: the committee can pass only one of them.",
      "#4.4 changes other words and can pass with either.",
    ]);
    expect(versionsText(base, sides("5", "5-alt"))).toEqual(["#5 and #5-alt compete: the committee can pass only one of them."]);
  });
  it("says they cannot all pass when only some pairs collide", () => {
    expect(
      versionsText(base, [
        ["a", rewrite(247, ["thirty", "forty"])],
        ["b", rewrite(247, ["thirty", "sixty"], ["mail", "email"])],
        ["c", rewrite(247, ["mail", "post"])],
      ]),
    ).toEqual(["#a, #b and #c change some of the same words: they cannot all pass."]);
  });
});

describe("changeTitle", () => {
  const title = (line: number, from: string, to: string) => changeTitle(fixture, DOC, line, base[line]!, base[line]!.replace(from, to));
  it("cites the place and quotes the first change with the words after it", () => {
    expect(title(165, "above one", "above two")).toBe("Article VIII, Sec. 2. Debt: “one thousand dollars” to “two thousand dollars”");
    expect(title(246, "may", "shall")).toMatch(/^Article XI: “may attend and” to “shall attend and”/);
  });
  it("reads an addition and a removal, without borrowed words or end punctuation", () => {
    expect(title(246, "may not vote", "may not ever vote")).toBe("Article XI: add “ever”");
    expect(title(246, " and observe", "")).toBe("Article XI: strike “and observe”");
    expect(title(246, "vote.", "speak.")).toBe("Article XI: “vote” to “speak”");
  });
  it("cuts a long side, counts further changes and stays within 120 characters", () => {
    expect(title(246, "may not vote", "are welcome to watch from the gallery")).toContain("“are welcome to watch from…”");
    expect(changeTitle(fixture, DOC, 246, "a b c d e f g", "x b c d e f y")).toBe("Article XI: “a b c” to “x b c” and 1 more");
    expect(title(246, "may not vote", `${"x".repeat(200)}`)).toHaveLength(120);
  });
});

describe("the reason", () => {
  it("goes under the required heading, only when that is empty", () => {
    expect(reasonHeading(fixture)).toBe("Justification");
    expect(reasonInto(fixture, [], " Fixes a typo. ")).toEqual([{ heading: "Justification", text: "Fixes a typo." }]);
    expect(reasonInto(fixture, [{ heading: "Justification", text: "" }], "Why")).toEqual([{ heading: "Justification", text: "Why" }]);
    const written = [{ heading: "Justification", text: "Already." }];
    expect(reasonInto(fixture, written, "Why")).toBe(written);
    expect(reasonInto(fixture, [], "  ")).toEqual([]);
  });
  it("is missing from a proposal, never from an amendment", () => {
    const p = get(fixture, "1");
    expect(missingReason(fixture, p)).toBe(false);
    expect(missingReason(fixture, { ...p, body: [] })).toBe(true);
    expect(missingReason(fixture, { ...p, body: [], parentId: "2" })).toBe(false);
  });
});

describe("typeOn", () => {
  const author: Typist = { name: "Wren Ashby", mayPropose: true, chair: false, redacted: false };
  const chair: Typist = { name: "Someone Else", mayPropose: true, chair: true, redacted: false };
  const both: Typist = { ...author, chair: true };
  const neither: Typist = { ...chair, chair: false };
  const range = paragraphAt(base, 245)!;
  const on = (who: Typist, patch: Partial<SnapProposal> = {}, id = "4.0", at = range) => {
    const set = patched(id, patch);
    return typeOn(set, get(set, id), DOC, at, who);
  };

  it("lets the author save, the chair record, and both do both", () => {
    expect(on(author)).toEqual({ save: true, agree: false, inPlace: true });
    expect(on(chair)).toEqual({ save: false, agree: true, inPlace: true });
    expect(on(both)).toEqual({ save: true, agree: true, inPlace: true });
    expect(on(neither)).toBeNull();
  });
  it("follows the lock, the decision and the state", () => {
    expect(on(author, { locked: true })).toBeNull();
    expect(on(both, { locked: true })).toEqual({ save: false, agree: true, inPlace: true });
    expect(on(both, { locked: true, status: "recommended" })).toBeNull();
    expect(on(both, { state: "withdrawn" })).toBeNull();
    expect(on(both, { passedFirst: "2025" })).toBeNull();
    expect(on(both, { minorityReport: { for: "1", declaredAt: "2027-01-01", signers: [] } })).toBeNull();
  });
  it("sends blanks, new headings, amendments and conflicts to the editor", () => {
    expect(on(chair, {}, "4.1")).toEqual({ save: false, agree: true, inPlace: false });
    expect(on(chair, {}, "9", [156, 156])).toEqual({ save: false, agree: true, inPlace: false });
    expect(on(chair, { parentId: "1" })?.inPlace).toBe(false);
    expect(on(chair, { behind: { onto: "adopted", result: "conflict" } })?.inPlace).toBe(false);
  });
  it("knows nobody's own where names are hidden", () => {
    const hidden = { ...author, redacted: true };
    expect(isOwn(get(fixture, "4.0"), hidden)).toBe(false);
    expect(isOwn(get(fixture, "4.0"), { ...author, mayPropose: false })).toBe(false);
    expect(on(hidden)).toBeNull();
  });
});
