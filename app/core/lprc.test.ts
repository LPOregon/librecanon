// The LPRC Platform fixture (texts/lprc, SPEC.md §17): a long decimal-numbered Plank document run through merge, numbering and citations.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { merge, splitlines } from "./merge/merge";
import { projectNumbering } from "./structuralNumbering";
import type { DocStructure } from "./snapshot";

const root = resolve(import.meta.dirname, "../..");
const text = (path: string) => readFileSync(resolve(root, path), "utf8");
const structure: DocStructure = { level1: "Section", level2: "Plank", numbering: "decimal", level2_marker: "N", item_markers: ["a."] };
const base = splitlines(text("texts/lprc/platform.md"));
const proposal = (id: string) => splitlines(text(`fixtures/lprc-2026/platform/${id}.md`));
const select = (ids: string[]) =>
  merge(
    base,
    ids.map((id): [string, string[]] => [id, proposal(id)]),
  );

it("renumbers the planks after a deleted plank and leaves earlier ones alone", () => {
  const { provisions, cleanLines } = projectNumbering(base, structure, select(["3"]));
  expect(cleanLines).not.toBeNull();
  const label = (adopted: string) => provisions.find((p) => p.adoptedLabel === adopted);
  expect(label("3.9")).toMatchObject({ resultLabel: null });
  expect(label("3.10")).toMatchObject({ resultLabel: "3.9" });
  expect(label("3.19")).toMatchObject({ resultLabel: "3.18" });
  expect(label("3.8")).toMatchObject({ resultLabel: "3.8" });
  expect(label("4.1")).toMatchObject({ resultLabel: "4.1" });
});

it("renumbers the planks when a section is inserted after the unnumbered Statement and Preamble", () => {
  const { provisions, cleanLines } = projectNumbering(base, structure, select(["5"]));
  expect(cleanLines).not.toBeNull();
  const label = (adopted: string) => provisions.find((p) => p.adoptedLabel === adopted);
  expect(label("3.")).toMatchObject({ resultLabel: "3." });
  expect(label("4.")).toMatchObject({ resultLabel: "5." });
  expect(label("4.3")).toMatchObject({ resultLabel: "5.3" });
  expect(label("6.")).toMatchObject({ resultLabel: "7." });
});
