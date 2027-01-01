import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { drawnBlocks, type DrawnBlock, type DrawnPiece, type OwnedPart } from "./drawn";
import { mergedLines, mergeEdits, splitlines, type Edit } from "./merge/merge";
import { paragraphAt, plainLine } from "./outline";
import { bodyStart, editBlocks, passageBlocks } from "./redline";
import type { Snapshot } from "./snapshot";

const set = (JSON.parse(readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf8")) as Snapshot).sets.find(
  (s) => s.id === "birthday-party",
)!;
const doc = set.documents[0]!;
const base = splitlines(doc.base.text);
const all = set.proposals.map((p): [string, Edit[]] => [p.id, p.edits[doc.id]!]);
const only = (...ids: string[]) => all.filter(([id]) => ids.includes(id));

const draw = (chosen: Array<[string, Edit[]]>) =>
  drawnBlocks(base, [bodyStart(base), base.length], mergeEdits(base, chosen).segments, new Map(chosen));

const textOf = (parts: OwnedPart[]) => parts.flatMap((p) => p.tokens.map((t) => ("blank" in t ? `[[${t.blank}]]` : t.text))).join("");
const flat = (lines: string[]) => lines.join(" ").replace(/\s+/g, " ").trim();
/** One side of the redline; a stack of versions reads as the adopted words. */
const side = (blocks: DrawnBlock[], change: "del" | "ins") =>
  flat(
    blocks.flatMap((b) =>
      b.pieces.map((p) =>
        p.kind === "versions" ? base.slice(...p.base).join(" ") : textOf(p.parts.filter((x) => x.change === "same" || x.change === change)),
      ),
    ),
  );
const reading = (lines: string[]) =>
  flat(
    lines
      .slice(bodyStart(lines))
      .filter((l) => !l.startsWith("# "))
      .map(plainLine),
  );
const partsPieces = (blocks: DrawnBlock[]) =>
  blocks.flatMap((b) => b.pieces).filter((p): p is Extract<DrawnPiece, { kind: "parts" }> => p.kind === "parts");

describe("drawnBlocks on the birthday-party proposals", () => {
  it("keeps the adopted text whole under all of them", () => {
    expect(all).toHaveLength(18);
    expect(side(draw(all), "del")).toBe(reading(base));
  });

  it("reads each proposal alone as its merged text", () => {
    for (const [id] of all) expect(side(draw(only(id)), "ins"), id).toBe(reading(mergedLines(base, mergeEdits(base, only(id)))!));
  });

  it("rebuilds every line two proposals compose", () => {
    let composed = 0;
    for (const [a] of all)
      for (const [b] of all) {
        const chosen = only(a, b);
        const blocks = draw(chosen);
        for (const s of mergeEdits(base, chosen).segments) {
          if (s.kind !== "edit" || !s.composed) continue;
          s.lines.forEach((line, k) => {
            const piece = partsPieces(blocks).find((p) => p.base[0] === s.base[0] + k && p.base[1] === s.base[0] + k + 1)!;
            expect(textOf(piece.parts.filter((p) => p.change !== "del")), `${a}+${b}`).toBe(plainLine(line));
            composed++;
          });
        }
      }
    expect(composed).toBeGreaterThan(0);
  });

  it("credits each changed word in a shared sentence to one proposal", () => {
    const piece = partsPieces(draw(all)).find((p) => p.base[0] === 244)!;
    const changed = piece.parts.filter((p) => p.change !== "same");
    for (const part of changed) expect(part.owners).toHaveLength(1);
    expect(new Set(changed.flatMap((p) => p.owners))).toEqual(new Set(["3", "3a"]));
  });

  it("stacks the two collisions as versions", () => {
    const versions = draw(all)
      .flatMap((b) => b.pieces)
      .filter((p) => p.kind === "versions");
    expect(versions.map((p) => [p.base, p.sides.map((s) => s.id)])).toEqual([
      [
        [247, 248],
        ["4.2", "4.3", "4.4"],
      ],
      [
        [260, 262],
        ["5", "5-alt"],
      ],
    ]);
  });

  it("puts a competing version's added sentence in its version, not in the text as if it passed either way", () => {
    const blocks = draw(only("5", "5-alt"));
    expect(partsPieces(blocks).flatMap((p) => p.parts.filter((x) => x.change !== "same"))).toEqual([]);
    const sides = blocks.flatMap((b) => b.pieces).flatMap((p) => (p.kind === "versions" ? p.sides : []));
    expect(sides.map((s) => [s.id, s.lines.length, s.lines[0]!.startsWith("Nobody may be nominated")])).toEqual([
      ["5", 2, true],
      ["5-alt", 3, false],
    ]);
  });

  it("gives a new section and a retitled article blocks of their own", () => {
    const added = draw(only("9")).find((b) => b.level === 3 && b.line === null)!;
    expect(textOf(partsPieces([added])[0]!.parts)).toBe("Sec. 6. Absences and Vacated Seats");
    const retitled = draw(only("3")).find((b) => b.level === 2 && b.line === 242)!;
    expect(partsPieces([retitled])[0]!.parts.map((p) => p.change)).toEqual(expect.arrayContaining(["del", "ins"]));
  });

  it("keeps the paragraphs around an added section and inside a split line", () => {
    const [start, end] = paragraphAt(base, 155)!;
    const before = draw(only("9")).find((b) => b.line === start)!;
    expect(before.pieces.map((p) => p.base[0])).toEqual(Array.from({ length: end - start }, (_, k) => start + k));
    const added = draw(only("9")).filter((b) => b.line === null);
    expect(added.map((b) => b.level)).toEqual([3, 0, 0]); // its last two sentences are one paragraph
    const split = draw(only("8")).filter((b) => b.pieces.some((p) => p.base[0] === 14));
    expect(split.length).toBeGreaterThan(1);
    expect(split.map((b) => b.line)).toEqual([14, ...split.slice(1).map(() => null)]);
  });

  it("keeps a blank as one token", () => {
    const blanks = partsPieces(draw(only("4.1"))).flatMap((p) => p.parts.flatMap((x) => x.tokens.filter((t) => "blank" in t)));
    expect(blanks).toEqual([{ blank: "X" }]);
  });
});

it("keeps a new section's Markdown bullets on lines of their own", () => {
  const lines = ["## A", "Text."];
  const segments = [
    { kind: "base" as const, base: [0, 2] as [number, number] },
    { kind: "edit" as const, base: [2, 2] as [number, number], lines: ["", "### B", "Lead:", "- one", "- two"], from: ["1"] },
  ];
  const blocks = drawnBlocks(lines, [0, 2], segments, new Map());
  const read = blocks.map((b) =>
    b.pieces
      .flatMap((p) => (p.kind === "parts" ? p.parts : []))
      .flatMap((p) => p.tokens.map((t) => ("text" in t ? t.text : "")))
      .join(""),
  );
  expect(read).toEqual(["A", "Text.", "B", "Lead:", "- one", "- two"]);
});

describe("bullets in proposed wording", () => {
  const text = (b: DrawnBlock) =>
    b.pieces.map((p) => textOf(p.kind === "parts" ? p.parts.filter((x) => x.change !== "del") : []).trim()).join(" ");
  const drawWith = (lines: string[], edit: Edit) =>
    drawnBlocks(lines, [0, lines.length], mergeEdits(lines, [["W", [edit]]]).segments, new Map([["W", [edit]]]));

  it("each stand in a paragraph of their own, with a blank line before the list or without one", () => {
    const added = ["Batteries:", "• One.", "• Two."];
    const cut = passageBlocks(["## A"], ["## A", "", ...added])!.slice(1);
    expect(cut).toHaveLength(3);
    const after = drawWith(["## A", "Text."], [2, 2, ["", ...added]]);
    expect(after.map((b) => text(b))).toEqual(["A", "Text.", ...added]);
    expect(after.map((b) => b.line)).toEqual([0, 1, null, null, null]);
    const joined = drawWith(["## A", "Text.", "", "Last."], [2, 2, added]);
    expect(joined.map((b) => text(b))).toEqual(["A", "Text. Batteries:", "• One.", "• Two.", "Last."]);
  });
  it("a bullet replaced by a bullet is one paragraph", () => {
    const blocks = drawWith(["## A", "• One is old.", "• Two."], [1, 2, ["• One is new."]]);
    expect(blocks.map((b) => text(b))).toEqual(["A", "• One is new.", "• Two."]);
    expect(blocks.map((b) => b.line)).toEqual([0, 1, 2]);
  });
  it("nothing joins an added bullet", () => {
    const blocks = drawWith(["## A", "One.", "Two."], [2, 2, ["• Bullet."]]);
    expect(blocks.map((b) => text(b))).toEqual(["A", "One.", "• Bullet.", "Two."]);
  });
});

describe("a sentence two proposals compose", () => {
  const changesOf = (...ids: string[]) => partsPieces(draw(only(...ids))).filter((p) => p.parts.some((x) => x.owners.length > 0));

  it("credits each change to the proposal that made it", () => {
    // The notice sentence is the one both change; each changes other sentences alone.
    const [shared] = changesOf("4.2", "4.4").filter((p) => ["4.2", "4.4"].every((id) => p.parts.some((x) => x.owners.join() === id)));
    const parts = shared!.parts;
    const by = (id: string) => textOf(parts.filter((p) => p.change === "ins" && p.owners.join() === id));
    expect([by("4.2"), by("4.4")]).toEqual(["forty-five", "email"]);
  });

  it("redraws one with too little left standing, and gives each proposal's own wording of it", () => {
    const [piece] = changesOf("4.0", "4.2").filter((p) => p.sides);
    expect(piece!.sides!.map((s) => s.id)).toEqual(["4.0", "4.2"]);
    const changed = piece!.parts.filter((p) => p.change !== "same");
    expect(changed.map((p) => p.change)).toEqual(["del", "ins"]);
    expect(changed.every((p) => p.owners.join() === "4.0,4.2")).toBe(true);
    expect(changesOf("4.2", "4.4").some((p) => p.sides)).toBe(false);
  });

  it("is credited the same way where Combined draws it", () => {
    const chosen = only("4.2", "4.4");
    const s = mergeEdits(base, chosen).segments.find((x) => x.kind === "edit" && x.composed);
    if (s?.kind !== "edit") throw new Error("no composed edit");
    const parts = editBlocks(base.slice(...s.base), s, true, undefined, new Map(chosen)).flatMap((b) => b.parts);
    expect(textOf(parts.filter((p) => p.change === "ins" && p.owners?.join() === "4.4") as OwnedPart[])).toBe("email");
  });
});
