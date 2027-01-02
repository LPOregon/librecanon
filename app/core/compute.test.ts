import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { splitlines, type Edit } from "./merge/merge";
import type { DocStructure, SnapProposal, SetSnapshot, Snapshot } from "./snapshot";
import {
  composedText,
  conflictText,
  articlesTouched,
  articleToken,
  combineSet,
  formalCite,
  isSwappable,
  mergeDocument,
  orderIds,
  shortCite,
  softText,
  procedureFor,
  rebaseProposal,
  ruleLines,
  ruleScope,
  statusChipOf,
  subUnitOf,
  wordDelta,
} from "./compute";

// Same root pattern as merge.test.ts; this file lives in app/core so the
// relative path climbs one more level than it did in app/src.
const root = (p: string) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
const loadSnapshotTest = (): Snapshot => JSON.parse(readFileSync(root("app/public/data/snapshot.json"), "utf-8")) as Snapshot;

describe("combine computation", () => {
  it("acceptance combo is clean-ordered with an exceptional badge", () => {
    const snap = loadSnapshotTest();
    const set = snap.sets.find((s) => s.id === "birthday-party")!;
    const ids = ["2", "3", "4.2", "6", "7", "8", "9"];
    const got = combineSet(set, ids);
    expect(got.status).toBe("clean-ordered"); // 2's sentence, then 9's new §6
    expect(got.perDoc.bylaws!.soft).toHaveLength(1);
    const baseLines = splitlines(set.documents.find((d) => d.id === "bylaws")!.base.text);
    const edits: Edit[] = ids.flatMap((id) => (set.proposals.find((p) => p.id === id)!.edits.bylaws ?? []) as unknown as Edit[]);
    const touched = articlesTouched(baseLines, edits);
    expect(touched.map((t) => t.article)).toContain("II"); // proposal 8
    expect(procedureFor(set, "bylaws", touched).label).toMatch(/Exceptional/);
  });

  it("procedureFor flags exceptional only on an amendment_rules match", () => {
    const set = loadSnapshotTest().sets.find((s) => s.id === "birthday-party")!;
    expect(procedureFor(set, "bylaws", [{ article: "II", section: "" }]).exceptional).toBe(true);
    expect(procedureFor(set, "bylaws", []).exceptional).toBeFalsy();
  });

  it("ruleLines leads with the configured detail and keeps the label secondary", () => {
    const sets = loadSnapshotTest().sets;
    const birthdayParty = sets.find((s) => s.id === "birthday-party")!;
    const ordinary = procedureFor(birthdayParty, "bylaws", []);
    expect(ruleLines(ordinary)).toEqual({ primary: ordinary.detail, secondary: ordinary.label });
    expect(ruleLines(ordinary).primary).toMatch(/Two-thirds/);
    const exceptional = procedureFor(birthdayParty, "bylaws", [{ article: "II", section: "" }]);
    expect(ruleLines(exceptional)).toEqual({ primary: exceptional.detail, secondary: exceptional.label });
    // lp-national configures no rules: nothing to show, and no label-only secondary line to invent.
    const national = sets.find((s) => s.id === "lp-national")!;
    const none = procedureFor(national, "bylaws", []);
    expect(ruleLines(none)).toEqual({ primary: "" });
    // A rule without a detail shows its label alone.
    expect(ruleLines({ label: "Ordinary procedure" })).toEqual({ primary: "Ordinary procedure" });
  });

  it("statusChipOf returns the definition and the latest entry for the current status", () => {
    const set = loadSnapshotTest().sets.find((s) => s.id === "birthday-party")!;
    const p = {
      ...set.proposals[0]!,
      status: "recommended",
      statusHistory: [
        { status: "recommended", tally: { yes: 1, no: 2, abstain: 3 } },
        { status: "recommended", tally: { yes: 9, no: 3, abstain: 1 } },
      ],
    } as unknown as SnapProposal;
    const got = statusChipOf(set, p);
    expect(got.def?.id).toBe("recommended");
    expect(got.entry?.tally?.yes).toBe(9);
    expect(statusChipOf(set, { ...p, status: "nope" }).def).toBeNull();
    expect(statusChipOf(set, { ...p, status: "discussing", statusHistory: [], locked: true }).def?.label).toBe("Vote open");
    const voting = { ...p, status: "discussing", statusHistory: [], locked: true };
    // A term that ended with the vote open, or a withdrawal, closes it.
    for (const state of ["closed", "withdrawn"] as const) expect(statusChipOf(set, { ...voting, state }).def?.id).toBe("discussing");
    // A hold leaves the vote open, and the chip says so (SPEC §5).
    const stateHistory = [{ id: "1", event: "held-over" as const, by: "Chair", date: "2026-11-01", to: "2099-01-14" }];
    expect(statusChipOf(set, { ...voting, stateHistory }).def?.label).toBe("Vote open");
  });

  it("statusChipOf reads an amendment under a recommendation removed from the report as removed too", () => {
    const set = loadSnapshotTest().sets.find((s) => s.id === "birthday-party")!;
    const parent = {
      ...set.proposals[0]!,
      id: "P",
      parentId: undefined,
      status: "recommended",
      locked: true,
      statusHistory: [{ id: "d", status: "recommended" }],
      placementHistory: [{ id: "v", decision: "d", question: "Q", placement: "cut", carried: true, boundRev: 1, by: "Chair" }],
    } as unknown as SnapProposal;
    const child = {
      ...set.proposals[0]!,
      id: "P.a1",
      parentId: "P",
      status: "recommended",
      locked: true,
      statusHistory: [{ id: "e", status: "recommended" }],
    } as unknown as SnapProposal;
    const s = { ...set, proposals: [parent, child] };
    expect(statusChipOf(s, parent).placement).toBe("cut");
    expect(statusChipOf(s, child).placement).toBe("cut");
  });

  it("4.2 + 4.3 hard-conflicts; 4.0 + 4.1 warns alternatives but is clean", () => {
    const snap = loadSnapshotTest();
    const set = snap.sets.find((s) => s.id === "birthday-party")!;
    const hard = combineSet(set, ["4.2", "4.3"]);
    expect(hard.status).toBe("conflict");
    const alts = combineSet(set, ["4.0", "4.1"]);
    expect(alts.status).toBe("clean");
    expect(alts.warnings.join("\n")).toMatch(/4\.0.*4\.1|competing versions/i);
  });

  it("warns when only one of two selected proposals lists the other as an alternative", () => {
    // Proposals and amendments written through the Worker name their alternatives on one side only (SPEC §5).
    const set = structuredClone(loadSnapshotTest().sets.find((s) => s.id === "birthday-party")!);
    const a = set.proposals.find((p) => p.id === "4.0")!;
    const b = set.proposals.find((p) => p.id === "4.1")!;
    a.alternatives = ["4.1"];
    b.alternatives = [];
    const got = combineSet(set, ["4.0", "4.1"]);
    expect(got.warnings.filter((w) => /competing versions/i.test(w))).toHaveLength(1);
    a.alternatives = [];
    b.alternatives = ["4.0"];
    expect(combineSet(set, ["4.0", "4.1"]).warnings.filter((w) => /competing versions/i.test(w))).toHaveLength(1);
  });

  it("order swap path reorders the tie-break and orderSwaps mirrors soft", () => {
    const snap = loadSnapshotTest();
    const set = snap.sets.find((s) => s.id === "birthday-party")!;
    const ids = ["2", "3", "4.2", "6", "7", "8", "9"];
    const plain = combineSet(set, ids);
    const [a, b] = [plain.perDoc.bylaws!.soft[0]!.a, plain.perDoc.bylaws!.soft[0]!.b];
    // Acceptance soft pair is plain text vs a heading block: the
    // heading rule dominates, so reversing positions leaves soft order as-is.
    const swapped = combineSet(set, ids, [b, a]);
    expect(swapped.status).toBe("clean-ordered");
    expect(swapped.perDoc.bylaws!.soft.map((s) => [s.a, s.b])).toEqual([[a, b]]);
    for (const got of [plain, swapped]) {
      expect(got.orderSwaps).toEqual(
        Object.entries(got.perDoc).flatMap(([doc, r]) => r.soft.map((s) => ({ doc, a: s.a, b: s.b, swappable: expect.any(Boolean) }))),
      );
    }
    // Plain text before a heading block is fixed: the explanation stays, the button goes.
    expect(plain.orderSwaps.map((o) => o.swappable)).toEqual([false]);
    expect(plain.warnings).toContain(softText("The Birthday Party Bylaws", a, b));
    // Same-kind inserts tie-break on selection order, so the swap flips them.
    const prop = (id: string, rep: string[]): SnapProposal => ({
      id,
      title: id,
      number: 1,
      state: "open",
      author: "t",
      cycle: "c",
      status: "s",
      statusHistory: [],
      considerationHistory: [],
      stateHistory: [],
      revision: 1,
      depth: 0,
      alternatives: [],
      locked: false,
      blanks: {},
      body: [],
      edits: { d: [[1, 1, rep]] },
      comments: [],
      updatedAt: "t",
    });
    const tiny: SetSnapshot = {
      id: "t",
      config: {
        v: 2,
        id: "t",
        name: "t",
        short: "t",
        cycle: "c",
        statuses: [],
        template: [],
        documents: [{ id: "d", file: "d.md", title: "D" }],
      },
      documents: [{ id: "d", base: { sha: "x", text: "line one.\nline two.\n" } }],
      proposals: [prop("a", ["AAA."]), prop("b", ["BBB."])],
      editions: [],
    };
    expect(combineSet(tiny, ["a", "b"]).perDoc.d!.soft.map((s) => [s.a, s.b])).toEqual([["a", "b"]]);
    const flipped = combineSet(tiny, ["a", "b"], ["b", "a"]);
    expect(flipped.perDoc.d!.soft.map((s) => [s.a, s.b])).toEqual([["b", "a"]]);
    expect(flipped.orderSwaps).toEqual([{ doc: "d", a: "b", b: "a", swappable: true }]);
  });

  it("wordDelta counts words", () => {
    expect(wordDelta("a b c", "a b c d e")).toBe(2);
  });
});

