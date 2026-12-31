import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Edit } from "../merge/merge";
import type { SetSnapshot, SnapProposal, Snapshot } from "../snapshot";
import { adoptedRange, lineageOf, mergeIdsFor, NO_SOURCES, offersFor, struckRange, targetRange, touchesRange } from "./workbench";
import { combineSet, isSwappable, mergeDocument } from "../compute";
import { splitlines, type MergeResult } from "../merge/merge";
import { effectiveText } from "./draft";
import { acceptSeeds } from "./selection";
import { spliceRange } from "./split";
import {
  comparePassage,
  conflictStates,
  conflictWords,
  LOCAL,
  overlappingSpans,
  overTarget,
  passageView,
  sameWording,
  type PassageView,
} from "./workbench";

const national = (): SetSnapshot =>
  (JSON.parse(readFileSync(fileURLToPath(new URL("../../public/data/snapshot.json", import.meta.url)), "utf-8")) as Snapshot).sets.find(
    (s) => s.id === "lp-national",
  )!;
const birthdayParty = (): SetSnapshot =>
  (JSON.parse(readFileSync(fileURLToPath(new URL("../../public/data/snapshot.json", import.meta.url)), "utf-8")) as Snapshot).sets.find(
    (s) => s.id === "birthday-party",
  )!;
const fake = (id: string, edits: Edit[], more: Partial<SnapProposal> = {}): SnapProposal =>
  ({
    id,
    number: 1,
    title: id,
    state: "open",
    status: "discussing",
    depth: 0,
    edits: { bylaws: edits },
    alternatives: [],
    blanks: {},
    ...more,
  }) as unknown as SnapProposal;
const setOf = (proposals: SnapProposal[]): SetSnapshot =>
  ({ id: "s", config: {}, editions: [], proposals, documents: [{ id: "bylaws", base: { sha: "x", text: "" } }] }) as unknown as SetSnapshot;

describe("accepting an amendment into its parent", () => {
  const text = "# T\n\n## 1. A\n\nOne.\nTwo.\n\nThree.\nFour.\n\n## 2. B\n\nFive.\n";
  const lines = splitlines(text);
  const opened = (amendment: Edit[]) => {
    const parent = fake("1", [[4, 5, ["One new."]]]);
    const child = fake("1.a", amendment, { parentId: "1", depth: 1, number: 2 });
    const set = {
      ...setOf([parent, child]),
      config: { documents: [{ id: "bylaws" }] },
      documents: [{ id: "bylaws", base: { sha: "x", text } }],
    } as unknown as SetSnapshot;
    const ids = mergeIdsFor(set, parent, { ids: ["1.a"], blanks: {} });
    const target = splitlines(effectiveText(set, parent, "bylaws"));
    const seeds = acceptSeeds(set, parent, child);
    // Bottom up, as the editor builds what it saves from the untouched fields.
    const built = [...seeds].reverse().reduce((into, { start, end, text: typed }) => {
      const v = passageView({
        docId: "bylaws",
        base: lines,
        target,
        targetEdits: parent.edits["bylaws"]!,
        range: [start, end],
        merged: combineSet(set, ids).perDoc["bylaws"]!,
        lineage: lineageOf(set, parent),
        choices: {},
        picks: {},
        blanks: {},
      });
      return typed === undefined ? spliceRange(into, v.targetSpan[0], v.targetSpan[1], v.wording) : spliceRange(into, start, end, typed);
    }, target);
    const said = (l: string[]) => l.filter((x) => x.trim());
    return { built: said(built), wanted: said(splitlines(effectiveText(set, child, "bylaws"))) };
  };
  it.each<[string, Edit[]]>([
    ["the parent's own sentence reworded", [[4, 5, ["One newer."]]]],
    [
      "a paragraph the parent leaves alone",
      [
        [4, 5, ["One new."]],
        [8, 9, ["Four new."]],
      ],
    ],
    [
      "a sentence added",
      [
        [4, 5, ["One new."]],
        [9, 9, ["And more."]],
      ],
    ],
    [
      "a sentence struck",
      [
        [4, 5, ["One new."]],
        [7, 8, []],
      ],
    ],
    [
      "a section added between two",
      [
        [4, 5, ["One new."]],
        [10, 10, ["### 1.1 C", "", "New.", ""]],
      ],
    ],
    [
      "a section added at the end",
      [
        [4, 5, ["One new."]],
        [13, 13, ["", "### 2.1 C", "", "New."]],
      ],
    ],
  ])("starts the editor on the amendment's wording: %s", (_, edits) => {
    const { built, wanted } = opened(edits);
    expect(built).toEqual(wanted);
  });
});

describe("touchesRange", () => {
  it("an insertion touches either edge of the range", () => {
    expect(touchesRange([3, 3, ["x"]], [3, 5])).toBe(true);
    expect(touchesRange([3, 3, ["x"]], [1, 3])).toBe(true);
  });
  it("an insertion that starts with a heading is only inside, never at an edge", () => {
    const section: Edit = [3, 3, ["", "### S", "", "t"]];
    expect(touchesRange(section, [3, 5])).toBe(false);
    expect(touchesRange(section, [1, 3])).toBe(false);
    expect(touchesRange(section, [2, 5])).toBe(true);
  });
  it("a replacement touches only when the replaced lines overlap", () => {
    expect(touchesRange([5, 6, ["y"]], [3, 5])).toBe(false);
    expect(touchesRange([4, 6, ["y"]], [3, 5])).toBe(true);
  });
});

describe("struckRange", () => {
  const adopted = ["# T", "", "One.", "Two.", "", "Three.", "Four.", ""];
  it("is the adopted lines a strike took where the passage stands, and null where nothing was struck", () => {
    const whole: Edit[] = [[6, 8, []]];
    expect(struckRange(whole, [6, 6], adopted)).toEqual([6, 8]);
    expect(struckRange(whole, [2, 3], adopted)).toBeNull();
    // A sentence struck at the end of its paragraph: the rest of the paragraph comes with it.
    expect(struckRange([[5, 6, []]], [2, 5], adopted)).toEqual([2, 6]);
    expect(struckRange([[5, 6, ["changed"]]], [2, 6], adopted)).toBeNull();
  });
  it("leaves out another paragraph struck beside the passage, with a blank line between", () => {
    const paragraphs = ["One.", "", "Two.", "", "Three."];
    // "Two." and the blank after it: at the top edge of "Three.".
    expect(struckRange([[2, 4, []]], [2, 3], paragraphs)).toBeNull();
    // The blank and "Two.": at the bottom edge of "One.".
    expect(struckRange([[1, 3, []]], [0, 1], paragraphs)).toBeNull();
  });
});

