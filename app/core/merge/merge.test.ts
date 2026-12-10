import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { inputProblems, mergedProblems } from "./blank-lines";
import { editsOf } from "./difflib";
import {
  combinedStatus,
  merge,
  mergeEdits,
  mergedLines,
  rebase,
  splitlines,
  statusOf,
  tokens,
  type Edit,
  type Segment,
  type SoftConflict,
} from "./merge";

// `npm run fixtures` writes these fixtures from the merge; this test is the golden-file
// contract that the merge still reproduces them exactly (SPEC.md §13).
const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const read = (p: string) => readFileSync(root(p), "utf-8");

type DocResult = { status: string; soft: SoftConflict[]; segments: Segment[]; merged: string | null };
type Expected = { combo: string[]; status: string; documents: Record<string, DocResult> };
type Manifest = { documents: Array<{ id: string; file: string }>; combos: Expected[] };

const sets = [
  { name: "birthday-party-2027", texts: "texts/birthday-party", fixtures: "fixtures/birthday-party-2027" },
  { name: "lp-national-2026", texts: "texts/lp-national", fixtures: "fixtures/lp-national-2026" },
];

describe("editsOf", () => {
  // Exact non-equal opcodes from Python SequenceMatcher(autojunk=False).
  it.each<[string[], string[], Edit[]]>([
    [["a"], ["a", "", "a"], [[1, 1, ["", "a"]]]],
    [["a", "x", "a"], ["a"], [[1, 3, []]]],
    [
      ["", "", "a", "", "", "b"],
      ["", "a", "", "b"],
      [
        [0, 1, []],
        [4, 5, []],
      ],
    ],
    [["a", "x", "b"], ["a", "b"], [[1, 2, []]]],
    [
      ["left", "x", "anchor", "one", "two", "y", "tail"],
      ["left", "z", "anchor", "one", "two", "w", "tail"],
      [
        [1, 2, ["z"]],
        [5, 6, ["w"]],
      ],
    ],
    [
      ["x", "a", "x", "b", "x"],
      ["x", "b", "x", "a", "x"],
      [
        [0, 0, ["x", "b"]],
        [3, 5, []],
      ],
    ],
  ])("matches Python edit ranges for %j against %j", (base, side, expected) => {
    expect(editsOf(base, side)).toEqual(expected);
  });
});

for (const set of sets) {
  describe(set.name, () => {
    const manifest: Manifest = JSON.parse(read(`${set.fixtures}/combos.json`));
    const bases = Object.fromEntries(manifest.documents.map((d) => [d.id, splitlines(read(`${set.texts}/${d.file}`))]));

    it("base texts follow the blank-line rules", () => {
      for (const [doc, lines] of Object.entries(bases)) expect(inputProblems(lines), doc).toEqual([]);
    });

    it("has documents and combos to check", () => {
      expect(manifest.documents.length).toBeGreaterThan(0);
      expect(manifest.combos.length).toBeGreaterThan(0);
    });

    for (const want of manifest.combos) {
      it(want.combo.join(" + "), () => {
        const results = manifest.documents.map(({ id: doc }) => {
          // An array of pairs, not an object: JS objects reorder integer-like keys ("2" < "7"),
          // which would silently change selection order.
          const sides = want.combo.map((id): [string, string[]] => [id, splitlines(read(`${set.fixtures}/${doc}/${id}.md`))]);
          const base = bases[doc]!;
          const got = merge(base, sides);
          const exp = want.documents[doc]!;
          for (const [id, lines] of sides) expect(inputProblems(lines), `${doc} #${id}`).toEqual([]);

          expect(statusOf(got)).toBe(exp.status);
          expect(got.segments).toStrictEqual(exp.segments);
          expect(got.soft).toEqual(exp.soft);
          const text = mergedLines(base, got);
          expect(text === null ? null : text.join("\n") + "\n").toBe(exp.merged);
          if (text) expect(mergedProblems(text, [base, ...sides.map(([, l]) => l)])).toEqual([]);

          // The snapshot stores raw edits (SPEC.md §7); merging those must give the same result.
          expect(
            mergeEdits(
              base,
              sides.map(([id, lines]): [string, Edit[]] => [id, editsOf(base, lines)]),
            ),
          ).toEqual(got);
          return got;
        });
        expect(combinedStatus(results)).toBe(want.status);
      });
    }
  });
}

// Rebase (SPEC.md §6, Inputs): a proposal re-expressed after the base it was built on changed.
type RebaseFixture = { id: string; result: string; documents: Record<string, { result: string; edits: Edit[] | null }> };

