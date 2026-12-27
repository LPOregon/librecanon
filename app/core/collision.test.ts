// Several proposals meeting at the end of one plank (LPRC platform 3.9): what the Text screen draws.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { drawnBlocks, versionBlocks, withItem, type DrawnBlock, type DrawnPiece, type OwnedPart } from "./drawn";
import { mergeEdits, splitlines, type Edit, type Segment } from "./merge/merge";
import { plainLine, shownUnits, textBlocks } from "./outline";
import {
  cleanPieces,
  groupHunks,
  hunkContext,
  ownHeading,
  proposedHunks,
  proposedWording,
  removedHeadingOf,
  renumberedFrom,
  unchangedLabel,
} from "./redline";
import { numberedSegments, projectNumbering } from "./structuralNumbering";

const base = splitlines(readFileSync(new URL("../../texts/lprc/platform.md", import.meta.url), "utf8"));
const adopted = (n: number) => plainLine(base[n]!);

const school = "School libraries, like schools, should be separated from government.";
const wholly = "We advocate that all libraries be wholly private and neither run nor funded by government at all.";
const museum = [
  "We advocate that all museums be private and neither run nor funded by government.",
  "Public collections should pass to voluntary associations and stay open to schools and the public.",
];

type Proposal = [id: string, edits: Edit[]];
const A: Proposal = ["A", [[646, 646, [school]]]];
const E: Proposal = ["E", [[639, 640, [wholly]]]];
const F: Proposal = ["F", [[647, 647, ["### Museums", "", ...museum, ""]]]];
/** G strikes the plank's last paragraphs, or the whole plank. */
const G: Proposal = [
  "G",
  [
    [640, 640, [""]],
    [643, 643, [""]],
    [644, 646, []],
  ],
];
const G_PLANK: Proposal = ["G", [[636, 646, []]]];

const draw = (chosen: Proposal[]) => {
  const { segments } = mergeEdits(base, chosen);
  const units = shownUnits(textBlocks(base), groupHunks(segments));
  return { segments, units: units.map((u) => drawnBlocks(base, [u.lo, u.hi], segments, new Map(chosen))) };
};

const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const words = (parts: OwnedPart[], without: "del" | "ins") =>
  flat(
    parts
      .filter((p) => p.change !== without)
      .flatMap((p) => p.tokens.map((t) => ("blank" in t ? `[[${t.blank}]]` : t.text)))
      .join(""),
  );
/** A block as [level, the wording it would have, the wording it strikes]; a stack of versions reads as the adopted words. */
const read = (b: DrawnBlock): [number, string, string] => {
  const side = (without: "del" | "ins") =>
    flat(
      b.pieces
        .map((p) =>
          p.kind === "versions"
            ? base
                .slice(...p.base)
                .map(plainLine)
                .join(" ")
            : words(p.parts, without),
        )
        .join(" "),
    );
  const struck = flat(
    b.pieces
      .flatMap((p) => (p.kind === "parts" ? p.parts.filter((x) => x.change === "del") : []))
      .flatMap((p) => p.tokens.map((t) => ("blank" in t ? "" : t.text)))
      .join(" "),
  );
  return [b.level, side("del"), struck];
};
const added = (blocks: DrawnBlock[]) => flat(blocks.map((b) => read(b)[1]).join(" "));