describe("adoptedRange and targetRange", () => {
  const E: Edit[] = [
    [2, 4, ["a"]],
    [6, 6, ["b", "c"]],
    [8, 9, []],
  ];
  const cases: Array<["adopted" | "target", [number, number], [number, number]]> = [
    ["adopted", [2, 3], [2, 4]],
    ["target", [2, 4], [2, 3]],
    ["adopted", [5, 7], [6, 6]],
    ["target", [6, 6], [5, 7]],
    ["adopted", [3, 5], [4, 6]],
    ["target", [4, 6], [3, 7]],
    ["target", [8, 9], [9, 9]],
    ["adopted", [8, 10], [7, 10]],
    ["target", [7, 10], [8, 10]],
    ["adopted", [9, 11], [9, 11]],
    ["target", [9, 11], [9, 11]],
  ];
  for (const [fn, input, want] of cases) {
    it(`${fn === "adopted" ? "adoptedRange" : "targetRange"}(${input}) is ${want}`, () => {
      expect((fn === "adopted" ? adoptedRange : targetRange)(E, input)).toEqual(want);
    });
  }
  it("no edits is the identity", () => {
    expect(adoptedRange([], [4, 9])).toEqual([4, 9]);
    expect(targetRange([], [4, 9])).toEqual([4, 9]);
  });
});

describe("mergeIdsFor", () => {
  const A = fake("A", [[1, 2, ["a"]]]);
  const A1 = fake(
    "A.1",
    [
      [1, 2, ["a"]],
      [4, 5, ["z"]],
    ],
    { parentId: "A", depth: 1 },
  );
  const B = fake("B", [[7, 8, ["b"]]]);
  const C = fake("C", [], { behind: { onto: "adopted", result: "conflict" } });
  const set = setOf([A, A1, B, C]);
  it("keeps the given order with no target, and puts the target in proposal order", () => {
    expect(mergeIdsFor(set, undefined, { ...NO_SOURCES, ids: ["B", "A"] })).toEqual(["B", "A"]);
    expect(mergeIdsFor(set, A, { ...NO_SOURCES, ids: ["B"] })).toEqual(["A", "B"]);
    expect(mergeIdsFor(set, A, NO_SOURCES)).toEqual(["A"]);
  });
  it("a selected descendant stands in for its ancestor", () => {
    expect(mergeIdsFor(set, undefined, { ...NO_SOURCES, ids: ["A", "A.1"] })).toEqual(["A.1"]);
    expect(mergeIdsFor(set, A, { ...NO_SOURCES, ids: ["A.1"] })).toEqual(["A.1"]);
  });
  it("a proposal behind with a conflict is never merged, and the order swaps a pair", () => {
    expect(mergeIdsFor(set, undefined, { ...NO_SOURCES, ids: ["C", "B"] })).toEqual(["B"]);
    expect(mergeIdsFor(set, A, { ...NO_SOURCES, ids: ["B"], order: ["B", "A"] })).toEqual(["B", "A"]);
  });
  it("lineageOf is the target and its ancestors", () => {
    expect([...lineageOf(set, A1)].sort()).toEqual(["A", "A.1"]);
    expect([...lineageOf(set, undefined)]).toEqual([]);
  });
});

describe("offersFor on the birthday-party fixture", () => {
  const set = birthdayParty();
  const ids = (o: ReturnType<typeof offersFor>) => o.map((x) => x.id);
  it("offers every proposal that changes Article XI's paragraph, all selectable", () => {
    const offers = offersFor(set, undefined, [{ docId: "bylaws", range: [244, 249] }], NO_SOURCES);
    expect(ids(offers)).toEqual(["3", "4.0", "4.1", "4.2", "4.3", "4.4", "6", "3a"]);
    expect(offers.every((o) => o.state === "selectable")).toBe(true);
  });
  it("an insertion of a new section next to the paragraph is not one of its changes", () => {
    const got = ids(offersFor(set, undefined, [{ docId: "bylaws", range: [152, 156] }], NO_SOURCES));
    expect(got).toContain("2");
    expect(got).toContain("7");
    expect(got).not.toContain("9");
  });
  it("the target is included, via itself, and the rest stay selectable", () => {
    const target = set.proposals.find((p) => p.id === "4.2")!;
    const offers = offersFor(set, target, [{ docId: "bylaws", range: [244, 249] }], NO_SOURCES);
    expect(offers.find((o) => o.id === "4.2")).toEqual({ id: "4.2", state: "included", via: "4.2" });
    expect(offers.find((o) => o.id === "4.0")!.state).toBe("selectable");
  });
  it("a withdrawn proposal and a proposal behind with a conflict", () => {
    const s = setOf([
      fake("W", [[1, 2, ["w"]]], { state: "withdrawn" }),
      fake("K", [[1, 2, ["k"]]], { behind: { onto: "adopted", result: "conflict" } }),
      fake("O", [[1, 2, ["o"]]]),
    ]);
    expect(offersFor(s, undefined, [{ docId: "bylaws", range: [0, 3] }], NO_SOURCES)).toEqual([
      { id: "K", state: "left-out" },
      { id: "O", state: "selectable" },
    ]);
  });
  it("an unselected ancestor of a selected source is included via that source", () => {
    const A = fake("A", [[1, 2, ["a"]]]);
    const A1 = fake(
      "A.1",
      [
        [1, 2, ["a"]],
        [4, 5, ["z"]],
      ],
      { parentId: "A", depth: 1 },
    );
    expect(offersFor(setOf([A, A1]), undefined, [{ docId: "bylaws", range: [0, 6] }], { ...NO_SOURCES, ids: ["A.1"] })).toEqual([
      { id: "A", state: "included", via: "A.1" },
      { id: "A.1", state: "selectable" },
    ]);
  });
});

// ---- passageView (Task 2) ----
const textOf = (n: number) => Array.from({ length: n }, (_, i) => `l${i}`).join("\n");
const docSet = (n: number, proposals: SnapProposal[]): SetSnapshot =>
  ({
    id: "s",
    config: { documents: [{ id: "bylaws", title: "Bylaws" }] },
    editions: [],
    proposals,
    documents: [{ id: "bylaws", base: { sha: "x", text: textOf(n) } }],
  }) as unknown as SetSnapshot;

