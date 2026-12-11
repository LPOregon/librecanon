// Writes the golden fixtures under fixtures/<set>/ from the TypeScript merge, the only implementation (CLAUDE.md "Ground truth"):
// each proposal's text per document, combos.json, rebase.json with its rebase/ texts, and seed-import.json (the result of the real seed import).
// Run with `npm run fixtures`, then READ THE DIFF: it is the review of whatever rule changed. A scenario that misses its `expect` fails here.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { load } from "js-yaml";
import { afterAll, beforeAll, expect, it } from "vitest";
import { fingerprint } from "../core/members";
import { editsOf } from "../core/merge/difflib";
import { inputProblems, mergedProblems } from "../core/merge/blank-lines";
import { combinedStatus, merge, mergedLines, rebase, splitlines, statusOf } from "../core/merge/merge";
import { assembleSnapshot } from "./snapshot";
import { addMember } from "./seedD1";
import { KEY, NOW, writeKit } from "./testkit";
import { openTestDb, type TestDb } from "./testdb";

const root = resolve(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const ADMIN = "fixture-admin@example.org";

/** The combinations the birthday-party seed exercises (a seed's own `combos:` replaces them). */
const COMBOS = [
  ["2", "7"], // same section, different sentences: clean
  ["2", "7", "9"], // 2 and 9 both insert at end of Art. VII: soft (auto-ordered)
  ["9", "7", "2"], // swapped order, same result: 9 opens with a heading, which sorts after plain text
  ["3", "4.0"], // adjacent sentences: clean (git would conflict)
  ["3", "4.2"],
  ["3", "3a"], // different words of one sentence: composed
  ["4.0", "4.1"], // textually clean, but declared alternatives
  ["4.0", "4.2"], // different words of one sentence: composed
  ["4.2", "4.3"], // same words: conflict
  ["4.2", "4.4"], // different words of one sentence: composed
  ["4.1", "6"], // replace a sentence + insert right after it: clean (adjacent)
  ["4.2", "6"],
  ["5", "5-alt"], // alternatives and textual conflict
  ["1", "1a"],
  ["1a", "1b", "1c"],
  ["2", "3", "3a", "4.2", "6", "7", "8", "9"],
];

type Edit = { doc?: string; find: string; replace: string };
type Seed = {
  proposals: Array<{ id: string; parent?: string; edits: Edit[]; alternatives?: string[] }>;
  combos?: string[][];
  rebases?: Array<{
    id: string;
    proposal?: string;
    parent?: string;
    main?: Edit[];
    main_is?: string;
    edits?: Edit[];
    expect?: { result?: string; edits_unchanged?: boolean; contains?: string[] };
  }>;
};
type Texts = Record<string, string>; // document id → text

/** A proposal's edits applied to each document; each `find` must occur exactly once (a seed that breaks that is refused at import too). */
function apply(base: Texts, edits: Edit[]): Texts {
  const ids = Object.keys(base);
  const out = { ...base };
  for (const e of edits) {
    const doc = e.doc || (ids.length === 1 ? ids[0] : undefined);
    expect(doc !== undefined && doc in out, `edit needs \`doc:\` to be one of ${ids}, got ${e.doc}`).toBe(true);
    const n = out[doc!]!.split(e.find).length - 1;
    expect(n, `find occurs ${n} times: ${e.find.slice(0, 80)}`).toBe(1);
    out[doc!] = out[doc!]!.replace(e.find, () => e.replace);
  }
  return out;
}

const json = (value: unknown) => JSON.stringify(value, null, 1) + "\n";
const lines = (t: Texts, d: string) => splitlines(t[d]!);

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
  await t.reset();
  await addMember(t.db, { fingerprint: await fingerprint(ADMIN, KEY), name: "Fixture Admin", admin: true });
});
afterAll(() => t.dispose());

const SETS = [
  { fixtures: "fixtures/birthday-party-2027", texts: "texts/birthday-party", seed: "seed/birthday-party-2027.yml" },
  { fixtures: "fixtures/lp-national-2026", texts: "texts/lp-national", seed: "seed/lp-national-2026-test.yml" },
  { fixtures: "fixtures/lprc-2026", texts: "texts/lprc", seed: "seed/lprc-test.yml" },
] as const;