describe("3.9 Libraries, where an addition, a rewording, a new plank and a strike meet", () => {
  it("draws each proposal alone", () => {
    const only = (p: Proposal) => {
      const { units } = draw([p]);
      expect(units, p[0]).toHaveLength(1);
      return units[0]!.map(read);
    };
    expect(only(A)).toEqual([[0, `${adopted(645)} ${school}`, ""]]);
    expect(only(E)).toEqual([[0, `${wholly} ${adopted(640)}`, expect.stringContaining("100%")]]);
    expect(only(F)).toEqual([
      [0, adopted(645), ""],
      [3, "Museums", ""],
      [0, museum.join(" "), ""],
    ]);
    // The last-paragraph strike is three changes (the two sentences' own breaks, then the paragraphs), so three places.
    for (const [g, places] of [
      [G, 3],
      [G_PLANK, 1],
    ] as const) {
      const { units } = draw([g]);
      expect(units).toHaveLength(places);
      expect(added(units.flat())).not.toContain(school);
      expect(
        flat(
          units
            .flat()
            .map((b) => read(b)[2])
            .join(" "),
        ),
      ).toContain(adopted(645));
    }
    expect(draw([G_PLANK]).units[0]!.map(read)[0]).toEqual([3, "", "3.9 Libraries"]);
  });

  it("draws what is added at the end of a struck run", () => {
    const { units } = draw([A, E, F, G]);
    const text = units.map(added).join(" ");
    for (const line of [school, wholly, "Museums", ...museum]) expect(text).toContain(line);
  });

  const additions = (s: Segment) =>
    (s.kind === "edit" ? s.lines : s.kind === "conflict" ? s.sides.flatMap((x) => x.lines) : [])
      .map((l) => flat(plainLine(l)))
      .filter((l) => l && !base.some((b) => flat(plainLine(b)) === l));
  /** Everything a unit can show as new: its own added words, and each competing version's. */
  const shows = (blocks: DrawnBlock[]) =>
    flat(
      blocks
        .flatMap((b) => b.pieces)
        .map((p) => (p.kind === "versions" ? p.sides.flatMap((s) => s.lines.map(plainLine)).join(" ") : words(p.parts, "del")))
        .join(" "),
    );

  for (const g of [G, G_PLANK])
    it(`draws every addition once, whichever of the four are shown (G strikes from line ${g[1].at(-1)![0]})`, () => {
      const all = [A, E, F, g];
      for (let mask = 1; mask < 16; mask++) {
        const chosen = all.filter((_, i) => mask & (1 << i));
        const { segments, units } = draw(chosen);
        for (const line of segments.flatMap(additions))
          expect(units.filter((u) => shows(u).includes(line)).length, `${chosen.map((p) => p[0]).join("")}: ${line}`).toBe(1);
      }
    });

  // Hide and the switches: the units stay those of everything on the screen, only the drawing drops the hidden ones.
  for (const g of [G, G_PLANK])
    it(`draws every shown addition once while others are hidden (G strikes from line ${g[1].at(-1)![0]})`, () => {
      const all = [A, E, F, g];
      const edits = new Map(all);
      const units = shownUnits(textBlocks(base), groupHunks(mergeEdits(base, all).segments));
      for (let mask = 1; mask < 16; mask++) {
        const chosen = all.filter((_, i) => mask & (1 << i));
        const { segments } = mergeEdits(base, chosen);
        const drawn = units.map((u) => drawnBlocks(base, [u.lo, u.hi], segments, edits));
        for (const line of segments.flatMap(additions))
          expect(drawn.filter((u) => shows(u).includes(line)).length, `${chosen.map((p) => p[0]).join("")}: ${line}`).toBe(1);
      }
    });

  const versionsOf = (blocks: DrawnBlock[]) =>
    blocks.flatMap((b) => b.pieces).filter((p): p is Extract<DrawnPiece, { kind: "versions" }> => p.kind === "versions");
  const headed = (blocks: DrawnBlock[]) => blocks.map((b) => [b.level, read(b)[1]]);

  it("draws a whole-plank strike that meets the others as headings and paragraphs, contested", () => {
    const { units } = draw([A, E, F, G_PLANK]);
    expect(units).toHaveLength(1);
    const blocks = units[0]!;
    expect(headed(blocks)).toEqual([
      [3, "3.9 Libraries"],
      [0, `${adopted(639)} ${adopted(640)}`],
      [0, `${adopted(642)} ${adopted(643)}`],
      [0, adopted(645)],
      // What A and F add stands beside the stack: they pass whichever version does.
      [0, school],
      [3, "Museums"],
      [0, museum.join(" ")],
    ]);
    const pieces = versionsOf(blocks);
    expect(pieces.every((p) => p.sides.length === 2 && p.of![0] === 636)).toBe(true);
    // One control for the whole stack, after its last block.
    expect(pieces.filter((p) => !p.quiet)).toEqual([blocks[3]!.pieces.at(-1)]);

    const { of, sides } = pieces[0]!;
    const version = (id: string) =>
      versionBlocks(
        base,
        of!,
        sides.find((s) => s.id === id)!,
      ).map((b) => [b.level, words(b.parts, "del")] as const);
    for (const { id } of sides) for (const [, words] of version(id)) expect(words, id).not.toContain("#");
    expect(version("E").map(([level]) => level)).toEqual([3, 0, 0, 0]);
    expect(version("E")[1]![1]).toBe(`${wholly} ${adopted(640)}`);
    expect(version("G")[0]).toEqual([3, ""]);
  });

  // The round's own strike: the heading through the blank line before 3.10.
  const G_FILED: Proposal = ["G", [[637, 647, []]]];
  /** The contested plank's heading and sentences, as stored. */
  const plank = () =>
    base
      .slice(637, 646)
      .filter((l) => l.trim())
      .map(plainLine);
  const changed = (blocks: ReturnType<typeof versionBlocks>, change: "del" | "ins") =>
    blocks.flatMap((b) => b.parts.filter((p) => p.change === change)).map((p) => words([p], change === "ins" ? "del" : "ins"));

  it("draws a version that only adds a sentence as that one insertion in the plank", () => {
    const { of, sides } = versionsOf(draw([A, E, F, G_FILED]).units.flat())[0]!;
    const a = versionBlocks(
      base,
      of!,
      sides.find((s) => s.id === "A")!,
    );
    expect(a.map((b) => b.level)).toEqual([3, 0, 0, 0]);
    expect(changed(a, "del")).toEqual([]);
    expect(changed(a, "ins")).toEqual([school]);
    expect(flat(a.map((b) => words(b.parts, "del")).join(" "))).toBe([...plank(), school].join(" "));
  });

  const version = (lines: string[]) => versionBlocks(base, [637, 647], { id: "A", lines });
  const kept = base.slice(637, 647);

  it("draws a version that strikes one sentence as that one deletion, in its paragraph", () => {
    const v = version(kept.filter((l) => l !== base[640]));
    expect(v.map((b) => [b.level, b.line])).toEqual([
      [3, 637],
      [0, 639],
      [0, 642],
      [0, 645],
    ]);
    expect(changed(v, "del")).toEqual([adopted(640)]);
    expect(changed(v, "ins")).toEqual([]);
    expect(flat(v.map((b) => words(b.parts, "ins")).join(" "))).toBe(plank().join(" "));
  });

  it("draws a version that adds a sentence and changes a word in another as those two changes", () => {
    const v = version(kept.flatMap((l) => (l === base[639] ? [l.replace("100%", "entirely"), school] : [l])));
    expect(v.map((b) => [b.level, b.line])).toEqual([
      [3, 637],
      [0, 639],
      [0, 642],
      [0, 645],
    ]);
    expect(changed(v, "del")).toEqual(["100%"]);
    expect(changed(v, "ins")).toEqual(["entirely", school]);
    expect(words(v[1]!.parts, "del")).toBe(`${adopted(639).replace("100%", "entirely")} ${school} ${adopted(640)}`);
  });

  it("draws the meeting's version in place of the adopted blocks", () => {
    const blocks = draw([A, E, F, G_PLANK]).units[0]!;
    expect(withItem(blocks, base, undefined)).toEqual(blocks);
    const now = withItem(blocks, base, "E");
    expect(now.filter((b) => b.level).map((b) => [b.level, b.line])).toEqual([
      [3, 637],
      [3, null],
    ]);
    expect(versionsOf(now).every((p) => p.shows && p.sides.length === 2)).toBe(true);
    expect(versionsOf(now).filter((p) => !p.quiet)).toEqual([now[3]!.pieces.at(-1)]);
  });
});