type Opt = {
  set: SetSnapshot;
  ids: string[];
  range: [number, number];
  target?: SnapProposal;
  choices?: Record<string, string>;
  picks?: Record<string, Record<string, string>>;
  order?: [string, string];
};
function view(o: Opt): { v: PassageView; merged: MergeResult } {
  const doc = o.set.documents.find((d) => d.id === "bylaws")!;
  const targetEdits = o.target?.edits["bylaws"] ?? [];
  const merged = mergeDocument(o.set, "bylaws", mergeIdsFor(o.set, o.target, { ids: o.ids, blanks: o.picks ?? {}, order: o.order }));
  const blanks = Object.fromEntries(o.set.proposals.map((p) => [p.id, p.blanks]));
  const v = passageView({
    docId: "bylaws",
    base: splitlines(doc.base.text),
    target: splitlines(o.target ? effectiveText(o.set, o.target, "bylaws") : doc.base.text),
    targetEdits,
    range: o.range,
    merged,
    lineage: lineageOf(o.set, o.target),
    choices: o.choices ?? {},
    picks: o.picks ?? {},
    blanks,
  });
  return { v, merged };
}

describe("passageView", () => {
  const set = birthdayParty();
  const art11 = (ids: string[], extra: Partial<Opt> = {}) => view({ set, ids, range: [244, 249], ...extra });

  it("agrees with Combined on composed wording and its sources", () => {
    const { v } = art11(["4.0", "4.2"]);
    expect(v.segments).toEqual(combineSet(set, ["4.0", "4.2"]).perDoc["bylaws"]!.segments);
    expect(v.conflicts).toEqual([]);
    expect(v.segments).toContainEqual(expect.objectContaining({ kind: "edit", composed: true, from: ["4.0", "4.2"] }));
    expect(v.wording).toContain(
      "Every member who was registered forty-five days prior to the convention and signs in may vote on nominations for every office.",
    );
  });

  it("fills composed blanks independently and identifies the source of an unpicked blank", () => {
    const base = "Send notice by mail to all members within thirty days.";
    const proposals = [
      fake("A", [[0, 1, [base.replace("mail", "[[X]]")]]], { blanks: { X: { label: "Delivery", candidates: ["email"] } } }),
      fake("B", [[0, 1, [base.replace("thirty", "[[X]]")]]], { blanks: { X: { label: "Days", candidates: ["45"] } } }),
    ];
    const fixture = docSet(1, proposals);
    fixture.documents[0]!.base.text = base;
    const { v } = view({ set: fixture, ids: ["A", "B"], range: [0, 1], picks: { A: { X: "email" } } });
    expect(v.wording).toBe("Send notice by email to all members within [[X]] days.");
    expect(v.borrowed).toEqual([{ owner: "B", name: "X", label: "Days" }]);
  });

  it("only the changes inside the span are kept; a section insertion at the edge is outside it", () => {
    const { v, merged } = view({ set, ids: ["2", "7", "9"], range: [152, 156] });
    expect(v.span).toEqual([152, 156]);
    expect(v.soft).toEqual([]);
    expect(v.segments.filter((s) => s.kind !== "base").map((s) => (s.kind === "edit" ? s.from : []))).toEqual([["7"], ["2"]]);
    expect(merged.soft).toHaveLength(1); // Combined still reports the tie; the passage does not
    expect(v.wording).not.toContain("Absences and Vacated Seats");
  });

  it("a choice applies to its own conflict only", () => {
    const { v } = art11(["4.2", "4.3"]);
    expect(v.conflicts).toHaveLength(1);
    expect(v.conflicts[0]!.sides.map((side) => side.id)).toEqual(["4.2", "4.3"]);
    expect(v.wording).toContain(splitlines(set.documents[0]!.base.text)[247]!);
    const key = v.conflicts[0]!.key;
    const chosen = art11(["4.2", "4.3"], { choices: { [key]: "4.2" } }).v;
    expect(chosen.conflicts[0]!.choice).toBe("4.2");
    expect(chosen.wording).toContain(set.proposals.find((p) => p.id === "4.2")!.edits["bylaws"]![1]![2][0]!);
    const kept = art11(["4.2", "4.3"], { choices: { [key]: "current" } }).v;
    expect(kept.wording).toContain(splitlines(set.documents[0]!.base.text)[247]!);
    // A third side joins: a different conflict, so the old choice is not applied to it.
    const P = fake("P", [[2, 3, ["p"]]]),
      Q = fake("Q", [[2, 3, ["q"]]]),
      R = fake("R", [[2, 3, ["r"]]]);
    const fs = docSet(6, [P, Q, R]);
    const two = view({ set: fs, ids: ["P", "Q"], range: [2, 3] }).v;
    const three = view({ set: fs, ids: ["P", "Q", "R"], range: [2, 3], choices: { [two.conflicts[0]!.key]: "P" } }).v;
    expect(three.conflicts[0]!.key).not.toBe(two.conflicts[0]!.key);
    expect(three.conflicts[0]!.choice).toBeUndefined();
  });

  it("a side revised in place under the same id and lines is a new conflict, so an earlier choice does not carry over", () => {
    const first = view({ set: docSet(6, [fake("P", [[2, 3, ["p one"]]]), fake("Q", [[2, 3, ["q"]]])]), ids: ["P", "Q"], range: [0, 6] }).v
      .conflicts[0]!;
    const revised = view({
      set: docSet(6, [fake("P", [[2, 3, ["p two"]]]), fake("Q", [[2, 3, ["q"]]])]),
      ids: ["P", "Q"],
      range: [0, 6],
      choices: { [first.key]: "P" },
    }).v.conflicts[0]!;
    expect(revised.key).not.toBe(first.key);
    expect(revised.choice).toBeUndefined();
  });

  it("the target is part of the merge: its side is the current wording and it alone does not contribute", () => {
    const t = set.proposals.find((p) => p.id === "4.2")!;
    const alone = view({ set, ids: [], range: [245, 246], target: t }).v;
    expect(alone.contributes).toBe(false);
    expect(alone.conflicts).toEqual([]);
    expect(alone.current).toBe(t.edits["bylaws"]![0]![2][0]);
    expect(alone.wording).toBe(alone.current);
    const withOther = view({ set, ids: ["4.3"], range: [247, 248], target: t }).v;
    expect(withOther.contributes).toBe(true);
    expect(withOther.conflicts[0]!.sides.map((s) => [s.id, s.current])).toEqual([
      ["4.2", true],
      ["4.3", false],
    ]);
    expect(withOther.wording).toBe(withOther.current);
  });

  it("the span grows over a change that crosses its edge, and maps back through the target", () => {
    const T = fake("T", [[2, 4, ["t"]]]),
      S = fake("S", [[3, 6, ["s"]]]);
    const { v } = view({ set: docSet(9, [T, S]), ids: ["S"], range: [2, 3], target: T });
    expect(v.span).toEqual([2, 6]);
    expect(v.targetSpan).toEqual([2, 5]);
    expect(v.conflicts[0]!.sides.map((s) => [s.id, s.current])).toEqual([
      ["T", true],
      ["S", false],
    ]);
    expect(v.conflicts[0]!.current).toEqual(["t", "l4", "l5"]);
  });

  it("a soft tie inside the span can be swapped; selection order sets the wording", () => {
    const P = fake("P", [[2, 2, ["p"]]]),
      Q = fake("Q", [[2, 2, ["q"]]]);
    const fs = docSet(4, [P, Q]);
    const first = view({ set: fs, ids: ["P", "Q"], range: [0, 2] });
    expect(first.v.soft).toHaveLength(1);
    expect(first.v.wording).toBe("l0 l1 p q");
    expect(isSwappable(fs, "bylaws", ["P", "Q"], first.v.soft[0]!, first.merged.segments)).toBe(true);
    expect(view({ set: fs, ids: ["P", "Q"], range: [0, 2], order: ["P", "Q"] }).v.wording).toBe("l0 l1 q p");
  });

  it("picks fill a borrowed blank; an unpicked one is listed; the target's own blank is never borrowed", () => {
    const label = "Registered members needed to nominate a member not registered with the Party";
    const none = art11(["4.1"]).v;
    expect(none.borrowed).toEqual([{ owner: "4.1", name: "X", label }]);
    expect(none.wording).toContain("[[X]]");
    const picked = art11(["4.1"], { picks: { "4.1": { X: "10" } } }).v;
    expect(picked.borrowed).toEqual([]);
    expect(picked.wording).toContain("no fewer than 10 registered members");
    const own = view({
      set,
      ids: [],
      range: [248, 250],
      target: set.proposals.find((p) => p.id === "4.1")!,
      picks: { "4.1": { X: "10" } },
    }).v;
    expect(own.borrowed).toEqual([]);
    expect(own.wording).toContain("[[X]]"); // the amendment's own wording keeps its marker
  });
});

