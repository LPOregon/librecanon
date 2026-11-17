// The assembler against the Python reference (tools/check_seed.py, SPEC §7 "Parity check"): D1 in, the same edits and rebase results out.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { load } from "js-yaml";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { editsOf, type Edit } from "../src/core/merge/difflib";
import { splitlines } from "../src/core/merge/merge";
import { addProposal, addSet, setDocument } from "./seedD1";
import { assembleSnapshot } from "./snapshot";
import { openTestDb, type TestDb } from "./testdb";

const app = resolve(import.meta.dirname, "..");
const root = resolve(app, "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
beforeEach(() => t.reset());

/** The full text a proposal has once `edits` are applied to `base` (inverse of editsOf). */
function applyEdits(base: string, edits: Edit[]): string {
  const lines = splitlines(base);
  for (const [i1, i2, rep] of [...edits].reverse()) lines.splice(i1, i2 - i1, ...rep);
  return lines.join("\n") + "\n";
}

type OracleSet = { id: string; config: Record<string, unknown>; documents: Array<{ id: string; base: { text: string } }>; proposals: Array<{ id: string; number: number; title: string; alternatives: string[]; edits: Record<string, Edit[]> }> };

describe("edits of the seed proposals", () => {
  const snapshotPath = resolve(app, "public/data/snapshot.json");
  it.skipIf(!existsSync(snapshotPath))("match tools/build_snapshot_local.py, for every proposal of both seed sets", async () => {
    const oracle = JSON.parse(readFileSync(snapshotPath, "utf8")) as { sets: OracleSet[] };
    for (const [i, set] of oracle.sets.entries()) {
      await addSet(t.db, set.id, set.config, i);
      for (const d of set.documents) await setDocument(t.db, set.id, d.id, d.base.text);
      for (const p of set.proposals) {
        const base = new Map(set.documents.map((d) => [d.id, d.base.text]));
        const changes = Object.fromEntries(Object.entries(p.edits).map(([doc, edits]) => [doc, applyEdits(base.get(doc) ?? "", edits)]));
        // Proposal numbers are unique across the instance, and both seed sets start at 1.
        await addProposal(t.db, { set: set.id, id: p.id, number: i * 1000 + p.number, title: p.title, alternatives: p.alternatives, changes });
      }
    }
    const got = await assembleSnapshot(t.db);
    expect(got.sets.map((s) => s.id)).toEqual(oracle.sets.map((s) => s.id));
    let compared = 0;
    for (const set of oracle.sets) {
      const mine = got.sets.find((s) => s.id === set.id);
      expect(mine?.documents.map((d) => [d.id, d.base.text])).toEqual(set.documents.map((d) => [d.id, d.base.text]));
      for (const p of set.proposals) {
        const q = mine?.proposals.find((x) => x.id === p.id);
        expect(q?.behind, `${set.id}#${p.id} is not behind`).toBeUndefined();
        expect(q?.edits, `${set.id}#${p.id} edits`).toEqual(p.edits);
        compared++;
      }
    }
    expect(compared).toBeGreaterThanOrEqual(21);
  });
});

type Scenario = { id: string; result: string; documents: Record<string, { result: string; edits: Edit[] }> };

describe("rebase scenarios of fixtures/lpo-2027", () => {
  const fixtures = resolve(root, "fixtures/lpo-2027");
  const scenarios = JSON.parse(readFileSync(resolve(fixtures, "rebase.json"), "utf8")) as Scenario[];
  const seeded = load(read("seed/lpo-2027.yml")) as { rebases: Array<{ id: string; parent?: string }> };
  const text = (id: string, doc: string, name: "old" | "new" | "proposal") => readFileSync(resolve(fixtures, "rebase", id, doc, `${name}.md`), "utf8");

  it("covers the six scenarios of the seed", () => expect(scenarios.map((s) => s.id).sort()).toEqual(seeded.rebases.map((r) => r.id).sort()));

  it.each(scenarios.map((s) => [s.id, s] as const))("%s", async (id, scenario) => {
    const stacked = seeded.rebases.find((r) => r.id === id)?.parent !== undefined;
    const docs = Object.keys(scenario.documents);
    await addSet(t.db);
    // Written on `old`; then the base moves to `new`: the adopted text, or, for a stack, the parent's next revision.
    for (const d of docs) await setDocument(t.db, "lpo", d, stacked ? text(id, d, "new") : text(id, d, "old"));
    if (stacked) {
      const old = Object.fromEntries(docs.map((d) => [d, text(id, d, "old")]));
      await addProposal(t.db, { id: "P", number: 1, changes: old });
      await addProposal(t.db, { id: "P.a1", number: 2, parent: "P", changes: Object.fromEntries(docs.map((d) => [d, text(id, d, "proposal")])) });
      await addProposal(t.db, { id: "P", number: 1, rev: 2, changes: Object.fromEntries(docs.map((d) => [d, text(id, d, "new")])) });
    } else {
      await addProposal(t.db, { id: "P", number: 1, changes: Object.fromEntries(docs.map((d) => [d, text(id, d, "proposal")])) });
      for (const d of docs) await setDocument(t.db, "lpo", d, text(id, d, "new"));
    }
    const p = (await assembleSnapshot(t.db)).sets[0]?.proposals.find((x) => x.id === (stacked ? "P.a1" : "P"));
    expect(p?.behind?.result).toBe(scenario.result);
    expect(p?.edits).toEqual(Object.fromEntries(docs.map((d) => [d, scenario.documents[d]?.edits ?? []])));
  });

  // The fixtures put the adopted text equal to the parent's; here the parent also changes the adopted text, as a real stack does.
  const stackedScenarios = scenarios.filter((s) => seeded.rebases.find((r) => r.id === s.id)?.parent !== undefined);
  it.each(stackedScenarios.map((s) => [s.id, s] as const))("%s, when the parent has changes of its own", async (id, scenario) => {
    const docs = Object.keys(scenario.documents);
    const adopted = Object.fromEntries(docs.map((d) => [d, text(id, d, "old").replace(/^.*\n/, "# Adopted heading\n")]));
    await addSet(t.db);
    for (const d of docs) await setDocument(t.db, "lpo", d, adopted[d] ?? "");
    await addProposal(t.db, { id: "P", number: 1, changes: Object.fromEntries(docs.map((d) => [d, text(id, d, "old")])) });
    await addProposal(t.db, { id: "P.a1", number: 2, parent: "P", changes: Object.fromEntries(docs.map((d) => [d, text(id, d, "proposal")])) });
    await addProposal(t.db, { id: "P", number: 1, rev: 2, changes: Object.fromEntries(docs.map((d) => [d, text(id, d, "new")])) });
    const [parent, child] = (await assembleSnapshot(t.db)).sets[0]?.proposals ?? [];
    expect(parent?.edits).toEqual(Object.fromEntries(docs.map((d) => [d, editsOf(splitlines(adopted[d] ?? ""), splitlines(text(id, d, "new")))])));
    expect(child?.behind?.result).toBe(scenario.result);
    // The reference's rebase edits are against the parent's new text; applied to it they give the child's effective text.
    expect(child?.edits).toEqual(
      Object.fromEntries(docs.map((d) => [d, scenario.documents[d]?.result === "conflict" ? [] : editsOf(splitlines(adopted[d] ?? ""), splitlines(applyEdits(text(id, d, "new"), scenario.documents[d]?.edits ?? [])))])),
    );
  });
});
