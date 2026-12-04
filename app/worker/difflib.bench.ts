// Run from app with: npx vitest bench --run worker/difflib.bench.ts
import { readdirSync, readFileSync } from "node:fs";
import { it } from "vitest";
import { editsOf } from "../src/core/merge/difflib";
import { splitlines } from "../src/core/merge/merge";

const fixture = new URL("../../fixtures/birthday-party-2027/bylaws/", import.meta.url);
const read = (name: string) => splitlines(readFileSync(new URL(name, fixture), "utf8"));

const base = read("../../../texts/birthday-party/bylaws.md");
const wordings = readdirSync(fixture).filter((name) => name.endsWith(".md")).map(read);

it("Birthday Party snapshot", async ({ bench }) => {
  const result = await bench("diff all wordings against adopted bylaws", () => {
    for (const wording of wordings) editsOf(base, wording);
  }).run();
  console.log(`18 proposal diffs: ${result.latency.p50.toFixed(2)} ms median`);
});