describe("rebase", () => {
  const fixtures = "fixtures/birthday-party-2027";
  const scenarios: RebaseFixture[] = JSON.parse(read(`${fixtures}/rebase.json`));
  const applyEdits = (base: string[], edits: Edit[]) =>
    edits.reduceRight((lines, [i1, i2, rep]) => [...lines.slice(0, i1), ...rep, ...lines.slice(i2)], base);

  it("has scenarios covering every result", () => {
    expect(new Set(scenarios.map((s) => s.result))).toEqual(new Set(["rebased", "conflict", "empty"]));
  });

  for (const want of scenarios) {
    it(want.id, () => {
      for (const [doc, exp] of Object.entries(want.documents)) {
        const lines = (name: string) => splitlines(read(`${fixtures}/rebase/${want.id}/${doc}/${name}.md`));
        const [oldBase, newBase, proposal] = [lines("old"), lines("new"), lines("proposal")];
        const got = rebase(oldBase, newBase, proposal);
        for (const t of [oldBase, newBase, proposal]) expect(inputProblems(t)).toEqual([]);
        if (got.text) expect(mergedProblems(got.text, [oldBase, newBase, proposal])).toEqual([]);

        expect(got.result).toBe(exp.result);
        expect(got.edits).toEqual(exp.edits);
        // The edits are against the new base and must rebuild the rebased text.
        if (got.edits) expect(applyEdits(newBase, got.edits)).toEqual(got.text);
      }
    });
  }
});

// Blank lines: sliding insertions and seams (SPEC.md §6 step 2). Cases the seeds do not reach.
describe("blank lines", () => {
  const DOC = ["## Article I", "", "First paragraph.", "", "Second paragraph.", "", "Third paragraph.", "", "## Article II"];
  const deleteSecond = [...DOC.slice(0, 4), ...DOC.slice(6)];
  const addAfterSecond = [...DOC.slice(0, 6), "New paragraph.", "", ...DOC.slice(6)];
  const addBeforeSecond = [...DOC.slice(0, 4), "New paragraph.", "", ...DOC.slice(4)];
  const expected = [...DOC.slice(0, 4), "New paragraph.", "", ...DOC.slice(6)];

  function check(base: string[], sides: Array<[string, string[]]>, want: string[]) {
    const r = merge(base, sides);
    const text = mergedLines(base, r);
    expect(text).toEqual(want);
    expect(mergedProblems(text!, [base, ...sides.map(([, l]) => l)])).toEqual([]);
    return r;
  }

  it("validators catch blank-line faults", () => {
    expect(inputProblems(["a", "", "b"])).toEqual([]);
    expect(inputProblems(["", "a"])).toEqual(["starts with a blank line"]);
    expect(inputProblems(["a", "", "", "b"])).toEqual(["two blank lines at line 3"]);
    expect(mergedProblems(["a", "b"], [["a", "", "b"]])).toEqual(["lost paragraph break after line 1"]);
  });

  it("an insertion after a deleted paragraph is not a conflict", () => {
    check(
      DOC,
      [
        ["Q", deleteSecond],
        ["P", addAfterSecond],
      ],
      expected,
    );
    check(
      DOC,
      [
        ["P", addAfterSecond],
        ["Q", deleteSecond],
      ],
      expected,
    );
  });

  it("an insertion before a deleted paragraph, and a reword, stay clean", () => {
    check(
      DOC,
      [
        ["Q", deleteSecond],
        ["P", addBeforeSecond],
      ],
      expected,
    );
    const reworded = [...DOC.slice(0, 4), "Second paragraph, reworded.", ...DOC.slice(5)];
    check(
      DOC,
      [
        ["Q", reworded],
        ["P", addAfterSecond],
      ],
      [...DOC.slice(0, 4), "Second paragraph, reworded.", "", "New paragraph.", "", ...DOC.slice(6)],
    );
  });

  it("the same block at different positions of its class is one edit", () => {
    const r = mergeEdits(DOC, [
      ["Q", [[4, 6, []]]],
      ["A", [[6, 6, ["New paragraph.", ""]]]],
      ["B", [[5, 5, ["", "New paragraph."]]]],
    ]);
    expect(r.segments.filter((s) => s.kind === "edit" && s.lines.length)).toEqual([
      { kind: "edit", base: [6, 6], lines: ["New paragraph.", ""], from: ["A", "B"] },
    ]);
    expect(r.soft).toEqual([]);
    expect(mergedLines(DOC, r)).toEqual(expected);
  });

  it("different blocks at one point stay a soft conflict after sliding", () => {
    const r = mergeEdits(DOC, [
      ["Q", [[4, 6, []]]],
      ["A", [[6, 6, ["N1", ""]]]],
      ["B", [[5, 5, ["", "N2"]]]],
    ]);
    expect(mergedLines(DOC, r)).toEqual([...DOC.slice(0, 4), "N1", "", "N2", "", ...DOC.slice(6)]);
    expect(r.soft).toHaveLength(1);
  });

  it("an insertion into the deleted paragraph itself is still a conflict", () => {
    const r = mergeEdits(DOC, [
      ["Q", [[4, 6, []]]],
      ["P", [[5, 5, ["Extra sentence."]]]],
    ]);
    expect(r.segments.map((s) => s.kind)).toEqual(["base", "conflict", "base"]);
  });

  it("a block does not double the separator a deletion left behind", () => {
    const base = ["### S3", "", "para3", "", "### S4", "", "para4a", "para4b"];
    check(
      base,
      [
        ["Q", base.slice(0, 4)],
        ["P", [...base, "", "### S5", "", "para5"]],
      ],
      ["### S3", "", "para3", "", "### S5", "", "para5"],
    );
  });

  it("a block does not double the blank that follows it", () => {
    const base = ["A", "X", "", "B"];
    check(
      base,
      [
        ["Q", ["A", "", "B"]],
        ["P", ["A", "N", "", "X", "", "B"]],
      ],
      ["A", "N", "", "B"],
    );
  });
});

