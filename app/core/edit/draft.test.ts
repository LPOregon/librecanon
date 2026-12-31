import { describe, expect, it } from "vitest";
import { sha256Hex } from "../hash";
import type { SetSnapshot, SnapProposal } from "../snapshot";
import {
  applyEdits,
  baseTextFor,
  blockingParent,
  waitsFor,
  buildFileText,
  editChanges,
  effectiveText,
  newChanges,
  onlyPlaced,
  ownParent,
  thirdDegreeWarning,
  draftKey,
  draftRanges,
  editedOn,
  ownedDraftPrefix,
  retypable,
  signoutClears,
  staleDrafts,
  stillWorded,
  wordedAt,
  unsentDraftAt,
  unsentDrafts,
  workingText,
} from "./draft";
import { openingSeeds } from "./selection";

const BYLAWS = "# One\nAlpha.\nBeta.\nGamma.\n";
const RULES = "# Rules\nRule one.\nRule two.\n";
const prop = (id: string, edits: SnapProposal["edits"], parentId?: string): SnapProposal =>
  ({ id, number: 1, title: id, edits, ...(parentId && { parentId }) }) as unknown as SnapProposal;
const set = (proposals: SnapProposal[]): SetSnapshot =>
  ({
    id: "birthday-party",
    config: {},
    editions: [],
    proposals,
    documents: [
      { id: "bylaws", base: { sha: "x", text: BYLAWS } },
      { id: "rules", base: { sha: "y", text: RULES } },
    ],
  }) as unknown as SetSnapshot;

describe("applyEdits", () => {
  it("applies line edits to the text, last first, so earlier line numbers stay true", () => {
    expect(
      applyEdits(BYLAWS, [
        [1, 2, ["Alpha 2."]],
        [3, 4, ["Gamma 2.", "Delta."]],
      ]),
    ).toBe("# One\nAlpha 2.\nBeta.\nGamma 2.\nDelta.\n");
    expect(applyEdits(BYLAWS, [])).toBe(BYLAWS);
  });
});

describe("saving only a title or a reason over a text that moved", () => {
  const then = { ...prop("A", {}), state: "open", wordingRevision: 1, body: [{ heading: "Why", text: "So." }] } as SnapProposal;
  it("belongs on a proposal that was placed on the newer text, related or given a title", () => {
    expect(onlyPlaced(then, { ...then, revision: 4, title: "The chair's title", alternatives: ["B"] } as SnapProposal)).toBe(true);
  });
  it("does not where somebody wrote in it since, or it is no longer open", () => {
    expect(onlyPlaced(then, { ...then, wordingRevision: 2 })).toBe(false);
    expect(onlyPlaced(then, { ...then, body: [{ heading: "Why", text: "Because." }] })).toBe(false);
    expect(onlyPlaced(then, { ...then, condition: "Needs B" })).toBe(false);
    expect(onlyPlaced(then, { ...then, state: "withdrawn" })).toBe(false);
    expect(onlyPlaced(then, undefined)).toBe(false);
  });
});