it("reports headings consumed by edits while preserving insertion boundaries", () => {
  const base = ["## Article I", "text", "## Article II", "### Section 1", "text"];
  const set = loadSnapshotTest().sets.find((s) => s.id === "birthday-party")!;
  for (const replacement of [["replacement"], []]) {
    const touched = articlesTouched(base, [[1, 4, replacement]]);
    expect(touched).toEqual([
      { article: "I", section: "" },
      { article: "II", section: "" },
      { article: "II", section: "Section 1" },
    ]);
    expect(procedureFor(set, "bylaws", touched).exceptional).toBe(true);
    expect(procedureFor(set, "bylaws", touched).label).toBe("Exceptional procedure");
  }
  expect(
    articlesTouched(base, [
      [1, 2, []],
      [2, 2, ["x"]],
    ]),
  ).toEqual([{ article: "I", section: "" }]);
});

it("cites a new plank instead of the preceding insertion anchor", () => {
  const base = ["## Article I", "### 1.24 Gambling", "Body"];
  const touched = articlesTouched(base, [[3, 3, ["", "### 1.25 Right to Repair", "Text"]]], "Plank");
  expect(touched).toEqual([{ article: "I", section: "1.25 Right to Repair", unit: "Plank", added: true }]);
  expect(shortCite(touched[0]!)).toContain("Plank 1.25");
});