// Cases the seeds do not reach; expected values written by hand.
describe("synthetic cases", () => {
  const BASE = Array.from({ length: 10 }, (_, i) => `l${i}`);

  it("a chain of overlaps is one conflict over the union", () => {
    const r = mergeEdits(BASE, [
      ["A", [[2, 5, ["A"]]]],
      ["B", [[4, 7, ["B"]]]],
      ["C", [[6, 8, ["C"]]]],
    ]);
    expect(r.segments).toEqual([
      { kind: "base", base: [0, 2] },
      {
        kind: "conflict",
        base: [2, 8],
        reason: "lines",
        sides: [
          { id: "A", lines: ["A", "l5", "l6", "l7"] },
          { id: "B", lines: ["l2", "l3", "B", "l7"] },
          { id: "C", lines: ["l2", "l3", "l4", "l5", "C"] },
        ],
      },
      { kind: "base", base: [8, 10] },
    ]);
    expect(statusOf(r)).toBe("conflict");
    expect(mergedLines(BASE, r)).toBeNull();
  });

  it("an insertion sorts before a replacement starting at the same line", () => {
    const r = mergeEdits(BASE, [
      ["P", [[3, 3, ["NEW"]]]],
      ["Q", [[3, 4, ["S2"]]]],
    ]);
    expect(mergedLines(BASE, r)).toEqual(["l0", "l1", "l2", "NEW", "S2", "l4", "l5", "l6", "l7", "l8", "l9"]);
    expect(r.soft).toEqual([]);
  });

  it("identical edits apply once and name both proposals", () => {
    const r = mergeEdits(BASE, [
      ["P", [[3, 4, ["X"]]]],
      ["Q", [[3, 4, ["X"]]]],
    ]);
    expect(r.segments.filter((s) => s.kind === "edit")).toEqual([{ kind: "edit", base: [3, 4], lines: ["X"], from: ["P", "Q"] }]);
  });

  it("selection order breaks ties between insertions", () => {
    const p: [string, Edit[]] = ["P", [[5, 5, ["p"]]]];
    const q: [string, Edit[]] = ["Q", [[5, 5, ["q"]]]];
    for (const [first, second, edits] of [
      ["p", "q", [p, q]],
      ["q", "p", [q, p]],
    ] as const) {
      const r = mergeEdits(BASE, [...edits]);
      expect(mergedLines(BASE, r)!.slice(5, 7)).toEqual([first, second]);
      expect(r.soft).toHaveLength(1);
    }
  });
});

describe("splitlines", () => {
  it("matches Python str.splitlines for a trailing newline and CRLF", () => {
    expect(splitlines("a\nb\n")).toEqual(["a", "b"]);
    expect(splitlines("a\r\nb")).toEqual(["a", "b"]);
    expect(splitlines("")).toEqual([]);
    expect(splitlines("a\n\n")).toEqual(["a", ""]);
  });
});

