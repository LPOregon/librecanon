// CI entry (SPEC.md §7): reads this repo's pull requests through the GitHub API and writes
// data/snapshot.json and data/version.json. Usage: node build-snapshot.js [outDir]
// Environment: GITHUB_REPOSITORY (owner/name) and GITHUB_TOKEN. Only the variable names are ever printed.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readSnapshot } from "../src/core/read";
import { CONFIG_FORMAT_V, ENGINE_VERSION, SNAPSHOT_FORMAT_V } from "../src/core/snapshot";

const fail = (message: string): never => {
  console.error(`build-snapshot: ${message}`);
  process.exit(1);
};

const repo = process.env["GITHUB_REPOSITORY"] ?? "";
const token = process.env["GITHUB_TOKEN"];
const [owner, name, ...extra] = repo.split("/");
if (!owner || !name || extra.length > 0) fail("GITHUB_REPOSITORY must be owner/name");
if (!token) fail("GITHUB_TOKEN is not set");
const out = process.argv[2] ?? "public/data";

try {
  const snap = await readSnapshot({ owner: owner!, name: name!, token });
  await mkdir(out, { recursive: true });
  await writeFile(join(out, "snapshot.json"), `${JSON.stringify(snap, null, 1)}\n`);
  await writeFile(join(out, "version.json"), `${JSON.stringify({ engine: ENGINE_VERSION, formats: { snapshot: SNAPSHOT_FORMAT_V, config: CONFIG_FORMAT_V } }, null, 1)}\n`);
  const proposals = snap.sets.reduce((n, s) => n + s.proposals.length, 0);
  const skipped = snap.sets.reduce((n, s) => n + s.skipped.length, 0);
  console.log(`build-snapshot: ${proposals} proposals in ${snap.sets.length} set(s), ${skipped} skipped, written to ${out}`);
} catch (e) {
  fail(e instanceof Error ? e.message : "unknown error");
}