describe("an insertion the merge slid over blank lines", () => {
  const text = "# Rules\n## Article\nFirst.\n\nSelected passage.\n\nLast.";
  const set = {
    id: "s",
    config: {},
    editions: [],
    proposals: [] as SnapProposal[],
    documents: [{ id: "bylaws", base: { sha: "x", text } }],
  } as unknown as SetSnapshot;
  it("is placed beside the paragraph it follows, with its blank line, not run into it", () => {
    const N = fake("N", [[4, 4, ["New paragraph.", ""]]]);
    const s = { ...set, proposals: [N] } as SetSnapshot;
    const { v, merged } = view({ set: s, ids: ["N"], range: [4, 5] });
    expect(merged.segments.find((x) => x.kind === "edit")!.base).toEqual([3, 3]); // the merge keeps it at the leftmost position
    expect(v.contributes).toBe(true);
    expect(v.wording).toBe("New paragraph.\n\nSelected passage.");
    expect(v.visible[0]).toBeLessThanOrEqual(3);
  });
  it("the target's own slid insertion reads exactly as the text it is written on", () => {
    const P = fake("P", [[4, 4, ["Parent insertion.", ""]]]);
    const s = { ...set, proposals: [P] } as SetSnapshot;
    const { v } = view({ set: s, ids: [], range: [4, 6], target: P });
    expect(v.current).toBe("Parent insertion."); // the blank line that sets it off is not wording
    expect(v.wording).toBe(v.current);
    expect(sameWording("\nParent insertion.", v.current)).toBe(true);
  });
  it("a selection that ends inside the target's own change keeps exactly its lines until a change grows it", () => {
    const P = fake("P", [[4, 4, ["Parent insertion.", ""]]]);
    const s = { ...set, proposals: [P] } as SetSnapshot;
    const { v } = view({ set: s, ids: [], range: [4, 5], target: P });
    expect(v.targetSpan).toEqual([4, 5]);
    expect(v.current).toBe("Parent insertion.");
  });
});

describe("conflictStates", () => {
  const P = fake("P", [[2, 3, ["p"]]]),
    Q = fake("Q", [[2, 3, ["q"]]]);
  const fs = docSet(8, [P, Q]);
  const { v } = view({ set: fs, ids: ["P", "Q"], range: [0, 6] });
  const key = v.conflicts[0]!.key;
  const target = splitlines(textOf(8));
  const typed = (text: string, span: [number, number] = [0, 6]) => ({ text, targetSpan: span });
  it("open until chosen or typed over", () => {
    expect(conflictStates(v, target)[key]).toBe("open");
    expect(conflictStates(v, target, typed("l0 l1 l2 l3 l4 l5"))[key]).toBe("open");
  });
  it("typing over the conflicting sentence reconciles it; typing elsewhere does not", () => {
    expect(conflictStates(v, target, typed("l0 l1 mine l3 l4 l5"))[key]).toBe("reworded");
    expect(conflictStates(v, target, typed("l0 l1 l2 l3 l4 changed"))[key]).toBe("open");
  });
  it("a sentence that appears twice in the passage: rewording the conflicting one counts, though the other copy is still there", () => {
    const dup = { ...fs, documents: [{ id: "bylaws", base: { sha: "x", text: "dup\nmid\ndup\nend" } }] } as unknown as SetSnapshot;
    const lines = splitlines("dup\nmid\ndup\nend");
    const w = view({ set: dup, ids: ["P", "Q"], range: [0, 4] }).v;
    const k = w.conflicts[0]!.key;
    expect(w.conflicts[0]!.current).toEqual(["dup"]);
    expect(conflictStates(w, lines, typed("dup mid dup end", [0, 4]))[k]).toBe("open");
    expect(conflictStates(w, lines, typed("dup mid mine end", [0, 4]))[k]).toBe("reworded");
  });
  it("a conflict with no current wording of its own is reconciled by a choice only", () => {
    const gone = fake("G", [[2, 3, []]]);
    const w = view({ set: docSet(8, [gone, Q]), ids: ["G", "Q"], range: [0, 6] }).v;
    expect(w.conflicts[0]!.current).toEqual(["l2"]); // nobody is the target: the current wording is the adopted line
    const empty = { ...w, conflicts: w.conflicts.map((c) => ({ ...c, current: [] })) };
    expect(conflictStates(empty, target, typed("anything"))[empty.conflicts[0]!.key]).toBe("open");
  });
  it("a chosen conflict is chosen, and one outside the typed span is outside", () => {
    const chosen = view({ set: fs, ids: ["P", "Q"], range: [0, 6], choices: { [key]: "P" } }).v;
    expect(conflictStates(chosen, target)[key]).toBe("chosen");
    expect(conflictStates(v, target, typed("l0 l1", [0, 2]))[key]).toBe("outside");
  });
});

