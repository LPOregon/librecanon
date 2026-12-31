// Shared setup for backup.test.ts and the backupArchive*.test.ts files: the paged export and the staged restore (SPEC §7). Registers the per-test reset in each importing file.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, expect } from "vitest";
import { fingerprint } from "../core/members";
import { assembleSnapshot } from "./snapshot";
import { addComment, addEdition, addMember } from "./seedD1";
import { KEY, NOW, json, writeKit } from "./testkit";
import { openTestDb, type TestDb } from "./testdb";

export let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
export const ROOT = "root@example.org";
export const PAT = "pat@example.org";
export const CHAIR = "chair@example.org";
beforeEach(async () => {
  await t.reset();
  await addMember(t.db, { fingerprint: await fingerprint(ROOT, KEY), name: "Ruth Root", admin: true });
});
const kit = writeKit(() => t.db);
const { archive: stagedArchive, restore: stagedRestore } = kit;
export const { call, deps } = kit;

const root = resolve(import.meta.dirname, "../..");
export const read = (path: string) => readFileSync(resolve(root, path), "utf8");
export type Row = Record<string, unknown>;
export type Rows = Row[];
export type Archive = Record<string, unknown>;
export const rowsOf = (a: Archive, k: string) => a[k] as Rows;

export const MINI = `v: 2
id: mini
name: Mini Committee
short: MC
cycle: "2027"
documents:
  - { id: bylaws, file: bylaws.md, title: Mini Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: recommended, label: Recommended, applies_to: [proposal], decided: true, in_package: true, roles: [chair] }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
  - { id: adopted, label: Adopted, applies_to: [amendment], decided: true, enables_fold: true, roles: [chair] }
template:
  - { heading: Justification, role: rationale, required: true }
`;
export const TEXT = "# Mini Bylaws\n\nOne.\nTwo.\nThree.\n";
const SEED = `set: mini
proposals:
  - id: "A"
    title: Change one
    justification: Because.
    edits:
      - { find: "One.", replace: "Uno." }
  - id: "A.a1"
    title: Change two on top of one
    parent: "A"
    edits:
      - { find: "Two.", replace: "Zwei." }
  - id: "D"
    title: Dissent
    justification: A different approach.
    edits:
      - { find: "One.", replace: "First." }
`;
export const importSet = (config: string, files: Record<string, string>) => call("/api/admin/import-set", { config, files }, ROOT);
export const seed = (text: string) => call("/api/admin/seed", { seed: text }, ROOT);
export const folder = (dir: string) => {
  const config = read(`texts/${dir}/config.yml`);
  return {
    config,
    files: Object.fromEntries([...config.matchAll(/^\s+file:\s*(\S+)/gm)].map((m) => [m[1]!, read(`texts/${dir}/${m[1]}`)])),
  };
};

/** A set with every kind of row, including a signed minority report and a replaced document that puts the proposals behind. */
export async function build(): Promise<void> {
  expect((await importSet(MINI, { "bylaws.md": TEXT })).status).toBe(201);
  expect((await seed(SEED)).status).toBe(201);
  await addMember(t.db, { fingerprint: await fingerprint(PAT, KEY), name: "Pat Member", roles: { mini: "member" } });
  await addMember(t.db, { fingerprint: await fingerprint(CHAIR, KEY), name: "Chris Chair", roles: { mini: "chair" } });
  await t.db.batch([
    t.db.prepare(
      "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, recorder_name, recorded_date, created_at) VALUES ('mini', 'A', 'discussing', 'consider', 1, 'Chris Chair', '2026-11-16', '2026-11-17T00:00:00Z')",
    ),
    t.db.prepare("UPDATE proposals SET lock_state = 'considering' WHERE set_id = 'mini' AND id = 'A'"),
    t.db.prepare(
      "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, recorder_name, recorded_date, tally_json, created_at) VALUES ('mini', 'A.a1', 'adopted', 'status', 1, 'Chris Chair', '2026-11-17', '{\"yes\":3,\"no\":0,\"abstain\":1}', '2026-11-17T00:00:00Z')",
    ),
    t.db.prepare("UPDATE proposals SET status_id = 'adopted', lock_state = 'decided' WHERE set_id = 'mini' AND id = 'A.a1'"),
  ]);
  await addComment(t.db, { set: "mini", proposal: "A", body: "Why?\nSecond line.", quote: "One.\nTwo." });
  await t.db
    .prepare(
      "INSERT INTO minority_reports (set_id, proposal_id, for_id, declarer_fingerprint, declarer_name, created_at) VALUES ('mini', 'D', 'A', ?, 'Pat Member', '2026-11-17T00:00:00Z')",
    )
    .bind(await fingerprint(PAT, KEY))
    .run();
  await t.db
    .prepare(
      "INSERT INTO minority_signers (set_id, proposal_id, fingerprint, name, note, created_at) VALUES ('mini', 'D', ?, 'Pat Member', 'Except the proviso', '2026-11-17T00:00:00Z')",
    )
    .bind(await fingerprint(PAT, KEY))
    .run();
  await addEdition(t.db, { set: "mini" });
  expect((await importSet(MINI, { "bylaws.md": TEXT.replace("Three.", "Drei.") })).status).toBe(201);
}

export const exported = (as = ROOT, d = deps()): Promise<Archive> => stagedArchive(as, d);
/** The staged restore; `confirmOpen` rides in the archive as it did on the single request. */
export const restore = (archive: unknown, as = ROOT, d = deps()) => {
  const { confirmOpen, ...rest } = archive as Archive;
  return stagedRestore(rest, as, d, confirmOpen === true);
};
/** An archive with `change` applied to a copy of it. */
export const tampered = (a: Archive, change: (c: Archive) => void): Archive => {
  const c = structuredClone(a);
  change(c);
  return c;
};
export const find = (a: Archive, table: string, match: Record<string, unknown>) =>
  rowsOf(a, table).find((r) => Object.entries(match).every(([k, v]) => r[k] === v))!;
/** Everything the database holds, in the archive's own form (without the time of the export). */
export const dump = async () => {
  const { exportedAt: _, ...rest } = await exported();
  return rest;
};
export const listed = async (res: Response) => {
  const body = await json(res);
  return ((body["problems"] as string[] | undefined) ?? [String(body["error"])]).join("\n");
};
export const snapshot = async () => assembleSnapshot(t.db, { now: () => NOW });
export const count = async (table: string) => (await t.db.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())!.n;
/** A built set, exported: what the refusal tests change. */
export const builtArchive = async () => (await build(), exported());
/** A refused restore answers `status`, names why when that is 400, and changes nothing. */
export const refused = async (archive: Archive, why: RegExp, status = 400) => {
  const before = await dump();
  const res = await restore(archive);
  expect(res.status).toBe(status);
  if (status === 400) {
    expect(await listed(res)).toMatch(why);
  }
  expect(await dump()).toEqual(before);
};
export const version = async () => (await t.db.prepare("SELECT data_version AS v FROM instance_settings").first<{ v: number }>())!.v;