// The proposal page: "Proposed wording", its Redline tab, and the clean text.
describe("3.9 Libraries on a proposal's own page", () => {
  const structure = { level1: "Section", level2: "Plank", numbering: "decimal", level2_marker: "N", item_markers: [] } as const;
  const page = (...chosen: Proposal[]) => {
    const merged = mergeEdits(base, chosen);
    const segments = numberedSegments(merged.segments, projectNumbering(base, { ...structure, item_markers: [] }, merged));
    return { segments, hunks: proposedHunks(base, segments) };
  };
  const linesOf = (s: Segment) => (s.kind === "edit" ? s.lines : []);

  // As the round filed it, and as the last-paragraph shape leaves the next heading adjacent.
  for (const [from, to] of [
    [636, 646],
    [637, 647],
  ] as const)
    it(`names a struck plank by its own heading, not the renumbered one after it (strike ${from}-${to})`, () => {
      const { segments, hunks } = page(["G", [[from, to, []]]]);
      const [strike, next] = hunks;
      expect(strike!.segments).toHaveLength(1);
      expect(removedHeadingOf(base, strike!)).toBe("3.9 Libraries");
      expect(proposedWording(base, strike!, true).removed).toBe(true);
      expect(renumberedFrom(base, strike!)).toEqual([]);
      expect(renumberedFrom(base, next!)).toEqual(["3.10 Science"]);
      expect(next!.segments.flatMap(linesOf)).toEqual(["### 3.9 Science"]);
      expect(hunkContext(base, segments, strike!)).toEqual(["## 3. The Community"]);
      // The Redline tab groups with `groupHunks`: the strike is still there with the plank's heading in it.
      expect(groupHunks(segments)[0]).toMatchObject({ baseStart: from, baseEnd: to, segments: [{ lines: [] }] });
    });

  it("shows an inserted blank line as the two paragraphs it makes, and only the real strike as removed", () => {
    const { segments, hunks } = page(G);
    const shown = hunks.map((h) => proposedWording(base, h, true));
    expect(shown.map((w) => w.removed)).toEqual([false, false, true]);
    expect(shown.slice(0, 2).map((w) => w.lines)).toEqual([
      [base[639], "", base[640]],
      [base[642], "", base[643]],
    ]);
    expect(cleanPieces(base, segments).flatMap((p) => (p.kind === "changed" ? [p.lines] : []))).toEqual([
      [base[639], "", base[640]],
      [base[642], "", base[643]],
      [],
    ]);
  });

  it("does not take a blank line added where there is one already for a removal", () => {
    const { segments, hunks } = page(["G", [[641, 641, [""]]]]);
    expect(hunks).toEqual([]);
    expect(cleanPieces(base, segments).filter((p) => p.kind === "changed")).toEqual([]);
  });

  it("does not print a new plank under the plank before it", () => {
    const { segments, hunks } = page(F);
    expect(hunks[0]!.segments).toHaveLength(1);
    expect(hunkContext(base, segments, hunks[0]!)).toEqual(["## 3. The Community"]);
    // Nor is it shown beside the last paragraph of the plank before it; added sentences are.
    expect(ownHeading(base, hunks[0]!)).toBe("### 3.10 Museums");
    const added = page(A);
    expect(ownHeading(base, added.hunks[0]!)).toBeUndefined();
    // A new section (`## `) stands under nothing.
    const section = page(["F", [[647, 647, ["## Culture", ""]]]]);
    expect(hunkContext(base, section.segments, section.hunks[0]!)).toEqual([]);
  });

  it("counts only planks left whole between two changes, in the document's own word", () => {
    const label = (start: number, end: number) => unchangedLabel(base, start, end, { ...structure, item_markers: [] });
    // The rest of 3.9 and the start of 3.10: no plank is whole.
    expect(label(640, 650)).toBe("unchanged text");
    expect(label(637, 647)).toBe("1 unchanged plank");
    const two = base.findIndex((l, i) => i > 647 && /^#{2,3} /.test(l));
    expect(label(637, two)).toBe("2 unchanged planks");
  });
});