describe("overlappingSpans", () => {
  it("names the pairs of passages whose spans overlap in one document", () => {
    expect(
      overlappingSpans([
        { key: 1, docId: "bylaws", span: [0, 4] },
        { key: 2, docId: "bylaws", span: [3, 6] },
        { key: 3, docId: "rules", span: [0, 9] },
        { key: 4, docId: "bylaws", span: [6, 8] },
      ]),
    ).toEqual([[1, 2]]);
  });
});

describe("scale", () => {
  it("a 60-page document, 200 proposals and 30 selected build every passage under 2 s", () => {
    const lines = Array.from({ length: 3000 }, (_, i) =>
      i % 300 === 0 ? `## Article ${i / 300}` : i % 30 === 0 ? `### Sec. ${i / 30}` : i % 5 === 0 ? "" : `Sentence ${i}.`,
    );
    const proposals = Array.from({ length: 200 }, (_, k) =>
      fake(`P${k}`, [[k < 20 ? 31 + (k % 4) : 15 * k + 1, k < 20 ? 32 + (k % 4) : 15 * k + 2, [`Changed by ${k}.`]]]),
    );
    const set = {
      id: "s",
      config: { documents: [{ id: "bylaws", title: "Bylaws" }] },
      editions: [],
      proposals,
      documents: [{ id: "bylaws", base: { sha: "x", text: lines.join("\n") } }],
    } as unknown as SetSnapshot;
    const ids = [...proposals.slice(0, 20), ...proposals.slice(100, 110)].map((p) => p.id);
    const t0 = performance.now();
    const merged = mergeDocument(set, "bylaws", mergeIdsFor(set, undefined, { ...NO_SOURCES, ids }));
    const offers = offersFor(set, undefined, [{ docId: "bylaws", range: [31, 35] }], { ...NO_SOURCES, ids });
    const v = passageView({
      docId: "bylaws",
      base: lines,
      target: lines,
      targetEdits: [],
      range: [31, 35],
      merged,
      lineage: new Set(),
      choices: {},
      picks: {},
      blanks: {},
    });
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(offers).toHaveLength(20);
    expect(v.conflicts.length).toBeGreaterThan(0);
  });
});

describe("conflictWords", () => {
  const c = {
    sides: [
      { id: "P", current: false },
      { id: "T", current: true },
    ],
  };
  it("says what is left to do, and says plainly when a conflict is not in the motion", () => {
    expect(conflictWords(c, "open")).toBe("Choose a version or reword it");
    expect(conflictWords(c, "outside")).toBe("Not in this proposal");
    expect(conflictWords(c, "reworded")).toBe("Reconciled in your wording");
    expect(conflictWords({ ...c, choice: "P" }, "chosen")).toBe("Reconciled here: #P’s wording");
    expect(conflictWords({ ...c, choice: "T" }, "chosen")).toBe("Reconciled here: the current wording");
    expect(conflictWords({ ...c, choice: "current" }, "chosen")).toBe("Reconciled here: the current wording");
  });
});

// ---- comparePassage ----
type Cmp = Opt & { docId?: string; typed?: { text: string; targetSpan: [number, number]; seen?: ReadonlySet<string> } };
/** The editor's wiring in miniature: the sources-only view, then the comparison of the member's wording with it. */
function cmp(o: Cmp) {
  const docId = o.docId ?? "bylaws";
  const doc = o.set.documents.find((d) => d.id === docId)!;
  const base = splitlines(doc.base.text);
  const target = splitlines(o.target ? effectiveText(o.set, o.target, docId) : doc.base.text);
  const targetEdits = (o.target?.edits[docId] ?? []) as Edit[];
  const ids = mergeIdsFor(o.set, o.target, { ids: o.ids, blanks: o.picks ?? {}, order: o.order });
  const lineage = lineageOf(o.set, o.target);
  const blanks = Object.fromEntries(o.set.proposals.map((p) => [p.id, p.blanks]));
  const v = passageView({
    docId,
    base,
    target,
    targetEdits,
    range: o.range,
    merged: mergeDocument(o.set, docId, ids),
    lineage,
    choices: o.choices ?? {},
    picks: o.picks ?? {},
    blanks,
  });
  return comparePassage({
    docId,
    base,
    target,
    targetEdits,
    view: v,
    ids,
    lineage,
    ...(o.target && { targetId: o.target.id }),
    edits: (id) => (o.set.proposals.find((p) => p.id === id)?.edits[docId] ?? []) as Edit[],
    ...(o.typed && { typed: o.typed }),
    picks: o.picks ?? {},
    blanks,
  });
}
const mergedOf = (c: ReturnType<typeof cmp>) =>
  c.view.segments
    .filter((s) => s.kind !== "base")
    .map((s) => (s.kind === "edit" ? { from: s.from, lines: s.lines } : { conflict: s.sides.map((x) => x.id) }));
/** `n` one-sentence lines "S0." … : the editor's flowing wording splits back into them. */
const sentSet = (n: number, proposals: SnapProposal[]): SetSnapshot =>
  noticeSet(proposals, Array.from({ length: n }, (_, i) => `S${i}.`).join("\n"));