it("preserves terminal newline when rebasing", () => {
  expect(rebaseProposal("a\nb", "A\nb", "a\nB\n").text).toBe("A\nB\n");
  expect(rebaseProposal("a\nb", "A\nb", "a\nB").text).toBe("A\nB");
});

it("handles edit ranges beyond the current base", () => {
  expect(
    articlesTouched(
      ["## Article I", "text"],
      [
        [1, 9, []],
        [8, 9, []],
      ],
    ),
  ).toEqual([{ article: "I", section: "" }]);
});

it("articleToken and shortCite handle articles, numbered rules and bare headings", () => {
  expect(articleToken("## Article VII – Executive Committee")).toBe("VII");
  expect(articleToken("## Rule 8 – Voting")).toBe("Rule 8");
  expect(articleToken("## Preamble")).toBe("Preamble");
  expect(articleToken("## ARTICLE TWENTY-ONE. DUES")).toBe("ARTICLE TWENTY-ONE");
  expect(articleToken("## ARTICLE ONE National Convention")).toBe("ARTICLE ONE");
  expect(articleToken("## Article Twenty-One – Dues")).toBe("Twenty-One");
  for (const name of ["One Member, One Vote", "The Ten Principles", "Part One-Time Fees"]) expect(articleToken(`## ${name}`)).toBe(name);
  expect(shortCite({ article: "I", section: "Section One. Name" })).toBe("Art. I Section One");
  expect(formalCite({ article: "I", section: "SECTION TWO – Name" })).toBe("Article I, Section TWO");
  expect(shortCite({ article: "I", section: "The Ten Principles" })).toBe("Art. I, “The Ten Principles”");
  expect(shortCite({ article: articleToken("## Article One – Name"), section: "Sec. 2. Dues" })).toBe("Art. One §2");
  expect(shortCite({ article: "VII", section: "Sec. 4" })).toBe("Art. VII §4");
  expect(shortCite({ article: "Rule 8", section: "1" })).toBe("Rule 8 §1");
  expect(shortCite({ article: "VII", section: "" })).toBe("Art. VII");
  expect(shortCite({ article: "VII", section: "Sec. 5. Meetings" })).toBe("Art. VII §5");
  expect(shortCite({ article: "VII", section: "Section 1" })).toBe("Art. VII §1");
  expect(shortCite({ article: "15", section: "Sec. 1. Scope" })).toBe("Art. 15 §1");
  expect(shortCite({ article: "VII", section: "Quorum – how many" })).toBe("Art. VII, “Quorum”");
  expect(shortCite({ article: "VII", section: "Secretary" })).toBe("Art. VII, “Secretary”");
  expect(shortCite({ article: "VII", section: "Second Vice-Chair" })).toBe("Art. VII, “Second Vice-Chair”");
  expect(shortCite({ article: "VII", section: "Officers and Duties" })).toBe("Art. VII, “Officers and Duties”");
  expect(shortCite({ article: "VII", section: "Section 1: Name" })).toBe("Art. VII §1");
  expect(shortCite({ article: "VII", section: "Section 12(a) Votes" })).toBe("Art. VII §12(a)");
  expect(shortCite({ article: "VII", section: "4.1 Quorum" })).toBe("Art. VII §4.1");
});

