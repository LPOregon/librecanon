import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";
import { engineVersion } from "./scripts/engine-version.mjs";

// The read-only sample (SPEC §13): the app against the static fixture, built into the marketing page's output as `demo/`
// (run `site` first, it empties dist-site). Only the Birthday Party set is kept, and three of its proposals are marked as
// a committee's package so "Load recommended package" has something to load: the seed itself records no decisions.
const out = fileURLToPath(new URL("./dist-site/demo/", import.meta.url));
const decided = (status: string) => (p: { revision: number; blanks: unknown }) => ({
  status,
  locked: true,
  statusHistory: [
    {
      id: "1",
      status,
      date: "2026-11-10",
      by: "Chair",
      tally: { yes: 9, no: 3, abstain: 1 },
      boundRev: p.revision,
      wording: { boundRev: p.revision, baseShas: {}, blanks: p.blanks, edits: "current" },
    },
  ],
});
const verdicts: Record<string, string> = { "2": "recommended", "4.2": "recommended", "6": "recommended", "4.3": "not-recommended" };

export default defineConfig({
  base: "./",
  define: { __ENGINE_VERSION__: JSON.stringify(engineVersion()), __SAMPLE__: "true" },
  plugins: [
    svelte(),
    {
      name: "librecanon-sample-data",
      closeBundle() {
        const file = `${out}data/snapshot.json`;
        const snapshot = JSON.parse(readFileSync(file, "utf8")) as {
          sets: { id: string; proposals: { id: string; revision: number; blanks: unknown }[] }[];
        };
        snapshot.sets = snapshot.sets.filter((set) => set.id === "birthday-party");
        if (snapshot.sets.length !== 1) throw new Error("The sample needs the birthday-party set in the fixture");
        const left = new Set(Object.keys(verdicts));
        for (const p of snapshot.sets[0]!.proposals)
          if (verdicts[p.id]) {
            Object.assign(p, decided(verdicts[p.id]!)(p));
            left.delete(p.id);
          }
        if (left.size) throw new Error(`The sample needs proposals ${[...left].join(", ")} in the fixture`);
        writeFileSync(file, JSON.stringify(snapshot));
      },
    },
  ],
  build: { outDir: out, emptyOutDir: true },
});
