import { expect, it } from "vitest";
import shared from "../../fixtures/structural-numbering.json";
import { mergeEdits, type Edit } from "./merge/merge";
import type { DocDef } from "./snapshot";
import { headingPrefix, projectNumbering } from "./structuralNumbering";

const { base, cases, extraCases } = shared;
const edits = shared.edits as unknown as Record<string, Edit[]>;
const project = (ids: string[]) =>
  projectNumbering(
    base,
    undefined,
    mergeEdits(
      base,
      ids.map((id) => [id, edits[id]!]),
    ),
  );

it.each(cases)("projects adopted section 4 for $ids", ({ ids, resultLine, label, body, inserted }) => {
  const result = project(ids);
  expect(result.diagnostics).toEqual([]);
  expect(result.provisions.find((p) => p.adoptedLine === 3)).toMatchObject({
    resultLine,
    adoptedLabel: "Sec. 4.",
    resultLabel: label,
  });
  expect(result.cleanLines?.slice(resultLine, resultLine + 2)).toEqual([`### ${label} Eligibility`, body]);
  if (inserted)
    expect(result.provisions.filter((p) => p.adoptedLine === null).map((p) => p.owners)).toEqual(ids.slice(0, 2).map((id) => [id]));
  if (inserted)
    expect(result.cleanLines?.filter((l) => inserted.some((title) => l.endsWith(title))).map((l) => l.split(" ").at(-1))).toEqual(inserted);
});

it("keeps deletion and text-conflict safeguards", () => {
  expect(project(["E"]).provisions.find((p) => p.adoptedLine === 3)?.resultLine).toBeNull();
  expect(project(["E", "B"]).cleanLines).toBeNull();
});

it("blocks contradictory explicit numbers with the responsible ID", () => {
  const result = project(["F"]);
  expect(result.cleanLines).toBeNull();
  expect(result.diagnostics[0]).toMatchObject({
    line: 3,
    owners: ["F"],
    message:
      "The number in “Sec. 9. Registration” was typed by hand and may not match once other changes are in. Check the number, or leave it out of the heading so it is numbered automatically.",
  });
});

it("follows repeated titles through unchanged segments", () => {
  const repeated = base.map((l) => l.replace("Dues", "Eligibility"));
  const result = projectNumbering(repeated, undefined, mergeEdits(repeated, [["A", edits.A!]]));
  expect(result.provisions.filter((p) => p.adoptedLine === 3 || p.adoptedLine === 5).map((p) => p.resultLabel)).toEqual([
    "Sec. 5.",
    "Sec. 6.",
  ]);
});

it.each(extraCases)("reviews or projects $name", ({ base: lines, structure, edits: edit, cleanLines, message }) => {
  const result = projectNumbering(
    lines,
    (structure as DocDef["structure"] | null) ?? undefined,
    mergeEdits(lines, [["A", edit as unknown as Edit[]]]),
  );
  expect(result.cleanLines).toEqual(cleanLines);
  expect(result.diagnostics[0]?.message ?? null).toEqual(message);
});

it("cuts a heading line before its title, keeping marks and the automatic number for a rename", () => {
  const structure = { level1: "Article", level2: "Section" } as DocDef["structure"];
  expect(headingPrefix("## Article IV. Membership", structure)).toBe("## Article IV. ");
  expect(headingPrefix("### Sec. 2. Dues", structure)).toBe("### Sec. 2. ");
  expect(headingPrefix("## Purposes", structure)).toBe("## ");
  expect(headingPrefix("## Article IV", structure)).toBe("## Article IV. ");
  expect(headingPrefix("## Article IV", structure, "## Article I – Name\n")).toBe("## Article IV – ");
  expect(headingPrefix("### Sec. 2.", structure, "## Article I – Name\n### Sec. 1. Dues\n")).toBe("### Sec. 2. ");
  expect(headingPrefix("Not a heading", structure)).toBe("");
});

it.each([
  {
    lines: ["## ARTICLE ONE. NAME", "A.", "## ARTICLE TWO. DUES", "B.", "## ARTICLE THREE. CAKE"],
    struck: ["## ARTICLE ONE. DUES", "## ARTICLE TWO. CAKE"],
    added: ["## ARTICLE ONE. NAME", "## ARTICLE TWO. Candles", "## ARTICLE THREE. DUES", "## ARTICLE FOUR. CAKE"],
  },
  {
    lines: ["## Article One – Name", "A.", "## Article Two – Dues", "B.", "## Article Three – Cake"],
    struck: ["## Article One – Dues", "## Article Two – Cake"],
    added: ["## Article One – Name", "## Article Two Candles", "## Article Three – Dues", "## Article Four – Cake"],
  },
])("keeps numbers written as words in order: $lines.0", ({ lines, struck, added }) => {
  const heads = (edit: Edit) =>
    projectNumbering(lines, undefined, mergeEdits(lines, [["A", [edit]]])).cleanLines?.filter((l) => /^##/.test(l));
  expect(heads([0, 2, []])).toEqual(struck);
  expect(heads([2, 2, ["## Candles", "C."]])).toEqual(added);
});

it("counts words past twenty, leaves a name that starts with one alone, and says where it cannot read a number", () => {
  const spelled = [..."Nineteen Twenty Twenty-One".split(" ")].map((n) => `## Article ${n}. Dues`);
  const strike = (lines: string[]) => projectNumbering(lines, undefined, mergeEdits(lines, [["A", [[0, 1, []]]]]));
  expect(strike(spelled).cleanLines).toEqual(["## Article Nineteen. Dues", "## Article Twenty. Dues"]);
  expect(strike(["## Name", "## One Member, One Vote", "## Dues"]).cleanLines).toEqual(["## One Member, One Vote", "## Dues"]);
  expect(strike(["## Article one. Name", "## Article two. Dues"]).diagnostics).toHaveLength(1);
  expect(strike(["## ARTICLE NINETY-NINE. Name", "## ARTICLE ONE HUNDRED. Dues"]).diagnostics).toHaveLength(1);
});

it("names a heading left under another one by the document's own words", () => {
  const lines = ["## Section 1. A", "### Plank 1. a", "One.", "## Section 2. B", "### Plank 2. b", "Two."];
  const structure = { level1: "Section", level2: "Plank", numbering: "arabic" } as DocDef["structure"];
  const result = projectNumbering(lines, structure, mergeEdits(lines, [["A", [[3, 4, []]]]]));
  expect(result.diagnostics.map((d) => d.message)).toContain("Review which section contains these planks.");
});