it("a Plank document is cited as a plank, never as a section (trap 7)", () => {
  expect(formalCite({ article: "II", section: "Plank 3 Housing" })).toBe("Article II, Plank 3");
  expect(shortCite({ article: "II", section: "Plank 3 Housing" })).toBe("Art. II Plank 3");
  expect(shortCite({ article: "II", section: "Plank 1.1 First" })).toBe("Art. II Plank 1.1");
});

it("a heading with no label word takes the document's own word for a ### heading", () => {
  const base = ["## Section 1 – Housing", "", "### 3. Rent", "text"];
  const [t] = articlesTouched(base, [[3, 4, ["new"]]], "Plank");
  expect(formalCite(t!)).toBe("Section 1, Plank 3");
  expect(shortCite(t!)).toBe("Section 1 Plank 3");
  expect(formalCite(articlesTouched(base, [[3, 4, ["new"]]])[0]!)).toBe("Section 1, Section 3");
  expect(subUnitOf({ level1: "Section", level2: "Plank" } as DocStructure)).toBe("Plank");
  expect(subUnitOf("bylaws")).toBeUndefined();
  expect(formalCite(articlesTouched(base, [[3, 4, ["new"]]], "section")[0]!)).toBe("Section 1, Section 3");
});

it("formalCite names Article and Section the way a notice does (RONR 57:14)", () => {
  expect(formalCite({ article: "VII", section: "Sec. 5. Meetings" })).toBe("Article VII, Section 5");
  expect(formalCite({ article: "Rule 8", section: "1: Name" })).toBe("Rule 8, Section 1");
  expect(formalCite({ article: "VII", section: "" })).toBe("Article VII");
  expect(formalCite({ article: "VII", section: "Secretary" })).toBe("Article VII, “Secretary”");
});

describe("mergeDocument, orderIds and isSwappable rebuild combineSet", () => {
  const set = loadSnapshotTest().sets.find((s) => s.id === "birthday-party")!;
  it("orderIds exchanges the pair's positions and ignores a pair that is not both selected", () => {
    expect(orderIds(["2", "7", "9"], ["2", "9"])).toEqual(["9", "7", "2"]);
    expect(orderIds(["2", "7", "9"], ["2", "5"])).toEqual(["2", "7", "9"]);
    expect(orderIds(["2", "7"])).toEqual(["2", "7"]);
  });
  for (const order of [undefined, ["2", "9"] as [string, string]]) {
    it(`combineSet equals the pieces (order ${order ? order.join(">") : "none"})`, () => {
      const ids = ["2", "7", "9"];
      const got = combineSet(set, ids, order);
      const ordered = orderIds(ids, order);
      const merged = mergeDocument(set, "bylaws", ordered);
      expect(got.perDoc.bylaws).toEqual(merged);
      expect(got.orderSwaps).toEqual(
        merged.soft.map((s) => ({ doc: "bylaws", a: s.a, b: s.b, swappable: isSwappable(set, "bylaws", ordered, s, merged.segments) })),
      );
    });
  }
  it("2 + 9 is a soft tie that selection order cannot break (plain text before a heading)", () => {
    const merged = mergeDocument(set, "bylaws", ["2", "9"]);
    expect(merged.soft).toHaveLength(1);
    expect(isSwappable(set, "bylaws", ["2", "9"], merged.soft[0]!, merged.segments)).toBe(false);
  });
});

