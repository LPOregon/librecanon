// The round's own strike of LPRC platform 3.9, as it was filed: opened for editing and saved unchanged.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { SetSnapshot, SnapProposal } from "./snapshot";
import { editsOf } from "./merge/difflib";
import { splitlines } from "./merge/merge";
import { effectiveText } from "./edit/draft";
import { changedSeeds } from "./edit/selection";
import { spliceRange, wordingOf } from "./edit/split";
import { struckRange } from "./edit/workbench";

const text = readFileSync(new URL("../../texts/lprc/platform.md", import.meta.url), "utf8");

for (const [from, to] of [
  [636, 646],
  [637, 647],
] as const)
  it(`opens the struck plank on the place it was and keeps it struck (strike ${from}-${to})`, () => {
    const p = { id: "G", number: 1, title: "G", state: "open", edits: { d: [[from, to, []]] } } as unknown as SnapProposal;
    const set = {
      id: "s",
      config: {},
      editions: [],
      proposals: [p],
      documents: [{ id: "d", base: { sha: "sha1", text } }],
    } as unknown as SetSnapshot;
    const [seed, ...rest] = changedSeeds(set, p, "d");
    expect(rest).toEqual([]);
    expect([seed!.start, seed!.end]).toEqual([from, from]);
    expect(struckRange(p.edits["d"]!, [seed!.start, seed!.end], splitlines(text))).toEqual([from, to]);
    const lines = splitlines(effectiveText(set, p, "d"));
    const saved = spliceRange(lines, seed!.start, seed!.end, wordingOf(lines, seed!.start, seed!.end));
    expect(editsOf(splitlines(text), saved)).toEqual(editsOf(splitlines(text), lines));
  });