const noticeSet = (proposals: SnapProposal[], text = "Give notice by mail.\nAllow 30 days.") =>
  ({
    id: "s",
    config: { documents: [{ id: "bylaws", title: "Bylaws" }] },
    editions: [],
    proposals,
    documents: [{ id: "bylaws", base: { sha: "x", text } }],
  }) as unknown as SetSnapshot;

describe("passage comparison", () => {
  const set = national();
  it("with no local edit, #4 + #8 over Article 15 give one change that both are credited with", () => {
    const c = cmp({ set, ids: ["4", "8"], range: [6, 7] });
    expect(mergedOf(c)).toEqual([
      {
        from: ["4", "8"],
        lines: ["The convention special rules of order may authorize specified forms of preferential voting or cumulative voting."],
      },
    ]);
    expect(c.wording).toBe(
      "The convention special rules of order may authorize specified forms of preferential voting or cumulative voting.",
    );
    expect(c.open).toBe(0);
    expect(c.contributors).toEqual(["4", "8"]);
  });
  it("over Rule 8 §2 they conflict: each version can be inspected, and there is no clean wording while it is open", () => {
    const c = cmp({ set, docId: "special-rules", ids: ["4", "8"], range: [19, 30] });
    expect(c.open).toBe(1);
    expect(c.wording).toBeNull();
    const conflict = c.view.conflicts[0]!;
    expect(conflict.sides.map((x) => x.id)).toEqual(["4", "8"]);
    expect(conflict.sides[0]!.lines).toEqual(["The election shall be conducted by cumulative voting."]);
    expect(conflict.sides[1]!.lines[0]).toBe("The election shall be conducted in the following manner:");
    // each alone is clean
    expect(cmp({ set, docId: "special-rules", ids: ["4"], range: [19, 30] }).wording).toBe(
      "The election shall be conducted by cumulative voting.",
    );
    expect(cmp({ set, docId: "special-rules", ids: ["8"], range: [19, 30] }).wording).toMatch(
      /^The election shall be conducted in the following manner:/,
    );
    // toggling back on re-creates the same conflict
    expect(cmp({ set, docId: "special-rules", ids: ["8", "4"], range: [19, 30] }).open).toBe(1);
  });

  describe("the member's wording and the selected proposals", () => {
    const A = fake("A", [[0, 1, ["Give notice by email."]]]);
    const s = noticeSet([A]);
    const range: [number, number] = [0, 2];
    it("keeps the three readings apart: the motion's own wording, with the source, without it", () => {
      // The member changed 30 to 50 and left the email change out of this proposal: the motion holds "mail".
      const motion = "Give notice by mail. Allow 50 days.";
      const withSource = cmp({ set: s, ids: ["A"], range, typed: { text: motion, targetSpan: range } });
      expect(withSource.wording).toBe("Give notice by email. Allow 50 days.");
      expect(mergedOf(withSource)).toEqual([
        { from: ["A"], lines: ["Give notice by email."] },
        { from: [LOCAL], lines: ["Allow 50 days."] },
      ]);
      const without = cmp({ set: s, ids: [], range, typed: { text: motion, targetSpan: range } });
      expect(without.wording).toBe("Give notice by mail. Allow 50 days.");
      expect(without.contributors).toEqual([LOCAL]);
    });
    it("a change borrowed into the motion is one change credited to the source and the member; the timing is the member's alone", () => {
      const motion = "Give notice by email. Allow 50 days.";
      const withSource = cmp({ set: s, ids: ["A"], range, typed: { text: motion, targetSpan: range } });
      expect(mergedOf(withSource)).toEqual([
        { from: [LOCAL, "A"], lines: ["Give notice by email."] },
        { from: [LOCAL], lines: ["Allow 50 days."] },
      ]);
      expect(withSource.wording).toBe(motion);
      // deselecting the source keeps the email wording the motion includes
      const without = cmp({ set: s, ids: [], range, typed: { text: motion, targetSpan: range } });
      expect(without.wording).toBe(motion);
    });
    it("a motion that changes nothing is not credited with anything", () => {
      const c = cmp({ set: s, ids: ["A"], range, typed: { text: "Give notice by mail. Allow 30 days.", targetSpan: range } });
      expect(c.contributors).toEqual(["A"]);
    });
  });

  describe("a removal that meets another, or a change the merge trims a blank edge from, stays the target's", () => {
    const text = "Zero.\n\nOne.\nTwo.\n\nThree.\nFour.";
    const strikesOne = fake("S", [[2, 3, []]]);
    const compare = (T: SnapProposal, typed: string, end: number) =>
      cmp({ set: noticeSet([T, strikesOne], text), ids: ["S"], range: [0, 7], target: T, typed: { text: typed, targetSpan: [0, end] } });
    it("two strikes in one paragraph", () => {
      const c = compare(fake("T", [[3, 4, []]]), "Zero.\n\nOne.\n\nThree changed. Four.", 6);
      expect(mergedOf(c)).toEqual([
        { from: ["S"], lines: [] },
        { from: ["T"], lines: [] },
        { from: [LOCAL], lines: ["Three changed."] },
      ]);
    });
    it.each([
      ["before it", ["", "New two."], "Zero.\n\nOne.\n\nNew two.\n\nThree.\nFour changed.", 8],
      ["after it", ["New two.", ""], "Zero.\n\nOne.\nNew two.\n\n\nThree.\nFour changed.", 8],
    ])("a replacement that brings its own blank line %s", (_, lines, typed, end) => {
      const c = compare(fake("T", [[3, 4, lines]]), typed, end);
      expect(mergedOf(c)).toEqual([
        { from: ["S"], lines: [] },
        { from: ["T"], lines: ["New two."] },
        { from: [LOCAL], lines: ["Four changed."] },
      ]);
    });
    it("but joining the paragraphs around the target's strike is the member's", () => {
      const T = fake("T", [[3, 4, []]]);
      const c = cmp({
        set: noticeSet([T], text),
        ids: [],
        range: [0, 7],
        target: T,
        typed: { text: "Zero.\n\nOne. Three. Four.", targetSpan: [0, 6] },
      });
      expect(c.contributors).toContain(LOCAL);
    });
    it("but a strike the member made there stays theirs", () => {
      const c = compare(fake("T", [[6, 7, ["Four new."]]]), "Zero.\n\nOne.\n\nThree.\nFour new.", 7);
      expect(mergedOf(c)).toEqual([
        { from: ["S"], lines: [] },
        { from: [LOCAL], lines: [] },
        { from: ["T"], lines: ["Four new."] },
      ]);
    });
  });

  it("equal sentences at different offsets stay separate changes", () => {
    const A = fake("A", [[0, 1, ["Give written notice."]]]);
    const s = noticeSet([A], "Give notice.\nMiddle.\nGive notice.\nEnd.");
    const c = cmp({
      set: s,
      ids: ["A"],
      range: [0, 4],
      typed: { text: "Give notice. Middle. Give written notice. End.", targetSpan: [0, 4] },
    });
    expect(mergedOf(c)).toEqual([
      { from: ["A"], lines: ["Give written notice."] },
      { from: [LOCAL], lines: ["Give written notice."] },
    ]);
  });

  it("two conflicts, only one reworded: the other stays open and there is no clean wording", () => {
    const P = fake("P", [
      [2, 3, ["p."]],
      [6, 7, ["p2."]],
    ]);
    const Q = fake("Q", [
      [2, 3, ["q."]],
      [6, 7, ["q2."]],
    ]);
    const s = sentSet(9, [P, Q]);
    const typed = { text: "S0. S1. Mine. S3. S4. S5. S6. S7. S8.", targetSpan: [0, 9] as [number, number] };
    const c = cmp({ set: s, ids: ["P", "Q"], range: [0, 9], typed });
    expect(mergedOf(c)).toEqual([{ from: [LOCAL], lines: ["Mine."] }, { conflict: ["P", "Q"] }]);
    expect(c.open).toBe(1);
    expect(c.wording).toBeNull();
    // and with the second one reworded too it is clean
    const both = cmp({ set: s, ids: ["P", "Q"], range: [0, 9], typed: { ...typed, text: "S0. S1. Mine. S3. S4. S5. Also. S7. S8." } });
    expect(both.open).toBe(0);
    expect(both.wording).toBe("S0. S1. Mine. S3. S4. S5. Also. S7. S8.");
  });

  it("a conflict chosen in the editor is reconciled by the member's wording, which carries the chosen version", () => {
    const P = fake("P", [[2, 3, ["p."]]]),
      Q = fake("Q", [[2, 3, ["q."]]]);
    const s = sentSet(5, [P, Q]);
    const key = view({ set: s, ids: ["P", "Q"], range: [0, 5] }).v.conflicts[0]!.key;
    const c = cmp({
      set: s,
      ids: ["P", "Q"],
      range: [0, 5],
      choices: { [key]: "Q" },
      typed: { text: "S0. S1. Q. S3. S4.", targetSpan: [0, 5] },
    });
    expect(c.open).toBe(0);
    expect(c.wording).toBe("S0. S1. Q. S3. S4.");
  });

  it("a newly selected source that reaches past the captured span meets the member's wording as a conflict", () => {
    const T = fake("T", [[2, 4, ["t."]]]),
      S = fake("S", [[3, 6, ["s."]]]);
    const fs = sentSet(9, [T, S]);
    const c = cmp({ set: fs, ids: ["S"], range: [2, 3], target: T, typed: { text: "T2.", targetSpan: [2, 3] } });
    expect(c.view.span).toEqual([2, 6]);
    expect(c.open).toBe(1);
    expect(c.wording).toBeNull();
    expect(c.view.conflicts[0]!.sides.map((x) => x.id)).toEqual([LOCAL, "S"]);
  });

  it("an amendment keeps its parent's inherited change once, credited to the parent, and a selected child adds its own", () => {
    const A = fake("A", [[1, 2, ["Alpha."]]]);
    const A1 = fake(
      "A.1",
      [
        [1, 2, ["Alpha."]],
        [4, 5, ["z."]],
      ],
      { parentId: "A", depth: 1 },
    );
    const s = sentSet(6, [A, A1]);
    const text = "S0. Alpha. S2. S3. S4. S5.";
    const c = cmp({ set: s, ids: ["A.1"], range: [0, 6], target: A, typed: { text, targetSpan: [0, 6] } });
    expect(mergedOf(c)).toEqual([
      { from: ["A", "A.1"], lines: ["Alpha."] },
      { from: ["A.1"], lines: ["z."] },
    ]);
    const alone = cmp({ set: s, ids: [], range: [0, 6], target: A, typed: { text, targetSpan: [0, 6] } });
    expect(mergedOf(alone)).toEqual([{ from: ["A"], lines: ["Alpha."] }]);
  });

  it("an Edit replaces the proposal's own earlier wording with the member's", () => {
    const E = fake("E", [[2, 3, ["Old."]]]);
    const s = sentSet(5, [E]);
    const c = cmp({ set: s, ids: [], range: [2, 3], target: E, typed: { text: "New.", targetSpan: [2, 3] } });
    expect(mergedOf(c)).toEqual([{ from: [LOCAL], lines: ["New."] }]);
    expect(c.wording).toBe("New.");
    const same = cmp({ set: s, ids: [], range: [2, 3], target: E, typed: { text: "Old.", targetSpan: [2, 3] } });
    expect(mergedOf(same)).toEqual([{ from: ["E"], lines: ["Old."] }]);
  });

  it("an empty wording is a deletion", () => {
    const A = fake("A", [[0, 1, ["Give notice by email."]]]);
    const c = cmp({ set: noticeSet([A]), ids: [], range: [1, 2], typed: { text: "", targetSpan: [1, 2] } });
    expect(mergedOf(c)).toEqual([{ from: [LOCAL], lines: [] }]);
  });
});