it("names every composition source and distinguishes conflict reasons", () => {
  expect(composedText(["4.0", "4.2"])).toBe("Combined from #4.0 and #4.2. Check the sentence reads as intended.");
  expect(composedText(["A", "B", "C"])).toBe("Combined from #A, #B and #C. Check the sentence reads as intended.");
  expect(conflictText("overlap")).toBe("These proposals change the same words");
  expect(conflictText("adjacent")).toBe("These proposals change touching words, with no unchanged word between them");
  expect(conflictText("overlap", ["#2", "#5"])).toBe("#2 and #5 change the same words");
  expect(conflictText("lines", ["#2", "#5"])).toBe("#2 and #5: one adds, removes or splits a sentence that another changes");
  expect(conflictText("lines")).toBe("One proposal adds, removes or splits a sentence that another changes");
  expect(conflictText("same-sentence")).toBe("These proposals change the same sentence");
  expect(conflictText("ambiguous", ["#4.2", "#4.3"])).toBe("#4.2 and #4.3 change wording that occurs more than once");
});

it("projects the same adopted provision and warns about its citation under each selection", async () => {
  const { default: fixture } = await import("../../fixtures/structural-numbering.json");
  const set = loadSnapshotTest().sets.find((s) => s.id === "birthday-party")!;
  set.documents[0]!.base.text = fixture.base.join("\n");
  set.proposals = Object.entries(fixture.edits).map(
    ([id, edits]) => ({ ...set.proposals[0]!, id, edits: { bylaws: edits } }) as unknown as SnapProposal,
  );
  const original = JSON.stringify(set);
  const withA = combineSet(set, ["A", "B"]);
  expect(withA.numbering.bylaws!.cleanLines?.slice(5, 7)).toEqual(["### Sec. 5. Eligibility", "All residents qualify."]);
  expect(withA.citations[0]).toMatchObject({
    sourceDoc: "bylaws",
    sourceLine: 2,
    targetDoc: "bylaws",
    targetLine: 3,
    from: "§4",
    to: "§5",
  });
  const alone = combineSet(set, ["B"]);
  expect(alone.numbering.bylaws!.cleanLines?.slice(3, 5)).toEqual(["### Sec. 4. Eligibility", "All residents qualify."]);
  expect(alone.citations).toEqual([]);
  expect(combineSet(set, ["E"]).citations[0]).toMatchObject({ targetLine: 3, to: null });
  expect(JSON.stringify(set)).toBe(original);
});

it("still reports a deleted citation target while a conflict elsewhere pauses the renumbering check", async () => {
  const { default: fixture } = await import("../../fixtures/structural-numbering.json");
  const set = loadSnapshotTest().sets.find((s) => s.id === "birthday-party")!;
  set.documents[0]!.base.text = fixture.base.join("\n");
  const p = set.proposals[0]!;
  const edits = { ...fixture.edits, H: [[6, 7, ["Dues are monthly."]]], J: [[6, 7, ["Dues are weekly."]]] };
  set.proposals = Object.entries(edits).map(([id, e]) => ({ ...p, id, edits: { bylaws: e } }) as unknown as SnapProposal);
  const withConflict = combineSet(set, ["E", "H", "J"]);
  expect(Object.values(withConflict.numbering).some((n) => n.cleanLines === null)).toBe(true); // the renumbering check is paused
  expect(withConflict.citations).toEqual([expect.objectContaining({ sourceLine: 2, targetLine: 3, to: null })]);
  // A renumbering is not claimed while the conflict hides what it does.
  expect(combineSet(set, ["A", "H", "J"]).citations).toEqual([]);
});

it("reports a deleted citation target that every side of a conflict removes", async () => {
  const { default: fixture } = await import("../../fixtures/structural-numbering.json");
  const set = loadSnapshotTest().sets.find((s) => s.id === "birthday-party")!;
  set.documents[0]!.base.text = fixture.base.join("\n");
  const p = set.proposals[0]!;
  // H and J both rewrite lines 3-4 (the cited heading and its body) as plain text: whichever wins, the heading is gone.
  const edits = { H: [[3, 5, ["Cut by H."]]], J: [[3, 5, ["Cut by J."]]] };
  set.proposals = Object.entries(edits).map(([id, e]) => ({ ...p, id, edits: { bylaws: e } }) as unknown as SnapProposal);
  const combined = combineSet(set, ["H", "J"]);
  expect(Object.values(combined.numbering).some((n) => n.cleanLines === null)).toBe(true);
  expect(combined.citations).toEqual([expect.objectContaining({ sourceLine: 2, targetLine: 3, to: null })]);
});

