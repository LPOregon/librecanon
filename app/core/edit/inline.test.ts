import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { splitlines, type Edit } from "../merge/merge";
import { paragraphAt } from "../outline";
import type { SetSnapshot, Snapshot, SnapProposal, StateEvent } from "../snapshot";
import {
  changeTitle,
  competing,
  drawnProposals,
  notedProposals,
  isOwn,
  missingReason,
  openCounts,
  reasonHeading,
  reasonInto,
  suggestTo,
  typeOn,
  versionsText,
  type Standing,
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
const heldOverEvent = { event: "held-over", to: "2099-03-01" } as StateEvent;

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

describe("notedProposals", () => {
  const ids = (set: SetSnapshot) => notedProposals(set, DOC).map((p) => p.id);
  it("keeps the one decided against, which drawnProposals drops, and no withdrawn one or amendment", () => {
    expect(ids(patched("1", { locked: true, status: "not-recommended" }))).toContain("1");
    expect(ids(patched("1", { state: "withdrawn" }))).not.toContain("1");
    expect(ids(patched("1", { parentId: "2" }))).not.toContain("1");
    expect(notedProposals(fixture, "no-such-document")).toEqual([]);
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
    expect(changeTitle(fixture, DOC, 246, "is one-fourth of its members", "is one-half of its members")).toBe(
      "Article XI: “one-fourth of its” to “one-half of its”",
    );
    expect(changeTitle(fixture, DOC, 246, "shall be a Vice-Chair of it", "shall be two Vice-Chairs of it")).toBe(
      "Article XI: “a Vice-Chair of it” to “two Vice-Chairs of it”",
    );
    expect(title(246, "may not vote", `${"x".repeat(200)}`)).toHaveLength(120);
    const emoji = [0, 1].map((n) => title(246, "may not vote", "x".repeat(n) + "\u{1F600}".repeat(100)));
    for (const cut of emoji) expect(cut).not.toMatch(/[\uD800-\uDFFF]/u);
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
  const author: Typist = { name: "Wren Ashby", mayPropose: true, mayComment: true, chair: false, redacted: false };
  const member: Typist = { ...author, name: "Someone Else" };
  const chair: Typist = { ...member, chair: true };
  const alternate: Typist = { ...member, mayPropose: false };
  const nonVoting: Typist = { ...alternate, name: "Nat Alternate" };
  const reader: Typist = { ...alternate, mayComment: false };
  const both: Typist = { ...author, chair: true };
  const theirs: Standing = { canSuggest: true, reviews: false, proposer: "other" };
  const mineToAnswer: Standing = { canSuggest: true, reviews: true, proposer: null };
  const locked = { locked: true };
  const decided = { locked: true, status: "recommended" };
  const range = paragraphAt(base, 245)!;
  const on = (who: Typist, patch: Partial<SnapProposal> = {}, standing?: Standing, id = "4.0", at = range) => {
    const set = patched(id, patch);
    return typeOn(set, get(set, id), DOC, at, who, standing);
  };
  /** The sends offered, in a fixed order; null when the answer is. */
  const sends = (...args: Parameters<typeof on>) => {
    const how = on(...args);
    return how && (["save", "agree", "suggest", "amend", "reopens"] as const).filter((k) => how[k]).join(" ");
  };

  it("lets the author save, and record as chair", () => {
    expect(on(author)).toEqual({ save: true, agree: false, suggest: false, amend: false, reopens: false, inPlace: true });
    expect(sends(author, {}, mineToAnswer)).toBe("save");
    expect(sends(both, {}, mineToAnswer)).toBe("save agree");
  });
  it("lets anyone with a role suggest on someone else's, and the chair record too", () => {
    for (const who of [member, alternate, nonVoting]) expect(sends(who, {}, theirs)).toBe("suggest");
    expect(sends(chair, {}, theirs)).toBe("agree suggest");
    // The chair answers where no author can.
    for (const who of [member, alternate, nonVoting]) expect(sends(who, {}, { ...theirs, proposer: null })).toBe("suggest");
    expect(sends(member, {}, { ...theirs, canSuggest: false })).toBeNull();
    expect(sends(reader, {}, theirs)).toBeNull();
  });
  it("offers no suggestion before the record arrives", () => {
    for (const who of [member, alternate, nonVoting]) expect(sends(who)).toBe("");
    expect(sends(chair)).toBe("agree");
    expect(sends(reader)).toBeNull();
  });
  it("gives the chair who reviews it the amendment, never a suggestion", () => {
    expect(sends(chair, {}, mineToAnswer)).toBe("agree amend");
  });
  it("offers an amendment while the vote is open, to those who may propose", () => {
    for (const who of [author, member]) expect(sends(who, locked, theirs)).toBe("amend");
    expect(sends(chair, locked)).toBe("agree amend");
    for (const who of [alternate, nonVoting]) expect(sends(who, locked, theirs)).toBeNull();
  });
  it("offers the author an amendment, not a save, while the vote on an amendment below is open", () => {
    const below = (patch: Partial<SnapProposal>) => {
      const set = patched("1", { parentId: "4.0", ...patch });
      const how = typeOn(set, get(set, "4.0"), DOC, range, author)!;
      return [how.save, how.amend];
    };
    expect(below(locked)).toEqual([false, true]);
    expect(below({})).toEqual([true, false]);
    expect(below(decided)).toEqual([true, false]);
    expect(below({ ...locked, state: "withdrawn" })).toEqual([true, false]);
  });
  it("offers no agreed wording while the vote on an amendment below is open", () => {
    const set = patched("1", { parentId: "4.0", ...locked });
    const how = (who: Typist, standing?: Standing) => {
      const { save, agree, amend, suggest } = typeOn(set, get(set, "4.0"), DOC, range, who, standing)!;
      return { save, agree, amend, suggest };
    };
    const amendOnly = { save: false, agree: false, amend: true, suggest: false };
    expect(how({ ...author, chair: true })).toEqual(amendOnly);
    expect(how({ ...author, redacted: true }, { ...theirs, proposer: "self" })).toEqual(amendOnly);
    expect(how(chair, theirs)).toEqual({ save: false, agree: false, amend: false, suggest: true });
  });
  it("says a decided one is reopened", () => {
    for (const who of [author, member, chair, both]) expect(sends(who, decided)).toBe("amend reopens");
    for (const who of [alternate, nonVoting]) expect(sends(who, decided, theirs)).toBeNull();
  });
  it("leaves closed wording alone", () => {
    expect(on(both, { state: "withdrawn" })).toBeNull();
    expect(on(both, { passedFirst: "2025" })).toBeNull();
    expect(on(both, { minorityReport: { for: "1", declaredAt: "2027-01-01", signers: [] } })).toBeNull();
  });
  it("sends blanks, new headings, amendments and conflicts to the editor", () => {
    expect(on(chair, {}, theirs, "4.1")?.inPlace).toBe(false);
    expect(on(chair, {}, theirs, "9", [156, 156])?.inPlace).toBe(false);
    expect(on(chair, { parentId: "1" })?.inPlace).toBe(false);
    expect(on(chair, { behind: { onto: "adopted", result: "conflict" } })?.inPlace).toBe(false);
  });
  it("knows nobody's own where names are hidden", () => {
    const hidden = { ...author, redacted: true };
    expect(isOwn(get(fixture, "4.0"), hidden)).toBe(false);
    expect(isOwn(get(fixture, "4.0"), { ...author, mayPropose: false })).toBe(false);
    expect(sends(hidden, {}, theirs)).toBe("suggest");
    // The record says whose it is.
    const self: Standing = { canSuggest: true, reviews: true, proposer: "self" };
    expect(sends(hidden, {}, self)).toBe("save");
    expect(sends({ ...hidden, mayPropose: false }, {}, self)).toBeNull();
  });
});

describe("suggestTo", () => {
  const p = get(fixture, "4.0");
  const other: Standing = { canSuggest: true, reviews: false, proposer: "other" };
  it("names the author, or the chair where no author can answer", () => {
    expect(suggestTo(p, other, false)).toBe(p.author);
    expect(suggestTo(p, { ...other, proposer: null }, false)).toBe("the chair");
    expect(suggestTo(p, { canSuggest: true, reviews: true, proposer: null }, false)).toBe("the chair");
  });
  it("names nobody where names are hidden", () => {
    expect(suggestTo(p, other, true)).toBe("the author");
    expect(suggestTo(p, { ...other, proposer: null }, true)).toBe("the chair");
  });
});