describe("passage comparison: sources that span several lines, and sides the member has not seen", () => {
  it("a member who reproduces a two-line source and changes the next sentence shares the source's change instead of conflicting with it", () => {
    const B = fake("B", [[0, 2, ["New one.", "New two."]]]);
    const s = noticeSet([B], "Old one.\nOld two.\nAllow 30 days.");
    const c = cmp({ set: s, ids: ["B"], range: [0, 3], typed: { text: "New one. New two. Allow 50 days.", targetSpan: [0, 3] } });
    expect(c.open).toBe(0);
    expect(mergedOf(c)).toEqual([
      { from: [LOCAL, "B"], lines: ["New one.", "New two."] },
      { from: [LOCAL], lines: ["Allow 50 days."] },
    ]);
  });
  it("the same when the source adds a line (one line becomes two) and the member edits the next sentence", () => {
    const B = fake("B", [[0, 1, ["New one.", "Extra."]]]);
    const s = noticeSet([B], "Old one.\nAllow 30 days.");
    const c = cmp({ set: s, ids: ["B"], range: [0, 2], typed: { text: "New one. Extra. Allow 50 days.", targetSpan: [0, 2] } });
    expect(c.open).toBe(0);
    expect(mergedOf(c)).toEqual([
      { from: [LOCAL, "B"], lines: ["New one.", "Extra."] },
      { from: [LOCAL], lines: ["Allow 50 days."] },
    ]);
  });
  it("a member who rewords inside a source's change still conflicts with it", () => {
    const B = fake("B", [[0, 2, ["New one.", "New two."]]]);
    const s = noticeSet([B], "Old one.\nOld two.\nAllow 30 days.");
    const c = cmp({ set: s, ids: ["B"], range: [0, 3], typed: { text: "New one. Different two. Allow 30 days.", targetSpan: [0, 3] } });
    expect(c.open).toBe(1);
  });
  it("an amendment's untouched two-sentence change is credited to the parent, even beside the member's own change", () => {
    const A = fake("A", [[0, 2, ["Alpha one.", "Alpha two."]]]);
    const s = noticeSet([A], "Old one.\nOld two.\nAllow 30 days.");
    const c = cmp({
      set: s,
      ids: [],
      range: [0, 3],
      target: A,
      typed: { text: "Alpha one. Alpha two. Allow 50 days.", targetSpan: [0, 3] },
    });
    expect(mergedOf(c)).toEqual([
      { from: ["A"], lines: ["Alpha one.", "Alpha two."] },
      { from: [LOCAL], lines: ["Allow 50 days."] },
    ]);
  });
  it("a conflict the member reworded is settled only for the sides they saw: a source that joins later reopens it", () => {
    const P = fake("P", [[2, 3, ["P."]]]),
      Q = fake("Q", [[2, 3, ["Q."]]]),
      C = fake("C", [[2, 3, ["C."]]]);
    const s = sentSet(5, [P, Q, C]);
    const typed = { text: "S0. S1. Mine. S3. S4.", targetSpan: [0, 5] as [number, number] };
    const two = view({ set: s, ids: ["P", "Q"], range: [0, 5] }).v;
    const seen = new Set(two.conflicts.map((x) => x.key));
    expect(cmp({ set: s, ids: ["P", "Q"], range: [0, 5], typed: { ...typed, seen } }).open).toBe(0);
    // C joins: the conflict has a new key the member never saw, so their rewording does not settle it for C
    const withC = cmp({ set: s, ids: ["P", "Q", "C"], range: [0, 5], typed: { ...typed, seen } });
    expect(withC.open).toBe(1);
    expect(withC.wording).toBeNull();
    // once they have seen it (they type again), it is theirs to settle
    const seenNow = new Set([...seen, ...view({ set: s, ids: ["P", "Q", "C"], range: [0, 5] }).v.conflicts.map((x) => x.key)]);
    expect(cmp({ set: s, ids: ["P", "Q", "C"], range: [0, 5], typed: { ...typed, seen: seenNow } }).open).toBe(0);
  });
  it("conflictStates without `seen` keeps the earlier behaviour", () => {
    const P = fake("P", [[2, 3, ["P."]]]),
      Q = fake("Q", [[2, 3, ["Q."]]]);
    const s = sentSet(5, [P, Q]);
    const v = view({ set: s, ids: ["P", "Q"], range: [0, 5] }).v;
    const target = splitlines(s.documents[0]!.base.text);
    expect(conflictStates(v, target, { text: "S0. S1. Mine. S3. S4.", targetSpan: [0, 5] })[v.conflicts[0]!.key]).toBe("reworded");
    expect(conflictStates(v, target, { text: "S0. S1. Mine. S3. S4.", targetSpan: [0, 5], seen: new Set() })[v.conflicts[0]!.key]).toBe(
      "open",
    );
  });
});