it("warns when an article number in a cross-document section citation changes", () => {
  const set = loadSnapshotTest().sets.find((s) => s.id === "lp-national")!;
  const target = set.documents.find((d) => d.id === "bylaws")!;
  const source = set.documents.find((d) => d.id !== "bylaws")!;
  const title = set.config.documents.find((d) => d.id === target.id)!.title;
  target.base.text = "## Article 15 – First\n### Section 1\nFirst wording.\n## Article 16 – Second\n### Section 1\nSecond wording.";
  source.base.text = `## Rule 8\nSee Article 16, Section 1 of the ${title}.`;
  set.proposals = [
    {
      ...set.proposals[0]!,
      id: "A",
      edits: { [target.id]: [[3, 3, ["## New article", "New wording."]]] },
    },
  ];
  expect(combineSet(set, ["A"]).citations).toEqual([
    {
      sourceDoc: source.id,
      sourceLine: 1,
      targetDoc: target.id,
      targetLine: 4,
      from: "Article 16 §1",
      to: "Article 17 §1",
    },
  ]);
});

it("warns for every number in a plural citation list", () => {
  const set = loadSnapshotTest().sets.find((s) => s.id === "lp-national")!;
  const target = set.documents.find((d) => d.id === "bylaws")!;
  const source = set.documents.find((d) => d.id !== "bylaws")!;
  const title = set.config.documents.find((d) => d.id === target.id)!.title;
  target.base.text = "## Article II – A\n## Article III – B\n## Article IV – C\n## Article V – D";
  source.base.text = `## Rule 8\nSee Articles II, III, and V of the ${title}.`;
  set.proposals = [{ ...set.proposals[0]!, id: "A", edits: { [target.id]: [[1, 1, ["## New article", "New wording."]]] } }];
  expect(combineSet(set, ["A"]).citations.map((w) => [w.from, w.to])).toEqual([
    ["Article III", "Article IV"],
    ["Article V", "Article VI"],
  ]);
});

it("warns about a citation of an article whose number is a word, in words or figures", () => {
  const set = loadSnapshotTest().sets.find((s) => s.id === "lp-national")!;
  const target = set.documents.find((d) => d.id === "bylaws")!;
  const source = set.documents.find((d) => d.id !== "bylaws")!;
  const title = set.config.documents.find((d) => d.id === target.id)!.title;
  target.base.text = "## ARTICLE ONE. A\n## ARTICLE TWO. B\n### Section 1\n## ARTICLE THREE. C";
  source.base.text = `## Rule 8\nSee Article Two of the ${title}.\nSee Article 2, Section 1 of the ${title}.\nSee Articles One and Three of the ${title}.`;
  set.proposals = [{ ...set.proposals[0]!, id: "A", edits: { [target.id]: [[0, 1, []]] } }];
  expect(combineSet(set, ["A"]).citations.map((w) => [w.from, w.to])).toEqual([
    ["ARTICLE TWO.", "ARTICLE ONE."],
    ["ARTICLE TWO. §1", "ARTICLE ONE. §1"],
    ["ARTICLE ONE.", null],
    ["ARTICLE THREE.", "ARTICLE TWO."],
  ]);
});

it("resolves plural section and rule lists, §§, and the article they sit under", () => {
  const set = loadSnapshotTest().sets.find((s) => s.id === "lp-national")!;
  const target = set.documents.find((d) => d.id === "bylaws")!;
  const source = set.documents.find((d) => d.id !== "bylaws")!;
  const title = set.config.documents.find((d) => d.id === target.id)!.title;
  target.base.text = "## Article 1 – A\n### Section 1\nx\n### Section 2\ny\n## Article 2 – B\n### Section 1\nz\n### Section 2\nw";
  source.base.text = `## Rule 8\nSee Article 2, Sections 1 and 2 of the ${title}, §§ 1, 2 of the ${title}, and Sections 1, i.e. one.`;
  set.proposals = [{ ...set.proposals[0]!, id: "A", edits: { [target.id]: [[6, 6, ["### Registration", "New."]]] } }];
  const froms = combineSet(set, ["A"]).citations.map((w) => w.from);
  expect(froms).toContain("Article 2 §1");
  expect(froms).toContain("Article 2 §2");
});