describe("a proposal's text and the text it was written on", () => {
  const parent = prop("A", { bylaws: [[1, 2, ["Alpha 2."]]] });
  const child = prop(
    "A.a1",
    {
      bylaws: [
        [1, 2, ["Alpha 2."]],
        [3, 4, ["Gamma 2."]],
      ],
    },
    "A",
  );
  const s = set([parent, child]);
  it("is the adopted text with the proposal's edits; an amendment's edits already carry its parent's", () => {
    expect(effectiveText(s, parent, "bylaws")).toBe("# One\nAlpha 2.\nBeta.\nGamma.\n");
    expect(effectiveText(s, child, "bylaws")).toBe("# One\nAlpha 2.\nBeta.\nGamma 2.\n");
    expect(effectiveText(s, parent, "rules")).toBe(RULES);
  });
  it("was written on the adopted text, or for an amendment on its parent's own text", () => {
    expect(baseTextFor(s, parent, "bylaws")).toBe(BYLAWS);
    expect(baseTextFor(s, child, "bylaws")).toBe("# One\nAlpha 2.\nBeta.\nGamma.\n");
    expect(baseTextFor(s, child, "rules")).toBe(RULES);
  });
  it("refuses a parent that is not in the snapshot rather than guessing the adopted text", () => {
    expect(() => baseTextFor(set([child]), child, "bylaws")).toThrow(/parent #A/);
  });
});

describe("changes sent to the Worker", () => {
  const parent = prop("A", { bylaws: [[1, 2, ["Alpha 2."]]], rules: [[2, 3, ["Rule two b."]]] });
  const s = set([parent]);
  it("an edit re-sends every document the proposal touches, each with the hash of the text it was written on", async () => {
    const changes = await editChanges(s, parent, [{ doc: "bylaws", text: "# One\nAlpha 3.\nBeta.\nGamma.\n" }]);
    expect(changes).toEqual([
      { doc: "bylaws", baseSha: await sha256Hex(BYLAWS), text: "# One\nAlpha 3.\nBeta.\nGamma.\n" },
      { doc: "rules", baseSha: await sha256Hex(RULES), text: "# Rules\nRule one.\nRule two b.\n" },
    ]);
  });
  it("a new change carries every edited document, atomically, each on its own base", async () => {
    const both = await newChanges(s, undefined, [
      { doc: "bylaws", text: "B\n" },
      { doc: "rules", text: "R\n" },
    ]);
    expect(both).toEqual([
      { doc: "bylaws", baseSha: await sha256Hex(BYLAWS), text: "B\n" },
      { doc: "rules", baseSha: await sha256Hex(RULES), text: "R\n" },
    ]);
  });
  it("an edit of two documents at once replaces both and keeps nothing stale", async () => {
    const changes = await editChanges(s, parent, [
      { doc: "bylaws", text: "B\n" },
      { doc: "rules", text: "R\n" },
    ]);
    expect(changes.map((c) => [c.doc, c.text])).toEqual([
      ["bylaws", "B\n"],
      ["rules", "R\n"],
    ]);
  });
  it("a new change carries only the edited document, written on the adopted text or on the parent's", async () => {
    expect(await newChanges(s, undefined, [{ doc: "rules", text: "T\n" }])).toEqual([
      { doc: "rules", baseSha: await sha256Hex(RULES), text: "T\n" },
    ]);
    expect(await newChanges(s, parent, [{ doc: "bylaws", text: "T\n" }])).toEqual([
      { doc: "bylaws", baseSha: await sha256Hex(effectiveText(s, parent, "bylaws")), text: "T\n" },
    ]);
  });
  it("hashes the text the person edited, so a parent revised since is refused by the Worker rather than overwritten", async () => {
    const revised = prop("A", { bylaws: [[1, 2, ["Alpha 9."]]] });
    const seen = effectiveText(s, parent, "bylaws");
    const [change] = await newChanges(set([revised]), revised, [{ doc: "bylaws", text: "T\n" }], () => seen);
    expect(change!.baseSha).toBe(await sha256Hex(seen));
    expect(change!.baseSha).not.toBe(await sha256Hex(effectiveText(set([revised]), revised, "bylaws")));
  });
});

describe("small checks", () => {
  it("keeps the trailing newline", () => {
    expect(buildFileText("x\n", ["a", "b"])).toBe("a\nb\n");
    expect(buildFileText("x", ["a", "b"])).toBe("a\nb");
  });
  it("refuses a third level of amendments", () => {
    expect([0, 1, 2].map((d) => thirdDegreeWarning(d))).toEqual([false, false, true]);
  });
});

describe("an amendment's edit", () => {
  const parent = prop("A", { bylaws: [[1, 2, ["Alpha 2."]]], rules: [[2, 3, ["Rule two b."]]] });
  const child = prop(
    "A.a1",
    {
      bylaws: [
        [1, 2, ["Alpha 2."]],
        [3, 4, ["Gamma 2."]],
      ],
      rules: [[2, 3, ["Rule two b."]]],
    },
    "A",
  );
  const s = set([parent, child]);
  it("re-sends only the documents it changes itself, not the ones it inherits from its parent", async () => {
    const changes = await editChanges(s, child, [{ doc: "bylaws", text: "# One\nAlpha 2.\nBeta.\nGamma 3.\n" }]);
    expect(changes.map((c) => c.doc)).toEqual(["bylaws"]);
  });
  it("still sends the edited document even when it is one the parent also changes", async () => {
    const changes = await editChanges(s, child, [{ doc: "rules", text: "# Rules\nRule one.\nRule two c.\n" }]);
    expect(changes.map((c) => c.doc).sort()).toEqual(["bylaws", "rules"]);
  });
});

describe("retypable", () => {
  const read = { base: BYLAWS, edits: [] };
  const conflicted = (written: Record<string, typeof read> | undefined) =>
    ({
      ...prop("A.a1", { bylaws: [], rules: [] }, "A"),
      behind: { onto: "A", result: "conflict", ...(written && { written }) },
    }) as SnapProposal;
  it("only where every document in conflict can still be read, so an update drops none", () => {
    expect(retypable(conflicted({ bylaws: read, rules: read }))).toBe(true);
    expect(retypable(conflicted({ bylaws: read }))).toBe(false);
    expect(retypable(conflicted(undefined))).toBe(false);
  });
});

describe("a proposal in conflict with the adopted text in one of its two documents", () => {
  // Written on "Beta old."; the adopted text says "Beta." now. Its change to the rules still fits.
  const old = BYLAWS.replace("Beta.", "Beta old.");
  const p = {
    ...prop("A", { bylaws: [], rules: [[2, 3, ["Rule two b."]]] }),
    behind: {
      onto: "adopted",
      result: "conflict",
      written: {
        bylaws: { base: old, edits: [[2, 3, ["Beta mine."]]] },
        rules: { base: RULES, edits: [[2, 3, ["Rule two b."]]] },
      },
    },
  } as unknown as SnapProposal;
  const s = set([p]);
  it("is typed over the adopted text where it conflicts and over its own where it fits", () => {
    expect(retypable(p)).toBe(true);
    expect(editedOn(s, p, "bylaws")).toBe(p);
    expect(workingText(s, undefined, p, "bylaws")).toBe(BYLAWS);
    expect(workingText(s, undefined, p, "rules")).toBe("# Rules\nRule one.\nRule two b.\n");
  });
  it("opens the conflicting passage on the adopted lines with its last wording typed, and the other as filed", () => {
    expect(openingSeeds(s, p, ["bylaws", "rules"])).toEqual([
      { docId: "bylaws", start: 1, end: 4, baseSha: "x", text: "Alpha. Beta mine. Gamma." },
      { docId: "rules", start: 1, end: 3, baseSha: "y" },
    ]);
  });
  it("sends the retyped document on the adopted text and the other as filed", async () => {
    const text = BYLAWS.replace("Beta.", "Beta mine.");
    expect(await editChanges(s, p, [{ doc: "bylaws", text }])).toEqual([
      { doc: "bylaws", baseSha: await sha256Hex(BYLAWS), text },
      { doc: "rules", baseSha: await sha256Hex(RULES), text: "# Rules\nRule one.\nRule two b.\n" },
    ]);
  });
});

describe("a parent that is behind", () => {
  const behind = { ...prop("A", {}), behind: { onto: "adopted", result: "rebased" } } as unknown as SnapProposal;
  const child = prop("A.a1", {}, "A");
  it("blocks writing under it, and is found as the edited proposal's own parent", () => {
    expect(blockingParent(behind)).toBe(behind);
    expect(blockingParent(prop("A", {}))).toBeUndefined();
    expect(blockingParent(undefined)).toBeUndefined();
    expect(ownParent(set([behind, child]), child)).toBe(behind);
    expect(ownParent(set([behind]), behind)).toBeUndefined();
  });
  it("says why nothing is offered, naming the one to update and what to do then", () => {
    const who = { name: "Ida", mayPropose: true, redacted: false };
    const why = (then: string) => `#A is on an earlier text. Its author, the chair or an admin must update it before it can be ${then}.`;
    const open = { ...behind, state: "open" } as SnapProposal;
    const mine = { ...child, state: "open", author: "Ida" } as SnapProposal;
    expect(waitsFor(set([open, mine]), open, who)).toBe(why("amended"));
    expect(waitsFor(set([open, mine]), mine, who)).toBe(why("edited"));
    expect(waitsFor(set([open, mine]), mine, { ...who, name: "Kit" })).toBe(why("amended"));
    expect(waitsFor(set([open]), open, { ...who, mayPropose: false })).toBe("");
    // Nobody can update a withdrawn parent, so no update is promised.
    const gone = { ...behind, state: "withdrawn" } as SnapProposal;
    expect(waitsFor(set([gone, mine]), mine, who)).toBe("#A is on an earlier text and is no longer open, so this cannot be edited.");
    // Nor one under a proposal that is gone: the update would be refused.
    const top = { ...prop("G", {}), state: "withdrawn" } as SnapProposal;
    const under = { ...open, parentId: "G" } as SnapProposal;
    expect(waitsFor(set([top, under, mine]), mine, who)).toBe(
      "#A is on an earlier text and what it amends is no longer open, so this cannot be edited.",
    );
    // A second-level amendment takes no amendment, so none is promised.
    const deep = { ...open, depth: 2 } as SnapProposal;
    expect(waitsFor(set([deep]), deep, who)).toBe("");
    const conflicted = { ...open, behind: { onto: "adopted", result: "conflict" } } as unknown as SnapProposal;
    expect(waitsFor(set([conflicted]), conflicted, who)).toBe("");
  });
});

describe("draftKey", () => {
  const k = {
    owner: "me",
    set: "birthday-party",
    doc: "bylaws",
    target: "adopted",
    mode: "new" as const,
    start: 3,
    end: 4,
    baseSha: "abc",
  };
  it("differs per passage and per text it was written on, and repeats for the same one", () => {
    expect(draftKey(k)).toBe("librecanon/draft/me/birthday-party/bylaws/adopted/new/3-4/abc");
    expect(draftKey({ ...k })).toBe(draftKey(k));
    expect(draftKey({ ...k, start: 5, end: 6 })).not.toBe(draftKey(k));
    expect(draftKey({ ...k, baseSha: "abd" })).not.toBe(draftKey(k));
    expect(draftKey({ ...k, mode: "amend" })).not.toBe(draftKey(k));
  });
  it("finds the ranges kept beside one, for the same person, document, target, mode and text only", () => {
    const beside = { ...k, start: 0, end: 12 };
    const keys = [k, beside, { ...k, mode: "amend" as const }, { ...k, doc: "rules" }, { ...k, baseSha: "abd" }, { ...k, owner: "you" }];
    expect(draftRanges(["other", ...keys.map(draftKey), `${draftKey(k)}/article`], draftKey(k))).toEqual([[0, 12]]);
    const article = `${draftKey(k)}/article`;
    expect(draftRanges([...keys.map(draftKey), article, `${draftKey(beside)}/article`], article)).toEqual([[0, 12]]);
  });
  it("differs per person, so the next sign-in on this browser never restores it", () => {
    expect(draftKey({ ...k, owner: "you" })).not.toBe(draftKey(k));
  });
});

describe("signoutClears", () => {
  const alice = `librecanon/draft/${"a".repeat(64)}/birthday-party/bylaws`;
  const bob = `librecanon/draft/${"b".repeat(64)}/birthday-party/bylaws`;
  const legacy = "librecanon/draft/birthday-party/bylaws";
  const mine = ownedDraftPrefix("a".repeat(64))!;
  it("clears mine and unattributed drafts, and keeps another person's for their return", () => {
    expect([signoutClears(alice, mine), signoutClears(legacy, mine), signoutClears("librecanon/theme", mine)]).toEqual([true, true, false]);
    expect([signoutClears(bob, mine), signoutClears(bob, null), signoutClears(alice, null), signoutClears(legacy, null)]).toEqual([
      false,
      false,
      false,
      true,
    ]);
  });
});

describe("workingText", () => {
  const a = prop("A", { bylaws: [[1, 2, ["Alpha 2."]]] });
  const s = set([a]);
  it("is the adopted text, the amended proposal's text, or the edited proposal's own", () => {
    expect(workingText(s, undefined, undefined, "bylaws")).toBe(BYLAWS);
    expect(workingText(s, a, undefined, "bylaws")).toBe("# One\nAlpha 2.\nBeta.\nGamma.\n");
    expect(workingText(s, undefined, a, "bylaws")).toBe("# One\nAlpha 2.\nBeta.\nGamma.\n");
  });
});

describe("unsentDrafts", () => {
  const me = "a".repeat(64);
  const keys = [
    `librecanon/draft/${me}/s1/bylaws/x/new/1-2/abc`,
    `librecanon/draft/${me}/s2/bylaws/x/new/1-2/abc`,
    `librecanon/draft/${"b".repeat(64)}/s1/d/x/new/1-2/abc`,
    "librecanon/theme",
  ];
  it("counts only this person's drafts in this set", () => {
    expect(unsentDrafts(keys, me, "s1")).toBe(1);
    expect(unsentDrafts(keys, undefined, "s1")).toBe(0);
  });
  it("counts one draft per passage and mode, not per text it was written on", () => {
    const more = [...keys, `librecanon/draft/${me}/s1/bylaws/x/new/1-2/def`, `librecanon/draft/${me}/s1/bylaws/x/edit/1-2/abc`];
    expect(unsentDrafts(more, me, "s1")).toBe(2);
  });
});

describe("unsentDraftAt", () => {
  const me = "a".repeat(64);
  const key = (target: string, span: string) => `librecanon/draft/${me}/birthday-party/bylaws/${target}/new/${span}/abc`;
  const on = set([prop("7", { bylaws: [[0, 1, ["a", "b"]]] })]);
  it("names the adopted line a draft was typed on, a proposal's lines mapped back", () => {
    expect(unsentDraftAt(on, [key("adopted", "4-5")], me)).toEqual({ doc: "bylaws", line: 4, start: 4, end: 5 });
    expect(unsentDraftAt(on, [key("7-r1", "4-5")], me)).toEqual({ doc: "bylaws", line: 3, start: 3, end: 4, target: "7" });
    expect(unsentDraftAt(on, [key("9-r1", "4-5")], me)).toBeNull();
    expect(unsentDraftAt(on, [key("adopted", "4-5")], undefined)).toBeNull();
    // By line, not by the key's text: "100-101" sorts before "20-21".
    expect(unsentDraftAt(on, [key("adopted", "100-101"), key("adopted", "20-21")], me)).toEqual({
      doc: "bylaws",
      line: 20,
      start: 20,
      end: 21,
    });
  });
});

describe("staleDrafts", () => {
  const me = "a".repeat(64);
  const open = { ...prop("7", {}), state: "open", revision: 2 } as SnapProposal;
  const gone = { ...prop("8", {}), state: "withdrawn", revision: 1 } as SnapProposal;
  const key = (target: string, sha: string, doc = "bylaws", owner = me) =>
    draftKey({ owner, set: "birthday-party", doc, target, mode: "new", start: 1, end: 2, baseSha: sha });
  it("lists this person's drafts whose text or proposal has changed since, and no others", () => {
    const current = [key("adopted", "x"), key("7-r2", "x"), key("adopted", "y", "rules")];
    const old = [key("adopted", "old"), key("7-r1", "x"), key("8-r1", "x"), key("9-r1", "x")];
    const others = [key("adopted", "old", "bylaws", "b".repeat(64)), "librecanon/theme"];
    expect(staleDrafts(set([open, gone]), [...current, ...old, ...others], me).map((d) => [d.key, d.doc, d.target])).toEqual([
      [old[0], "bylaws", null],
      [old[1], "bylaws", "7"],
      [old[2], "bylaws", "8"],
      [old[3], "bylaws", "9"],
    ]);
    expect(staleDrafts(set([open]), old, undefined)).toEqual([]);
  });
  it("reopens a draft typed before competing versions were related, and nothing older", () => {
    const related = { ...open, revision: 4, wordingFrom: 2 } as SnapProposal;
    const at = (rev: number) => key(`7-r${rev}`, "x");
    expect(staleDrafts(set([related]), [at(wordedAt(related)), at(1)], me).map((d) => d.key)).toEqual([at(1)]);
    expect([1, 2, 3, 4, 5].filter((rev) => stillWorded(related, rev))).toEqual([2, 3, 4]);
    expect([1, 2, 3].filter((rev) => stillWorded(open, rev))).toEqual([2]);
    expect(stillWorded(undefined, 1)).toBe(false);
  });
  it("lists a draft of an edit once the proposal is closed to edits, and never a comment's wording", () => {
    const edit = draftKey({
      owner: me,
      set: "birthday-party",
      doc: "bylaws",
      target: "7-r2",
      mode: "edit",
      start: 1,
      end: 2,
      baseSha: "x",
    });
    const comment = key("~0f8a-r1", "x");
    expect(staleDrafts(set([open]), [edit, comment], me)).toEqual([]);
    expect(staleDrafts(set([{ ...open, locked: true }]), [edit, comment], me).map((d) => d.key)).toEqual([edit]);
    // The preview of agreed wording is still offered on a locked proposal.
    expect(staleDrafts(set([{ ...open, locked: true }]), [edit.replace("/edit/", "/agree/")], me)).toEqual([]);
    // A declared minority report takes no amendment.
    const declared = { ...open, minorityReport: { for: "1", declaredAt: "2027-01-01", signers: [] } } as SnapProposal;
    const amend = edit.replace("/edit/", "/amend/");
    expect(staleDrafts(set([declared]), [amend], me).map((d) => d.key)).toEqual([amend]);
    expect(staleDrafts(set([open]), [amend], me)).toEqual([]);
    // Nor does wording a convention passed first.
    expect(staleDrafts(set([{ ...open, passedFirst: "2025" } as SnapProposal]), [amend], me).map((d) => d.key)).toEqual([amend]);
    // A suggestion is not taken once a vote opens; an amendment is.
    const suggest = edit.replace("/edit/", "/suggest/");
    expect(staleDrafts(set([open]), [suggest], me)).toEqual([]);
    expect(staleDrafts(set([{ ...open, locked: true }]), [suggest, edit.replace("/edit/", "/amend/")], me).map((d) => d.key)).toEqual([
      suggest,
    ]);
  });
});
