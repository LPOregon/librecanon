import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { splitlines, type Edit } from "../merge/merge";
import { paragraphAt } from "../outline";
import type { SetSnapshot, Snapshot, SnapProposal, StateEvent } from "../snapshot";
import type { TextDraft } from "../state";
import { autoTitle } from "../autoTitle";
import {
  competing,
  drawnProposals,
  unfittedProposals,
  filedOnSince,
  noteOf,
  notedProposals,
  isOwn,
  missingReason,
  openCounts,
  reasonHeading,
  reasonInto,
  rivalsOf,
  suggestTo,
  titled,
  titleIsOurs,
  typedTitle,
  typeOn,
  versionsText,
  type Standing,
  type Typist,
  changePreview,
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

describe("unfittedProposals", () => {
  it("is what conflicts with the adopted text on this document and so is not drawn", () => {
    const behind = { onto: "adopted", result: "conflict", written: { [DOC]: { base: "", edits: get(fixture, "1").edits[DOC]! } } } as const;
    const ids = (patch: Partial<SnapProposal>) =>
      unfittedProposals(patched("1", { edits: { [DOC]: [] }, behind, ...patch }), DOC).map((p) => p.id);
    expect(ids({})).toEqual(["1"]);
    expect(ids({ state: "withdrawn" })).toEqual([]);
    expect(ids({ parentId: "2" })).toEqual([]);
    expect(ids({ locked: true, status: "not-recommended" })).toEqual([]);
    expect(ids({ behind: { ...behind, result: "rebased" } })).toEqual([]);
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

describe("noteOf", () => {
  it("sends an amendment to its top proposal's note, and a change to no text nowhere", () => {
    const [top, other] = notedProposals(fixture, DOC);
    const set = patched(other!.id, { parentId: top!.id });
    expect(noteOf(set, other!.id)).toEqual({ doc: DOC, note: top!.id });
    expect(noteOf(patched(top!.id, { edits: {} }), top!.id)).toBeUndefined();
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
  it("names the drawn proposals a proposal's wording competes with, never itself, and none for an amendment", () => {
    const mine = rewrite(247, ["thirty", "twenty"]);
    expect(rivalsOf(fixture, DOC, undefined, base, mine)).toEqual(["4.2", "4.3"]);
    expect(rivalsOf(fixture, DOC, get(fixture, "4.2"), base, mine)).toEqual(["4.3"]);
    expect(rivalsOf(patched("4.3", { state: "withdrawn" }), DOC, get(fixture, "4.2"), base, mine)).toEqual([]);
    expect(rivalsOf(fixture, DOC, { ...get(fixture, "4.2"), parentId: "1" }, base, mine)).toEqual([]);
  });
  it("says which versions compete and which can pass beside them", () => {
    expect(versionsText(base, sides("4.2", "4.3", "4.4"))).toEqual([
      "#4.2 and #4.3 compete: both change the same place in the text.",
      "#4.4 changes other words and can pass with either.",
    ]);
    expect(versionsText(base, sides("5", "5-alt"))).toEqual(["#5 and #5-alt compete: both change the same place in the text."]);
  });
  it("says they share words when only some pairs collide", () => {
    expect(
      versionsText(base, [
        ["a", rewrite(247, ["thirty", "forty"])],
        ["b", rewrite(247, ["thirty", "sixty"], ["mail", "email"])],
        ["c", rewrite(247, ["mail", "post"])],
      ]),
    ).toEqual(["#a, #b and #c compete: they change some of the same words."]);
  });
});

describe("the automatic title of one changed line", () => {
  const over = (line: number, from: string, to: string) => {
    const of = (wording: string) => base.map((l, i) => (i === line ? wording : l)).join("\n");
    return autoTitle(titled(fixture, DOC, of(from), of(to)));
  };
  const title = (line: number, from: string, to: string) => over(line, base[line]!, base[line]!.replace(from, to));
  it("cites the place and quotes the changed words alone", () => {
    expect(title(165, "above one", "above two")).toBe("Article VIII, Sec. 2. Debt: “one” to “two”");
    expect(title(246, "may", "shall")).toBe("Article XI: “may” to “shall”");
    expect(over(246, "is one-fourth of its members", "is one-half of its members")).toBe("Article XI: “one-fourth” to “one-half”");
  });
  it("reads an addition and a removal, without end punctuation", () => {
    expect(title(246, "may not vote", "may not ever vote")).toBe("Article XI: add “ever”");
    expect(title(246, " and observe", "")).toBe("Article XI: strike “and observe”");
    expect(title(246, "vote.", "speak.")).toBe("Article XI: “vote” to “speak”");
  });
  it("cuts a long side, counts the changes after the first and stays within 120 characters", () => {
    expect(title(246, "may not vote", "are welcome to watch from the gallery")).toContain("“are welcome to watch from…”");
    expect(over(246, "a b c d e f g", "x b c d e f y")).toBe("Article XI: “a” to “x” and 1 more change");
    expect(title(246, "may not vote", `${"x".repeat(200)}`)).toHaveLength(120);
    const emoji = [0, 1].map((n) => title(246, "may not vote", "x".repeat(n) + "\u{1F600}".repeat(100)));
    for (const cut of emoji) expect(cut).not.toMatch(/[\uD800-\uDFFF]/u);
  });
});

describe("titleIsOurs", () => {
  const own = base.join("\n").replace("may", "shall");
  const d = { doc: DOC, adopted: base.join("\n"), writtenOn: own, title: null } as unknown as TextDraft;
  const app = autoTitle(titled(fixture, DOC, base.join("\n"), own));
  it("is true for the app's title, never for one typed here or before", () => {
    expect(titleIsOurs(fixture, d)).toBe(true);
    expect(titleIsOurs(fixture, { ...d, title: "Mine" })).toBe(false);
    expect(titleIsOurs(fixture, d, { title: app } as SnapProposal)).toBe(true);
    expect(titleIsOurs(fixture, d, { title: "Mine" } as SnapProposal)).toBe(false);
  });
});

describe("the title of an amendment typed on from Text", () => {
  it("is built on the parent's wording, as the Worker builds it, so an automatic one follows the change", () => {
    const at = (lines: string[], line: number, words: string) => lines.map((l, i) => (i === line ? words : l));
    const parent = at(base, 246, "The parent's sentence.");
    const own = at(parent, 246, "The amendment's sentence.");
    const stored = autoTitle(titled(fixture, DOC, parent.join("\n"), own.join("\n")));
    const set = patched("1", { parentId: "2", title: stored, edits: { [DOC]: [[246, 247, ["The amendment's sentence."]]] } });
    get(set, "2").edits[DOC] = [[246, 247, ["The parent's sentence."]]];
    const d = { doc: DOC, adopted: base.join("\n"), writtenOn: own.join("\n"), span: [246, 247] as [number, number] };
    const typed = { ...d, text: "Another sentence.", title: "" } as unknown as TextDraft;
    expect(typedTitle(set, typed, get(set, "1"))).toBe(
      autoTitle(titled(fixture, DOC, parent.join("\n"), at(own, 246, "Another sentence.").join("\n"))),
    );
  });
});

describe("the reason", () => {
  it("goes under the required heading, in place of what is there, and an empty one changes nothing", () => {
    expect(reasonHeading(fixture)).toBe("Justification");
    expect(reasonInto(fixture, [], " Fixes a typo. ")).toEqual([{ heading: "Justification", text: "Fixes a typo." }]);
    expect(reasonInto(fixture, [{ heading: "Justification", text: "" }], "Why")).toEqual([{ heading: "Justification", text: "Why" }]);
    const written = [{ heading: "Justification", text: "Already." }];
    expect(reasonInto(fixture, written, " ")).toBe(written);
    expect(reasonInto(fixture, written, "Why").filter((s) => s.heading === "Justification")).toEqual([
      { heading: "Justification", text: "Why" },
    ]);
    expect(reasonInto(fixture, written, "Why")).toHaveLength(written.length);
    const twice = [
      { heading: "Justification", text: "One." },
      { heading: "Justification", text: "Two." },
    ];
    expect(reasonInto(fixture, twice, "Why").map((s) => s.text)).toEqual(["Why", "Two."]);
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
  it("offers no send Save would refuse on a proposal in conflict", () => {
    const behind = { behind: { onto: "adopted", result: "conflict" } as const };
    expect(sends(author, behind, mineToAnswer)).toBeNull();
    expect(sends(both, behind, mineToAnswer)).toBeNull();
    expect(sends(chair, behind, theirs)).toBe("suggest");
    expect(sends(chair, { ...behind, ...locked }, theirs)).toBeNull();
  });
  it("offers no send Save would refuse on or under a proposal that is behind", () => {
    const behind = { behind: { onto: "adopted", result: "rebased" } as const };
    const set = patched("1", { parentId: "4.0", author: "Wren Ashby", behind: { onto: "4.0", result: "rebased" } });
    Object.assign(get(set, "4.0"), behind);
    expect(typeOn(set, get(set, "1"), DOC, range, author)).toBeNull();
    expect(typeOn(set, get(set, "1"), DOC, range, chair, theirs)).toMatchObject({ agree: false, amend: false, suggest: true });
    // Nor an amendment of one behind itself.
    expect(sends(author, { ...behind, ...locked }, theirs)).toBeNull();
    expect(sends(author, { ...behind, ...locked, parentId: "1" }, theirs)).toBeNull();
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
  it("offers no agreed wording while an adopted amendment waits to be folded in", () => {
    const at = (over: Partial<SnapProposal>) => {
      const set = patched("1", { parentId: "4.0", locked: true, status: "adopted", ...over });
      return typeOn(set, get(set, "4.0"), DOC, range, { ...author, chair: true })!.agree;
    };
    expect([at({ state: "open" }), at({ state: "closed", folded: true })]).toEqual([false, true]);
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

describe("filedOnSince", () => {
  const mine: Edit[] = [[10, 11, ["Mine.\n"]]];
  const filed = (lines: [number, number], over: Partial<SnapProposal> = {}) => {
    const set = structuredClone(fixture);
    set.proposals.push({ ...get(set, "1"), id: "Z", number: 99, edits: { [DOC]: [[...lines, ["Theirs.\n"]]] }, ...over });
    return filedOnSince(set, DOC, mine, new Set(fixture.proposals.map((p) => p.id)));
  };
  it("names a proposal new since the form opened that changes my sentence, or adds beside it", () => {
    expect(filed([10, 11])).toEqual(["Z"]);
    expect(filed([11, 11])).toEqual(["Z"]);
  });
  it("leaves out another sentence, the withdrawn, an amendment and one the form opened with", () => {
    expect(filed([11, 12])).toEqual([]);
    expect(filed([10, 11], { state: "withdrawn" })).toEqual([]);
    expect(filed([10, 11], { parentId: "1" })).toEqual([]);
    expect(filedOnSince(fixture, DOC, get(fixture, "1").edits[DOC]!, new Set(fixture.proposals.map((p) => p.id)))).toEqual([]);
  });
});

describe("changePreview", () => {
  const said = (before: string[], after: string[]) =>
    changePreview(before, after).map((parts) =>
      parts
        .map(({ change, tokens }) => {
          const text = tokens.map((t) => ("text" in t ? t.text : t.blank)).join("");
          return change === "same" ? text : `${change === "del" ? "-" : "+"}[${text}]`;
        })
        .join(""),
    );
  it("gives each line of a pasted list a line of its own, beside what it follows", () => {
    expect(said(["Keep it."], ["Keep it.", "", "Batteries:", "• Only outside.", "• Never overnight."])).toEqual([
      "+[Batteries:]",
      "+[• Only outside.]",
      "+[• Never overnight.]",
    ]);
    expect(said(["One. Old."], ["Batteries:", "• Only outside."])).toEqual(["-[One. Old.]", "+[Batteries:]", "+[• Only outside.]"]);
  });
  it("marks the words of a sentence that changed, in a list too", () => {
    expect(said(["• Only outside.", "• Never alone."], ["• Only inside.", "• Never alone."])).toEqual(["• Only -[outside] +[inside]."]);
  });
  it("shows a paragraph break put between two sentences that stay", () => {
    expect(said(["One.", "Two."], ["One.", "", "Two."]).join("")).toContain("¶");
  });
});