describe("a section cited before the article it belongs to", () => {
  // Article III has sections of its own with the same numbers: a citation of Article II's must not land on them.
  const cited = (citation: string, edits: Edit[]) => {
    const set = loadSnapshotTest().sets.find((s) => s.id === "lp-national")!;
    const doc = set.documents.find((d) => d.id === "bylaws")!;
    const title = set.config.documents.find((d) => d.id === doc.id)!.title;
    const sections = ["### Section 1", "a", "### Section 2", "b", "### Section 3", "c", "### Section 4", "d"];
    doc.base.text = [
      "## Article I",
      "x",
      "## Article II",
      ...sections,
      "## Article III",
      ...sections,
      `${citation.replace("TITLE", title)}`,
    ].join("\n");
    set.proposals = [{ ...set.proposals[0]!, id: "A", edits: { bylaws: edits } }];
    return combineSet(set, ["A"]).citations.map((w) => [w.targetLine, w.from, w.to]);
  };
  const inTwo: Edit[] = [[3, 3, ["### Registration", "New."]]];
  const inThree: Edit[] = [[12, 12, ["### Registration", "New."]]];
  const newArticle: Edit[] = [[2, 2, ["## Notices", "New."]]];
  const two = [5, "Article II §2", "Article II §3"];

  it.each([
    "See Section 2 of Article II.",
    "See § 2 of Art. II.",
    "See Section 2(a) of Article II.",
    "See Section 2(a)(1), of Article II.",
    "See Section 2 of Article II of the TITLE.",
  ])("%s", (citation) => {
    expect(cited(citation, inTwo)).toEqual([two]);
    expect(cited(citation, inThree)).toEqual([]);
    // The article is part of the section's citation, not a second one of the whole article.
    expect(cited(citation, newArticle)).toEqual([[5, "Article II §2", "Article III §2"]]);
  });

  it.each(["See Sections 2 and 4 of Article II.", "See Sections 2 and 4(b) of Article II.", "See Article II, Sections 2 through 4."])(
    "%s",
    (citation) => {
      expect(cited(citation, inTwo)).toEqual([two, [9, "Article II §4", "Article II §5"]]);
      expect(cited(citation, inThree)).toEqual([]);
      expect(cited(citation, newArticle)).toEqual([
        [5, "Article II §2", "Article III §2"],
        [9, "Article II §4", "Article III §4"],
      ]);
    },
  );

  it("gives each section of a run its own article", () => {
    const run = "See Section 2 of Article II, Section 3 of Article III.";
    expect(cited(run, inTwo)).toEqual([two]);
    expect(cited(run, inThree)).toEqual([[16, "Article III §3", "Article III §4"]]);
    expect(cited("See Section 3 of Article III, Sections 2 and 4 of Article II.", inThree)).toEqual([
      [16, "Article III §3", "Article III §4"],
    ]);
    expect(cited("See Sections 2 and 4 of Article II, Section 3 of Article III.", inThree)).toEqual([
      [16, "Article III §3", "Article III §4"],
    ]);
  });

  it("gives each list of a run its own article", () => {
    const run = "See Sections 2 and 4 of Article II, Sections 3 and 4 of Article III.";
    expect(cited(run, inTwo)).toEqual([two, [9, "Article II §4", "Article II §5"]]);
    expect(cited(run, inThree)).toEqual([
      [16, "Article III §3", "Article III §4"],
      [18, "Article III §4", "Article III §5"],
    ]);
    // With no article of its own the list is the citing article's, as a single section is.
    expect(cited("See Section 2 of Article II, Sections 3 and 4.", inThree)).toEqual([
      [16, "§3", "§4"],
      [18, "§4", "§5"],
    ]);
    expect(cited("See Section 2 of Article II, Section 3.", inThree)).toEqual([[16, "§3", "§4"]]);
  });

  it("reads the document named after a subsection or a list", () => {
    const set = loadSnapshotTest().sets.find((s) => s.id === "lp-national")!;
    const target = set.documents.find((d) => d.id === "bylaws")!;
    const source = set.documents.find((d) => d.id !== "bylaws")!;
    const title = set.config.documents.find((d) => d.id === target.id)!.title;
    target.base.text = "## Article II\n### Section 1\nx\n### Section 2\ny\n### Section 3\nz";
    set.proposals = [{ ...set.proposals[0]!, id: "A", edits: { bylaws: [[1, 1, ["### Registration", "New."]]] } }];
    for (const citation of [
      "Article II, Section 2(a)",
      "Section 2(a) of Article II",
      "Sections 2 and 3(b) of Article II",
      "Article II, Sections 2 and 3(b)",
    ]) {
      source.base.text = `## Article II\n### Section 2\nSee ${citation} of the ${title}.`;
      expect(combineSet(set, ["A"]).citations[0]).toMatchObject({ targetDoc: "bylaws", targetLine: 3, to: "Article II §3" });
    }
  });

  it("reads the article beside a list that holds no number", () => {
    expect(cited("See Sections i and ii of Article II.", newArticle)).toEqual([[2, "Article II", "Article III"]]);
  });

  it("reads a rule's section", () => {
    const set = loadSnapshotTest().sets.find((s) => s.id === "lp-national")!;
    const doc = set.documents.find((d) => d.id === "bylaws")!;
    doc.base.text = "## Rule 5\n### Section 1\nx\n## Rule 6\n### Section 1\nSee Section 1(a) of Rule 5.";
    set.proposals = [{ ...set.proposals[0]!, id: "A", edits: { bylaws: [[1, 1, ["### New", "New."]]] } }];
    expect(combineSet(set, ["A"]).citations.map((w) => [w.targetLine, w.from])).toEqual([[1, "Rule 5 §1"]]);
  });

  it("reads a long hostile line quickly", () => {
    const began = performance.now();
    cited(`${"1.".repeat(4000)}1 ${"Sections 1 and 2 ".repeat(500)}`, inTwo);
    expect(performance.now() - began).toBeLessThan(1000);
  });

  it("still reads a section with no article, or of this article, as the citing article's own", () => {
    for (const citation of ["See Section 2.", "See Section 2 of this Article."])
      expect(cited(citation, inThree)).toEqual([[14, "§2", "§3"]]);
  });

  it("survives on an edited line that keeps the citation, in either order", () => {
    const citation = "See Section 2 of Article II.";
    for (const line of ["Please see Section 2 of Article II.", "Please see Article II, Section 2.", "Please see Art. II, § 2."])
      expect(cited(citation, [...inTwo, [20, 21, [line]]])).toEqual([two]);
    expect(cited(citation, [...inTwo, [20, 21, ["Please see Section 2 of Article III."]]])).toEqual([]);
    // Two spellings of one citation: kept together both stand; where one goes, which one stayed is not known.
    const twice = "See Section 2 of Article II and Article II, Section 2.";
    expect(cited(twice, [...inTwo, [20, 21, [`Please ${twice}`]]])).toEqual([two]);
    expect(cited(twice, [...inTwo, [20, 21, ["Please see Section 2 of Article II."]]])).toEqual([]);
    expect(cited("See Sections 2 and 4 of Article II.", [...inTwo, [20, 21, ["Please see Sections 2 and 4 of Article II."]]])).toHaveLength(
      2,
    );
  });
});