for (const set of SETS) {
  it(`writes ${set.fixtures}: proposal texts, combos.json and rebase fixtures`, () => {
    const seed = load(read(set.seed)) as Seed;
    const config = load(read(`${set.texts}/config.yml`)) as { documents: Array<{ id: string; file: string }> };
    const ids = config.documents.map((d) => d.id);
    const base: Texts = Object.fromEntries(config.documents.map((d) => [d.id, read(`${set.texts}/${d.file}`)]));
    for (const d of ids) expect(inputProblems(lines(base, d)), `base ${d}`).toEqual([]);

    const texts = new Map<string, Texts>();
    const byId = new Map(seed.proposals.map((p) => [p.id, p]));
    for (const p of seed.proposals) {
      const text = apply(p.parent ? texts.get(p.parent)! : base, p.edits);
      for (const d of ids) expect(inputProblems(lines(text, d)), `#${p.id} ${d}`).toEqual([]);
      texts.set(p.id, text);
    }

    const out = (...path: string[]) => {
      const file = resolve(root, set.fixtures, ...path);
      mkdirSync(resolve(file, ".."), { recursive: true });
      return file;
    };
    for (const d of ids) for (const [id, text] of texts) writeFileSync(out(d, `${id}.md`), text[d]!);

    const combos = (seed.combos ?? COMBOS).map((combo) => {
      const documents = Object.fromEntries(
        ids.map((d) => {
          const result = merge(
            lines(base, d),
            combo.map((id): [string, string[]] => [id, lines(texts.get(id)!, d)]),
          );
          const merged = mergedLines(lines(base, d), result);
          if (merged)
            expect(
              mergedProblems(merged, [lines(base, d), ...combo.map((id) => lines(texts.get(id)!, d))]),
              `${combo.join(" + ")} (${d})`,
            ).toEqual([]);
          return [
            d,
            {
              status: statusOf(result),
              soft: result.soft,
              segments: result.segments,
              merged: merged?.length ? merged.join("\n") + "\n" : null,
            },
          ];
        }),
      );
      const status = combinedStatus(
        ids.map((d) =>
          merge(
            lines(base, d),
            combo.map((id): [string, string[]] => [id, lines(texts.get(id)!, d)]),
          ),
        ),
      );
      const alternatives = [
        ...new Set(
          combo.flatMap((x) => (byId.get(x)?.alternatives ?? []).filter((y) => combo.includes(y)).map((y) => [x, y].sort().join("\u0000"))),
        ),
      ]
        .sort()
        .map((k) => k.split("\u0000"));
      return { combo, status, alternatives, documents };
    });
    writeFileSync(out("combos.json"), json({ documents: config.documents.map((d) => ({ id: d.id, file: d.file })), combos }));

    const scenarios = (seed.rebases ?? []).map((sc) => {
      const parent = sc.parent || (sc.proposal ? byId.get(sc.proposal)?.parent : undefined);
      const old = parent ? texts.get(parent)! : base;
      const proposal = sc.proposal ? texts.get(sc.proposal)! : apply(old, sc.edits ?? []);
      const next = sc.main_is ? texts.get(sc.main_is)! : apply(old, sc.main ?? []);
      const per = Object.fromEntries(ids.map((d) => [d, rebase(lines(old, d), lines(next, d), lines(proposal, d))]));
      const got = Object.values(per).map((r) => r.result);
      const result = got.includes("conflict") ? "conflict" : got.includes("rebased") ? "rebased" : "empty";
      const exp = sc.expect ?? {};
      expect(result, `rebase ${sc.id}`).toBe(exp.result);
      if (exp.edits_unchanged)
        for (const d of ids)
          expect(per[d]!.edits, `rebase ${sc.id} ${d}: edits changed`).toEqual(editsOf(lines(old, d), lines(proposal, d)));
      for (const [name, text] of [
        ["old", old],
        ["new", next],
        ["proposal", proposal],
      ] as const)
        for (const d of ids) expect(inputProblems(lines(text, d)), `rebase ${sc.id}: ${name} ${d}`).toEqual([]);
      for (const d of ids)
        if (per[d]!.text)
          expect(mergedProblems(per[d]!.text, [lines(old, d), lines(next, d), lines(proposal, d)]), `rebased ${sc.id} ${d}`).toEqual([]);
      const joined = Object.values(per)
        .map((r) => (r.text ?? []).join("\n"))
        .join("\n");
      for (const needle of exp.contains ?? []) expect(joined, `rebase ${sc.id} text lacks ${needle}`).toContain(needle);
      for (const d of ids)
        for (const [name, text] of [
          ["old", old],
          ["new", next],
          ["proposal", proposal],
        ] as const)
          writeFileSync(out("rebase", sc.id, d, `${name}.md`), text[d]!);
      return { id: sc.id, result, documents: Object.fromEntries(ids.map((d) => [d, { result: per[d]!.result, edits: per[d]!.edits }])) };
    });
    if (scenarios.length) writeFileSync(out("rebase.json"), json(scenarios));
  });
}

it("writes seed-import.json for each set from the real import", async () => {
  const { call } = writeKit(() => t.db);
  for (const [dir, seed] of [
    ["birthday-party", "seed/birthday-party-2027.yml"],
    ["lp-national", "seed/lp-national-2026-test.yml"],
    ["lprc", "seed/lprc-test.yml"],
  ] as const) {
    const config = read(`texts/${dir}/config.yml`);
    const files = Object.fromEntries([...config.matchAll(/^\s+file:\s*(\S+)/gm)].map((m) => [m[1]!, read(`texts/${dir}/${m[1]!}`)]));
    expect((await call("/api/admin/import-set", { config, files }, ADMIN)).status, `import ${dir}`).toBe(201);
    const res = await call("/api/admin/seed", { seed: read(seed) }, ADMIN);
    expect(res.status, `seed ${seed}: ${await res.clone().text()}`).toBe(201);
  }
  const snapshot = await assembleSnapshot(t.db, { now: () => NOW });
  for (const [set, fixtures] of [
    ["birthday-party", "birthday-party-2027"],
    ["lp-national", "lp-national-2026"],
    ["lprc", "lprc-2026"],
  ] as const) {
    const mine = snapshot.sets.find((s) => s.id === set)!;
    const proposals = mine.proposals.map((p) => ({
      id: p.id,
      title: p.title,
      alternatives: p.alternatives,
      blanks: p.blanks,
      body: p.body,
      edits: p.edits,
    }));
    writeFileSync(resolve(root, "fixtures", fixtures, "seed-import.json"), json({ id: set, proposals }));
  }
});
