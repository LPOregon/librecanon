import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { BACKUP_TABLES } from "../core/backupFile";
import { fingerprint } from "../core/members";
import { addComment, addMember, addProposal, addSet } from "./seedD1";
import { KEY, json, writeKit } from "./testkit";
import { openTestDb, type TestDb } from "./testdb";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
const ROOT = "root@example.org";
beforeEach(async () => {
  await t.reset();
  await addMember(t.db, { fingerprint: await fingerprint(ROOT, KEY), name: "Ruth Root", admin: true });
});
const { call, deps, afterRead } = writeKit(() => t.db);

it("returns every row across bounded pages at the selected version", async () => {
  await addSet(t.db);
  await addProposal(t.db, { id: "A", number: 1, changes: {} });
  for (const index of Array.from({ length: 35 }, (_, i) => i)) {
    await addComment(t.db, { proposal: "A", body: "é".repeat(10_000) + index });
  }
  const start = await call("/api/admin/export/start", {}, ROOT);
  expect(start.status).toBe(200);
  const { version } = await json(start);
  const rows: unknown[] = [];
  let after = null as string | null;
  let pages = 0;
  do {
    const page = await call("/api/admin/export/page", { version, table: "comments", after }, ROOT);
    expect(page.status).toBe(200);
    const { rows: current, next } = await json(page);
    rows.push(...(current as unknown[]));
    after = next as string | null;
    pages++;
  } while (after !== null && pages < 20);
  expect(pages).toBeGreaterThan(1);
  expect(rows).toEqual((await t.db.prepare("SELECT * FROM comments ORDER BY id").all()).results);
});

it("refuses drift, demotion and unknown tables", async () => {
  const started = await call("/api/admin/export/start", {}, ROOT);
  expect(started.status).toBe(200);
  const { version } = await json(started);
  const body = { version, table: "comments", after: null };
  expect((await call("/api/admin/export/page", { ...body, table: "snapshot_body" }, ROOT)).status).toBe(400);
  await t.db.prepare("UPDATE instance_settings SET data_version = data_version + 1").run();
  expect((await call("/api/admin/export/page", body, ROOT)).status).toBe(409);
  await t.db.prepare("UPDATE members SET admin = 0").run();
  expect((await call("/api/admin/export/page", body, ROOT)).status).toBe(403);
});

it("resumes validation when another tab advances the same backup", async () => {
  const start = await call("/api/admin/export/start", {}, ROOT);
  const { version } = await json(start);
  const path = "/api/admin/export/end";
  const body = { version };
  const raced = afterRead("SELECT cursor FROM backup_export_validation", async () => {
    expect((await call(path, body, ROOT)).status).toBe(200);
  });
  const result = await call(path, body, ROOT, deps({ db: raced }));
  expect(result.status).toBe(200);
  expect(await json(result)).toEqual({ done: false });
});

/** A record that passes archive validation: one imported set with one open proposal. */
async function validRecord() {
  const config = readFileSync(new URL("../../texts/birthday-party/config.yml", import.meta.url), "utf8");
  expect((await call("/api/admin/import-set", { config, files: { "bylaws.md": "One.\nTwo.\n" } }, ROOT)).status).toBe(201);
  await addProposal(t.db, { id: "A", number: 1, status: "discussing", changes: { bylaws: "One.\nTwo.\nThree.\n" } });
}

it("does not call a record invalid when a write lands in the middle of a validation step", async () => {
  await validRecord();
  const version = (await json(await call("/api/admin/export/start", {}, ROOT))).version;
  const end = () => call("/api/admin/export/end", { version }, ROOT);
  // This record holds no roles, so the step after the members reads the proposals.
  const members = BACKUP_TABLES.indexOf("members");
  for (let i = 0; i < 20; i++) {
    expect((await end()).status).toBe(200);
    const job = await t.db.prepare("SELECT cursor FROM backup_export_validation").first<{ cursor: string }>();
    if ((JSON.parse(job!.cursor) as { table: number }).table > members) break;
  }
  const raced = afterRead("SELECT CAST(rowid AS TEXT) AS cursor", () =>
    t.db.batch([
      t.db.prepare("UPDATE proposals SET state = 'withdrawn'"),
      t.db.prepare("UPDATE instance_settings SET data_version = data_version + 1"),
    ]),
  );
  const response = await call("/api/admin/export/end", { version }, ROOT, deps({ db: raced }));
  expect(await json(response)).toEqual({ error: "backup-version-changed" });
});
