import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { rebaseProposal } from "./compute";
import { inputProblems, mergedProblems } from "./merge/blank-lines";
import { splitlines, type Edit } from "./merge/merge";

// rebaseProposal() is the compute-level entry to the merge port: same
// golden rebase.json (`npm run fixtures`), same fixtures the merge tests use
// (SPEC.md §13). Brief cases covered by the seed scenarios: typo fix far from
// the change (rebased), fix inside a rewritten sentence (conflict), identical
// change (empty), adjacent-sentence edits (rebased), stacked child in the
// same sentence as the parent revision (conflict).
const root = (p: string) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
const read = (p: string) => readFileSync(root(p), "utf-8");

type RebaseFixture = { id: string; result: string; documents: Record<string, { result: string; edits: Edit[] | null }> };

describe("rebaseProposal", () => {
  const fixtures = "fixtures/birthday-party-2027";
  const scenarios: RebaseFixture[] = JSON.parse(read(`${fixtures}/rebase.json`));

  it("has scenarios covering every result", () => {
    expect(new Set(scenarios.map((s) => s.result))).toEqual(new Set(["rebased", "conflict", "empty"]));
  });

  const applyEdits = (base: string[], edits: Edit[]) =>
    edits.reduceRight((lines, [i1, i2, rep]) => [...lines.slice(0, i1), ...rep, ...lines.slice(i2)], base);

  for (const want of scenarios) {
    it(want.id, () => {
      for (const [doc, exp] of Object.entries(want.documents)) {
        const text = (name: string) => read(`${fixtures}/rebase/${want.id}/${doc}/${name}.md`);
        const [oldBase, newBase, proposal] = [text("old"), text("new"), text("proposal")];
        for (const t of [oldBase, newBase, proposal]) expect(inputProblems(splitlines(t))).toEqual([]);
        const got = rebaseProposal(oldBase, newBase, proposal);
        if (got.text)
          expect(mergedProblems(splitlines(got.text), [splitlines(oldBase), splitlines(newBase), splitlines(proposal)])).toEqual([]);

        expect(got.result).toBe(exp.result);
        expect(got.edits).toEqual(exp.edits);
        // The edits are against the new base and must rebuild the rebased text.
        if (got.edits && got.text) expect(splitlines(got.text)).toEqual(applyEdits(splitlines(newBase), got.edits));
      }
    });
  }
});