describe("same-sentence merging", () => {
  const notice = "Notice goes out at least thirty days before the meeting, on paper to every voting member.";
  const duration = notice.replace("thirty", "forty-five");
  const delivery = notice.replace("on paper", "by email");
  const combined = duration.replace("on paper", "by email");

  it("combines disjoint words once and credits every owner", () => {
    for (const side of [delivery, combined]) {
      expect(
        merge(
          [notice],
          [
            ["A", [duration]],
            ["B", [side]],
          ],
        ),
      ).toStrictEqual({
        segments: [{ kind: "edit", base: [0, 1], from: ["A", "B"], composed: true, lines: [combined] }],
        soft: [],
      });
    }
    expect(rebase([notice], [duration], [delivery]).result).toBe("conflict");
  });

  it("names incompatible changes, keeping the whole cluster together", () => {
    const sides: [string, string[]][] = [
      ["A", [duration]],
      ["B", [delivery]],
      ["C", [notice.replace("thirty", "sixty")]],
    ];
    expect(merge([notice], sides).segments).toMatchObject([
      { kind: "conflict", reason: "overlap", sides: sides.map(([id, lines]) => ({ id, lines })) },
    ]);
    expect(
      merge(
        [notice],
        [
          ["A", []],
          ["B", [duration]],
        ],
      ).segments[0],
    ).toMatchObject({ kind: "conflict", reason: "lines" });
    expect(
      merge(
        ["A vote of the members."],
        [
          ["A", ["A vote of all members."]],
          ["B", ["A vote of the delegates."]],
        ],
      ).segments[0],
    ).toMatchObject({ kind: "conflict", reason: "adjacent" });
  });

  it("without word composition, two changes to one sentence are a same-sentence conflict", () => {
    expect(
      merge(
        [notice],
        [
          ["A", [duration]],
          ["B", [delivery]],
        ],
        false,
      ).segments[0],
    ).toMatchObject({ kind: "conflict", reason: "same-sentence" });
  });

  it("blocks ambiguous deletion against an edit to either possible occurrence", () => {
    const base = "the board shall notify the board shall notify all members.";
    for (const b of [base.replace("notify", "email"), base.replace("notify all", "email all")]) {
      const sides: [string, string[]][] = [
        ["A", ["the board shall notify all members."]],
        ["B", [b]],
      ];
      for (const order of [sides, [...sides].reverse()]) {
        expect(merge([base], order).segments[0]).toMatchObject({
          reason: "ambiguous",
          ambiguous: [{ line: 0, words: [0, 1, 2, 3, 4, 5, 6, 7] }],
        });
      }
    }
    expect(
      merge(
        ["the board meets and the board votes."],
        [
          ["A", ["the chair meets and the board votes."]],
          ["B", ["the board meets and the board counts."]],
        ],
      ).segments[0],
    ).toMatchObject({ composed: true });
  });

  it("highlights only the ambiguous words involved in the conflict", () => {
    expect(
      merge(
        ["red red bridge blue blue end"],
        [
          ["A", ["red bridge blue end"]],
          ["B", ["pink red bridge blue blue end"]],
        ],
      ).segments[0],
    ).toMatchObject({ reason: "ambiguous", ambiguous: [{ line: 0, words: [0, 1] }] });
  });

  it("round-trips empty lines and space runs", () => {
    for (const line of ["", " lead", "trail ", "a  b", "x"]) expect(tokens(line).join("")).toBe(line);
  });

  it("preserves spaces and credits each blank occurrence", () => {
    const base = "  Notice on paper  to every voting member within thirty days. ";
    const a = base.replace("paper", "[[X]]");
    const b = base.replace("thirty", "[[X]]");
    const both = a.replace("thirty", "[[X]]");
    expect(
      merge(
        [base],
        [
          ["A", [a]],
          ["B", [b]],
        ],
      ).segments[0],
    ).toMatchObject({ lines: [both], blankOwners: [[["A"], ["B"]]] });
    expect(
      merge(
        [base],
        [
          ["A", [a]],
          ["B", [both]],
        ],
      ).segments[0],
    ).toMatchObject({ lines: [both], blankOwners: [[["A", "B"], ["B"]]] });
  });
});

describe("naming the clash", () => {
  const notice = "Notice goes out at least thirty days before the meeting, on paper to every voting member.";
  it("names only the proposals whose changes collide when another one in the cluster is fine", () => {
    const [seg] = merge(
      [notice],
      [
        ["4.2", [notice.replace("thirty", "forty-five")]],
        ["4.3", [notice.replace("thirty", "sixty")]],
        ["4.4", [notice.replace("on paper", "by email")]],
      ],
    ).segments;
    expect(seg).toMatchObject({ kind: "conflict", reason: "overlap", clash: ["4.2", "4.3"] });
    expect((seg as { sides: unknown[] }).sides).toHaveLength(3);
  });
});
