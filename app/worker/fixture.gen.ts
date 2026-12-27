// Builds the static offline and test fixture (`public/data/snapshot.json`, `version.json`) with the real Worker: both seed sets go through
// POST /api/admin/import-set and /api/admin/seed on a local D1, and the file is what `assembleSnapshot` reads back, so the fixture
// cannot drift from `GET /api/snapshot` (SPEC §7, §17). Run with `npm run snapshot`; `npm test` runs it first.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { fingerprint } from "../core/members";
import { BACKUP_FORMAT_V, CONFIG_FORMAT_V, EDITION_FORMAT_V, ENGINE_VERSION, SNAPSHOT_FORMAT_V } from "../core/snapshot";
import { assembleSnapshot } from "./snapshot";
import { addMember } from "./seedD1";
import { KEY, NOW, writeKit } from "./testkit";
import { openTestDb, type TestDb } from "./testdb";

const root = resolve(import.meta.dirname, "../..");
const out = resolve(import.meta.dirname, "../public/data");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const ADMIN = "fixture-admin@example.org";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
  await t.reset();
  await addMember(t.db, { fingerprint: await fingerprint(ADMIN, KEY), name: "Fixture Admin", admin: true });
});
afterAll(() => t.dispose());

/** The upload for a set folder under texts/: its config.yml as text and each document it lists. */
const upload = (dir: string) => {
  const config = read(`texts/${dir}/config.yml`);
  const names = [...config.matchAll(/^\s+file:\s*(\S+)/gm)].map((m) => m[1]!);
  return { config, files: Object.fromEntries(names.map((n) => [n, read(`texts/${dir}/${n}`)])) };
};

it("writes public/data/snapshot.json and version.json from both seed sets", async () => {
  const { call } = writeKit(() => t.db);
  // Order fixes the proposal numbers: the fictional set's come first, as the tests and specs expect.
  for (const [dir, seed] of [
    ["birthday-party", "seed/birthday-party-2027.yml"],
    ["lp-national", "seed/lp-national-2026-test.yml"],
  ] as const) {
    expect((await call("/api/admin/import-set", upload(dir), ADMIN)).status, `import ${dir}`).toBe(201);
    const res = await call("/api/admin/seed", { seed: read(seed) }, ADMIN);
    expect(res.status, `seed ${seed}: ${await res.clone().text()}`).toBe(201);
  }
  const snapshot = await assembleSnapshot(t.db, { now: () => NOW });
  expect(snapshot.sets.map((s) => s.id)).toEqual(["birthday-party", "lp-national"]);
  mkdirSync(out, { recursive: true });
  writeFileSync(resolve(out, "snapshot.json"), JSON.stringify(snapshot, null, 1) + "\n");
  const formats = { snapshot: SNAPSHOT_FORMAT_V, config: CONFIG_FORMAT_V, backup: BACKUP_FORMAT_V, edition: EDITION_FORMAT_V };
  writeFileSync(resolve(out, "version.json"), JSON.stringify({ engine: ENGINE_VERSION, formats }, null, 1) + "\n");
  console.log("snapshot written to app/public/data/snapshot.json");
});