it("keeps an adopted citation on review when a multiline edit retains it", async () => {
  const { default: fixture } = await import("../../fixtures/structural-numbering.json");
  const set = loadSnapshotTest().sets.find((s) => s.id === "birthday-party")!;
  const base = [...fixture.base];
  base.splice(3, 0, "Another sentence.");
  set.documents[0]!.base.text = base.join("\n");
  const p = set.proposals[0]!;
  set.proposals = [
    { ...p, id: "A", edits: { bylaws: [[4, 4, ["### Registration", "Register annually."]]] } },
    { ...p, id: "B", edits: { bylaws: [[2, 4, ["Review the process. See Sec. 4.", "Updated sentence."]]] } },
  ];
  expect(combineSet(set, ["A", "B"]).citations[0]).toMatchObject({ sourceLine: 2, targetLine: 4, to: "§5" });
});

describe("ruleScope", () => {
  const base = ["Opening.", "## Article VII – Board", "a", "## Article XVIII – Amendment", "b"];
  const set = {
    config: { documents: [{ id: "d", amendment_rules: [{ label: "Exceptional", articles: ["XVIII"] }] }] },
  } as unknown as SetSnapshot;
  it("lists touched articles in document order, and only the triggering ones under an exceptional rule", () => {
    expect(
      ruleScope(set, "other", base, [
        [4, 5, ["B"]],
        [2, 3, ["A"]],
      ]),
    ).toEqual(["Art. VII", "Art. XVIII"]);
    expect(
      ruleScope(set, "d", base, [
        [4, 5, ["B"]],
        [2, 3, ["A"]],
      ]),
    ).toEqual(["Art. XVIII"]);
  });
  it("names an edit before the first article", () => {
    expect(ruleScope(set, "d", base, [[0, 1, ["O"]]])).toEqual(["the opening text"]);
  });
});

it("a strike starting at the blank line above a section names only the section it removes", () => {
  const base = ["## Article IV", "### Sec. 3. Sustaining", "Text.", "", "### Sec. 4. Emeritus", "Text."];
  expect(articlesTouched(base, [[3, 6, []]]).map((t) => t.section)).toEqual(["Sec. 4. Emeritus"]);
});

it("cites a heading with no number by its title, saying when the edit adds it (B4)", () => {
  const base = ["## Article III – Money", "", "### Refunds", "Text."];
  const added = (unit?: string) => articlesTouched(base, [[4, 4, ["", "### Parcels left by the mailboxes", "Text."]]], unit)[0]!;
  expect(shortCite(added())).toBe("Art. III, new section “Parcels left by the mailboxes”");
  expect(shortCite(added("Rule"))).toBe("Art. III, new rule “Parcels left by the mailboxes”");
  expect(shortCite(articlesTouched(base, [[3, 4, ["New."]]])[0]!)).toBe("Art. III, “Refunds”");
});