it("offers a section insertion outside the working passage when it shifts its heading", () => {
  const set = setOf([fake("A", [[2, 2, ["### New", "New wording."]]]), fake("B", [[3, 4, ["Edited wording."]]])]);
  const base = ["## Article IV", "### Sec. 3. Scope", "### Sec. 4. Eligibility", "Original wording."];
  set.documents[0]!.base.text = base.join("\n");
  const range = [3, 4] as const;
  expect(offersFor(set, set.proposals[1], [{ docId: "bylaws", range }], NO_SOURCES).map((o) => o.id)).toEqual(["A", "B"]);
});

describe("overTarget", () => {
  const adopted = ["# T", "", "The play area and the bicycle shed.", "Thirty days.", "Quiet after ten."];
  const target = adopted.with(2, "The play area, the bicycle shed and the outlets.");
  const drawn = (segments: ReturnType<typeof overTarget>) =>
    segments?.flatMap((s) => (s.kind === "edit" ? [[s.base, s.lines, s.from]] : []));
  it("draws an amendment's own change and none of the proposal's it is written on", () => {
    const got = overTarget({ adopted, target, sources: [{ id: "W.a1", text: target.with(3, "Sixty days."), below: true }] });
    expect(drawn(got)).toEqual([[[3, 4], ["Sixty days."], ["W.a1"]]]);
  });
  it("reads another proposal's change against the target, so neither is drawn under the other's number", () => {
    const got = overTarget({ adopted, target, sources: [{ id: "Q", text: adopted.with(3, "Sixty days."), below: false }] });
    expect(drawn(got)).toEqual([[[3, 4], ["Sixty days."], ["Q"]]]);
  });
  it("gives what the member kept of a source to both, and the rest to the member", () => {
    const text = target.with(3, "Sixty days.");
    const got = overTarget({ adopted, target, sources: [{ id: "W.a1", text, below: true }], mine: text.with(4, "Quiet after nine.") });
    expect(drawn(got)).toEqual([
      [[3, 4], ["Sixty days."], ["W.a1", LOCAL]],
      [[4, 5], ["Quiet after nine."], [LOCAL]],
    ]);
  });
  it("gives nothing where they do not fit the target, or each other", () => {
    expect(overTarget({ adopted, target, sources: [{ id: "Q", text: adopted.with(2, "No sheds."), below: false }] })).toBeNull();
    const two = ["Sixty days.", "Ninety days."].map((line, i) => ({ id: `W.a${i}`, text: target.with(3, line), below: true }));
    expect(overTarget({ adopted, target, sources: two })).toBeNull();
  });
});
