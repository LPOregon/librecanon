import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { downloadBackup, restoreBackup } from "../core/backupTransfer";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BACKUP_FIELDS, BACKUP_TABLES, type ArchiveItem } from "../core/backupFile";
import { sha256Hex } from "../core/hash";
import { fingerprint } from "../core/members";
import { addMember, addProposal, setDocument } from "./seedD1";
import { KEY, json, writeKit } from "./testkit";
import { openTestDb, type TestDb } from "./testdb";
import { createWorker } from "./index";
import { MAX_CHUNK_BYTES } from "./backupStage";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
const ROOT = "root@example.org";
const ANOTHER = "other@example.org";
const ID = "55cd209e-4b1f-471a-b688-7fca85a62d88";
const OTHER_ID = "78dca0f7-59b9-453e-9efd-6d69e086322c";
beforeEach(async () => {
  await t.reset();
  for (const email of [ROOT, ANOTHER]) {
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name: "Test Admin", admin: true });
  }
});
const { call, deps, archive: exportArchive } = writeKit(() => t.db);
const transfer = (step: string, data: Record<string, unknown>, as = ROOT) => call("/api/admin/restore/" + step, data, as);

it("acknowledges only identical retries and keeps unfinished staging private", async () => {
  const before = await exportArchive(ROOT);
  const started = await transfer("start", { requestId: ID });
  expect(started.status).toBe(200);
  expect(await json(started)).toMatchObject({ session: ID, nextSeq: 0 });
  expect((await transfer("start", { requestId: OTHER_ID }, ANOTHER)).status).toBe(409);
  const items = [
    { kind: "start", table: "members" },
    ...(before.members as unknown[]).map((row) => ({ kind: "row", table: "members", row })),
    { kind: "end", table: "members" },
  ];
  const req = { session: ID, seq: 0, items };
  expect(await json(await transfer("chunk", req))).toEqual({ nextSeq: 1 });
  expect(await json(await transfer("chunk", req))).toEqual({ nextSeq: 1 });
  expect((await transfer("chunk", req, ANOTHER)).status).toBe(409);
  expect((await transfer("chunk", { ...req, items: items.slice(0, 1) })).status).toBe(409);
  expect((await transfer("seal", { session: ID, nextSeq: 1 })).status).toBe(400);
  expect(await exportArchive(ROOT)).toEqual(before);
  expect((await transfer("cancel", { session: ID })).status).toBe(200);
  expect((await transfer("start", { requestId: OTHER_ID }, ANOTHER)).status).toBe(200);
});

async function upload(archive: Record<string, unknown>) {
  expect((await transfer("start", { requestId: ID })).status).toBe(200);
  const items: ArchiveItem[] = BACKUP_FIELDS.map((key) => ({ kind: "field", key, value: archive[key] }));
  for (const table of BACKUP_TABLES) {
    items.push({ kind: "start", table });
    for (const row of archive[table] as Record<string, unknown>[]) items.push({ kind: "row", table, row });
    items.push({ kind: "end", table });
  }
  expect((await transfer("chunk", { session: ID, seq: 0, items })).status).toBe(200);
  expect((await transfer("seal", { session: ID, nextSeq: 1 })).status).toBe(200);
}

async function validate() {
  for (let i = 0; i < 500; i++) {
    const response = await transfer("validate", { session: ID });
    if (response.status !== 200 || (await json(response.clone())).done === true) return response;
  }
  throw new Error("Validation did not complete");
}

it("rejects missing archived authority before promotion", async () => {
  const before = await exportArchive(ROOT);
  await upload({ ...before, members: [] });
  expect(await json(await validate())).toMatchObject({ error: "no-admin-in-archive" });
  expect(await exportArchive(ROOT)).toEqual(before);
});

it("leaves live rows intact on a late constraint failure and finishes a valid upload once", async () => {
  const before = await exportArchive(ROOT);
  const invalid = { ...before, instanceSettings: { ...(before.instanceSettings as object), visibility: "bogus" } };
  await upload(invalid);
  expect((await validate()).status).toBe(200);
  expect((await transfer("finish", { session: ID })).status).toBe(400);
  expect(await exportArchive(ROOT)).toEqual(before);
  await transfer("cancel", { session: ID });
  const valid = { ...before, instanceSettings: { ...(before.instanceSettings as object), visibility: "public" } };
  await upload(valid);
  expect((await validate()).status).toBe(200);
  expect((await transfer("finish", { session: ID })).status).toBe(409);
  const first = await transfer("finish", { session: ID, confirmOpen: true });
  expect(first.status).toBe(201);
  const repeat = await transfer("finish", { session: ID, confirmOpen: true });
  expect(await json(repeat)).toEqual(await json(first));
});

it("restores a filing receipt and refuses an archive with only one hash", async () => {
  const set = "birthday-party";
  const config = readFileSync(new URL("../../texts/birthday-party/config.yml", import.meta.url), "utf8");
  expect((await call("/api/admin/import-set", { config, files: { "bylaws.md": "One.\n" } }, ROOT)).status).toBe(201);
  const baseSha = await setDocument(t.db, set, "bylaws", "One.\n");
  await t.db
    .prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, ?, 'chair')")
    .bind(await fingerprint(ROOT, KEY), set)
    .run();
  const draft = {
    set,
    title: "Keyed motion",
    sections: [],
    changes: [{ doc: "bylaws", baseSha, text: "Two.\n" }],
    filingKey: "11111111-1111-4111-8111-111111111111",
  };
  const response = await call("/api/propose", draft, ROOT);
  expect(response.status).toBe(201);
  const first = await json(response);
  const archive = await exportArchive(ROOT);
  const rows = archive.proposals as Record<string, unknown>[];
  expect(rows[0]?.filing_key_hash).toMatch(/^[a-f0-9]{64}$/);
  await upload({ ...archive, proposals: rows.map((row) => ({ ...row, filing_body_hash: null })) });
  expect(await json(await validate())).toMatchObject({ problems: [expect.stringContaining("invalid filing key or body hash")] });
  await transfer("cancel", { session: ID });
  await upload(archive);
  expect((await validate()).status).toBe(200);
  expect((await transfer("finish", { session: ID })).status).toBe(201);
  const replay = await call("/api/propose", draft, ROOT);
  expect(replay.status).toBe(201);
  expect(await json(replay)).toMatchObject({ id: first.id, number: first.number, revision: 1 });
  expect((await exportArchive(ROOT)).proposals).toEqual(rows);
});

it.each(["comments", "revisions"])(
  "round-trips a gzip backup over 10 MB of %s",
  async (heavy) => {
    const set = "birthday-party";
    const versionedConfig = readFileSync(new URL("../../texts/birthday-party/config.yml", import.meta.url), "utf8");
    expect((await call("/api/admin/import-set", { config: versionedConfig, files: { "bylaws.md": "One.\nTwo.\n" } }, ROOT)).status).toBe(
      201,
    );
    const adopted = "One.\nTwo.\n" + (heavy === "revisions" ? "a".repeat(850_000) : "");
    const sha = await setDocument(t.db, set, "bylaws", adopted);
    await addProposal(t.db, { id: "A", number: 1, status: "discussing", changes: { bylaws: adopted + "!" } });
    const revisions = heavy === "revisions" ? 12 : 1;
    for (let rev = 2; rev <= revisions; rev++) {
      await addProposal(t.db, { id: "A", number: 1, rev, status: "discussing", changes: { bylaws: adopted + rev } });
    }
    await addMember(t.db, { fingerprint: await fingerprint("pat@example.org", KEY), name: "Pat Member", roles: { [set]: "member" } });
    const ideaId = "fc61504e-d3b0-4fbb-9854-a942a88d939c";
    expect(
      (
        await call("/api/passage-ideas", {
          set,
          ideaId,
          title: "A question",
          question: "Change the wording?",
          anchor: { sha, docId: "bylaws", start: 1, end: 2 },
        })
      ).status,
    ).toBe(201);
    if (heavy === "comments") {
      await t.db
        .prepare(
          "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 510) " +
            "INSERT INTO comments (set_id, proposal_id, author_name, body, created_at) " +
            "SELECT ?, 'A', 'Pat Member', ?, '2026-12-05' FROM n",
        )
        .bind(set, "é".repeat(10_000))
        .run();
    }
    expect(
      (
        await call("/api/passage-ideas/" + ideaId + "/reply", {
          set,
          replyId: "208dd2be-843f-4ed7-b171-fd0bd89baa34",
          body: "A committee-only reply",
        })
      ).status,
    ).toBe(201);
    const comment = await call("/api/comment", { set, number: 1, body: "A comment above the legacy backup limit" });
    expect(comment.status).toBe(201);
    const fetchImpl: typeof fetch = (input, init) => call(String(input), JSON.parse(String(init?.body)), ROOT);
    const signal = new AbortController().signal;
    const file = await downloadBackup(signal, fetchImpl);
    const expanded = gunzipSync(Buffer.from(await file.arrayBuffer()));
    expect(expanded.length).toBeGreaterThan(10_000_000);
    const expected = JSON.parse(expanded.toString());
    expect(expected.comments).toHaveLength(heavy === "comments" ? 512 : 2);
    expect(expected.comments).toContainEqual(expect.objectContaining({ committee_only: 1, body: "A committee-only reply" }));
    expect(expected.proposalRevisions).toHaveLength(revisions + 1);
    const installed = await restoreBackup(new File([file], "instance.json.gz"), false, signal, fetchImpl);
    expect(installed).toMatchObject({ ok: true, data: { dataVersion: expected.instanceSettings.data_version + 1 } });
    const restored = await downloadBackup(signal, fetchImpl);
    const actual = JSON.parse(gunzipSync(Buffer.from(await restored.arrayBuffer())).toString());
    const compareProposals = (rows: { id: string }[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id));
    for (const table of BACKUP_TABLES) {
      if (table === "proposals") expect(compareProposals(actual[table])).toEqual(compareProposals(expected[table]));
      // The log only grows: what the backup held, then the restore itself.
      else if (table === "auditLog") expect(actual[table]).toEqual([...expected[table], expect.objectContaining({ action: "restore" })]);
      else expect(actual[table], table).toEqual(expected[table]);
    }
  },
  120_000,
);

it("preserves a competing live write and lets another admin reclaim expired staging", async () => {
  const before = await exportArchive(ROOT);
  await upload(before);
  expect((await validate()).status).toBe(200);
  await t.db.prepare("UPDATE instance_settings SET data_version = data_version + 1").run();
  const after = await exportArchive(ROOT);
  expect((await transfer("finish", { session: ID })).status).toBe(409);
  expect(await exportArchive(ROOT)).toEqual(after);

  await t.db.prepare("UPDATE backup_restore_stage SET expires = 0").run();
  expect(await json(await transfer("validate", { session: ID }))).toEqual({ error: "restore-expired" });
  expect((await transfer("start", { requestId: OTHER_ID }, ANOTHER)).status).toBe(200);
  expect(await exportArchive(ROOT)).toEqual(after);
});

it.each(["D1_ERROR: database or disk is full: SQLITE_FULL", "D1_ERROR: Exceeded maximum DB size."])(
  "reports a full database (%s) without advancing the upload or changing live rows",
  async (message) => {
    const before = await exportArchive(ROOT);
    expect((await transfer("start", { requestId: ID })).status).toBe(200);
    let batches = 0;
    // The chunk's batches are the sign-in lookup, the stage read, then the write.
    const failing = true;
    const failingDb = {
      prepare: t.db.prepare.bind(t.db),
      async batch(statements: Parameters<TestDb["db"]["batch"]>[0]) {
        if (failing && ++batches === 3) throw new Error(message);
        return t.db.batch(statements);
      },
    };
    const req = { session: ID, seq: 0, items: [{ kind: "start", table: "members" }] };
    const failed = await call("/api/admin/restore/chunk", req, ROOT, deps({ db: failingDb }));
    expect(failed.status).toBe(507);
    expect(await json(failed)).toEqual({ error: "restore-storage-full" });
    expect(await exportArchive(ROOT)).toEqual(before);
    expect(await json(await transfer("chunk", req))).toEqual({ nextSeq: 1 });
  },
);

const tablesNamed = async (prefix: string) =>
  (
    await t.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE ?")
      .bind(prefix + "%")
      .all<{ name: string }>()
  ).results.map((row) => row.name);

it("lets a new restore replace the same admin's unfinished one, or one whose starter is no longer an admin", async () => {
  expect((await transfer("start", { requestId: ID })).status).toBe(200);
  expect((await transfer("start", { requestId: OTHER_ID })).status).toBe(200);
  expect(await json(await transfer("validate", { session: ID }))).toEqual({ error: "restore-expired" });
  expect((await transfer("start", { requestId: ID }, ANOTHER)).status).toBe(409);
  await t.db
    .prepare("UPDATE members SET admin = 0 WHERE fingerprint = ?")
    .bind(await fingerprint(ROOT, KEY))
    .run();
  expect((await transfer("start", { requestId: ID }, ANOTHER)).status).toBe(200);
});

it("acknowledges both of two overlapping copies of a step", async () => {
  const before = await exportArchive(ROOT);
  expect((await transfer("start", { requestId: ID })).status).toBe(200);
  const items: ArchiveItem[] = BACKUP_FIELDS.map((key) => ({ kind: "field", key, value: before[key] }));
  for (const table of BACKUP_TABLES) {
    items.push({ kind: "start", table });
    for (const row of before[table] as Record<string, unknown>[]) items.push({ kind: "row", table, row });
    items.push({ kind: "end", table });
  }
  const twice = async (step: string, data: Record<string, unknown>) => Promise.all([transfer(step, data), transfer(step, data)]);
  for (const response of await twice("chunk", { session: ID, seq: 0, items })) expect(await json(response)).toEqual({ nextSeq: 1 });
  for (const response of await twice("seal", { session: ID, nextSeq: 1 })) expect(response.status).toBe(200);
  for (let done = false, i = 0; !done && i < 100; i++) {
    for (const response of await twice("validate", { session: ID })) {
      expect(response.status).toBe(200);
      done = (await json(response)).done === true;
    }
  }
});

it("names the table when staged rows break a database rule", async () => {
  const before = await exportArchive(ROOT);
  expect((await transfer("start", { requestId: ID })).status).toBe(200);
  const row = (before.members as Record<string, unknown>[])[0]!;
  const items = [
    { kind: "start", table: "members" },
    { kind: "row", table: "members", row },
    { kind: "row", table: "members", row },
  ];
  const response = await transfer("chunk", { session: ID, seq: 0, items });
  expect(response.status).toBe(400);
  const body = await json(response);
  expect(body.error).toBe("invalid-archive");
  expect(String(body.problems)).toMatch(/^members:/);
});

it("rebuilds staging tables left by an earlier shape, and drops expired private rows at the next export", async () => {
  await t.db.prepare("CREATE TABLE backup_stage_members (stale TEXT)").run();
  const before = await exportArchive(ROOT);
  await upload(before);
  await t.db.prepare("UPDATE backup_restore_stage SET expires = 0").run();
  expect((await call("/api/admin/export/start", {}, ROOT)).status).toBe(200);
  expect(await tablesNamed("backup_stage_")).toEqual([]);
  expect(await t.db.prepare("SELECT count(*) AS n FROM backup_restore_stage").first<{ n: number }>()).toEqual({ n: 0 });
});

it("drops an abandoned expired upload on the daily schedule, with no further backup request", async () => {
  await upload(await exportArchive(ROOT));
  const worker = createWorker();
  await t.db
    .prepare("UPDATE backup_restore_stage SET expires = ?")
    .bind(Date.now() + 3_600_000)
    .run(); // the test clock is fixed in the past
  await worker.scheduled({}, { DB: t.db } as Parameters<ReturnType<typeof createWorker>["scheduled"]>[1]);
  expect(await t.db.prepare("SELECT count(*) AS n FROM backup_restore_stage").first<{ n: number }>()).toEqual({ n: 1 }); // still live: left alone
  await t.db.prepare("UPDATE backup_restore_stage SET expires = 0").run();
  await worker.scheduled({}, { DB: t.db } as Parameters<ReturnType<typeof createWorker>["scheduled"]>[1]);
  expect(await tablesNamed("backup_stage_")).toEqual([]);
  expect(await t.db.prepare("SELECT count(*) AS n FROM backup_restore_stage").first<{ n: number }>()).toEqual({ n: 0 });
});

it("counts only one-off transfer steps against an admin's write limit", async () => {
  const limited = deps({ limit: async () => false });
  const status = async (path: string, data: Record<string, unknown>, as = ROOT) => (await call(path, data, as, limited)).status;
  const steps: [string, Record<string, unknown>][] = [
    ["/api/admin/export/page", { version: 0, table: "comments", after: null }],
    ["/api/admin/export/end", { version: 0 }],
    ["/api/admin/restore/chunk", { session: ID, seq: 0, items: [{}] }],
    ["/api/admin/restore/validate", { session: ID }],
  ];
  await addMember(t.db, { fingerprint: await fingerprint("pat@example.org", KEY), name: "Pat Member" });
  for (const [path, data] of steps) {
    expect(await status(path, data), path).not.toBe(429);
    expect(await status(path, data, "pat@example.org"), path).toBe(429);
  }
  expect(await status("/api/admin/export/start", {})).toBe(429);
  expect(await status("/api/admin/restore/start", { requestId: ID })).toBe(429);
  expect(await status("/api/admin/restore/finish", { session: ID })).toBe(429);
});

it("refuses a chunk past the request limit with 413 before reading it", async () => {
  expect((await transfer("start", { requestId: ID })).status).toBe(200);
  const response = await transfer("chunk", { session: ID, seq: 0, items: [{ kind: "row", pad: "x".repeat(MAX_CHUNK_BYTES) }] });
  expect([response.status, await json(response)]).toEqual([413, { error: "too-large" }]);
});

describe("a restore that gives rights", () => {
  const SET = "birthday-party";
  const print = (email: string) => fingerprint(email, KEY);
  type Rows = Record<string, unknown>[];
  /** The live site: a set, its chair and a member, neither an admin; Lee may import a set. */
  const site = async () => {
    const config = readFileSync(new URL("../../texts/birthday-party/config.yml", import.meta.url), "utf8");
    expect((await call("/api/admin/import-set", { config, files: { "bylaws.md": "One.\n" } }, ROOT)).status).toBe(201);
    await addMember(t.db, { fingerprint: await print("theo@example.org"), name: "Theo Brandt", roles: { [SET]: "chair" } });
    await addMember(t.db, { fingerprint: await print("sam@example.org"), name: "Sam Whitlock", roles: { [SET]: "member" } });
    await addMember(t.db, { fingerprint: await print("lee@example.org"), name: "Lee Peer", founding: "" });
    return exportArchive(ROOT);
  };
  const live = (sql: string) => t.db.prepare(sql).run();
  const ready = async (archive: Record<string, unknown>) => {
    await upload(archive);
    expect((await validate()).status).toBe(200);
  };
  const finish = (more: Record<string, unknown> = {}) => transfer("finish", { session: ID, ...more });
  const confirmed = (lines: string[]) => sha256Hex(JSON.stringify(lines));

  it("asks nothing when nobody gains a right", async () => {
    await ready(await site());
    expect((await finish()).status).toBe(201);
  });

  it("names each person under the live site's name, and each right, before it is done", async () => {
    const archive = await site();
    const set = JSON.parse(String((archive.sets as Rows)[0]!.config_json)) as { name: string };
    // Since the backup: the chair stepped down, an admin and an invitation were taken back, and someone was renamed.
    await live("UPDATE member_roles SET role = 'member' WHERE role = 'chair'");
    await live("UPDATE members SET founding = NULL");
    await live("UPDATE members SET name = 'Samuel Whitlock' WHERE name = 'Sam Whitlock'");
    const members = (archive.members as Rows).map((m) => (m.name === "Sam Whitlock" ? { ...m, admin: 1 } : m));
    members.push({ ...members[0]!, id: 99, fingerprint: "b".repeat(64), name: "Nobody Here", admin: 1, founding: null });
    const given = { ...archive, members };
    await ready(given);
    const before = await exportArchive(ROOT);
    const asked = await finish();
    const lines = [
      "Admin: Nobody Here (not on this site now)",
      "Admin: Samuel Whitlock",
      `Chair of ${set.name}: Theo Brandt`,
      "May import a set: Lee Peer",
    ];
    expect([asked.status, await json(asked)]).toEqual([409, { error: "confirm-required", problems: lines }]);
    expect(await exportArchive(ROOT)).toEqual(before);
    // A confirmation of any other list is none.
    for (const confirmRights of [await confirmed(lines.slice(1)), "yes"]) {
      const again = await finish({ confirmRights });
      expect([again.status, await json(again)]).toEqual([409, { error: "confirm-required", problems: lines }]);
    }
    expect((await finish({ confirmRights: true })).status).toBe(400);
    const done = await finish({ confirmRights: await confirmed(lines) });
    expect(done.status).toBe(201);
    // A repeat of the finish whose answer was lost is told the same.
    expect(await json(await finish({ confirmRights: await confirmed(lines) }))).toEqual(await json(done));
    expect(await t.db.prepare("SELECT count(*) AS n FROM members WHERE admin = 1").first()).toEqual({ n: 4 });
  });

  it("asks again when the list changed after it was confirmed", async () => {
    const archive = await site();
    await live("UPDATE member_roles SET role = 'member' WHERE role = 'chair'");
    await ready(archive);
    const shown = (await json(await finish())).problems as string[];
    // A change made beside the app, which does not move the record's version.
    await live("UPDATE members SET founding = NULL");
    const again = await finish({ confirmRights: await confirmed(shown) });
    expect([again.status, (await json(again)).problems]).toEqual([409, [...shown, "May import a set: Lee Peer"]]);
  });

  it("says the record moved rather than ask, when somebody saved since the upload began", async () => {
    const archive = await site();
    await live("UPDATE member_roles SET role = 'member' WHERE role = 'chair'");
    await ready(archive);
    await live("UPDATE instance_settings SET data_version = data_version + 1");
    expect(await json(await finish())).toEqual({ error: "restore-conflict" });
  });

  it("keeps the uploaded backup while the list is read, and lets the admin decline it", async () => {
    const archive = await site();
    await live("UPDATE member_roles SET role = 'member' WHERE role = 'chair'");
    const file = new File([JSON.stringify(archive)], "backup.json");
    const send: typeof fetch = (input, init) => call(String(input), JSON.parse(String(init?.body)), ROOT);
    const signal = new AbortController().signal;
    const before = await exportArchive(ROOT);
    await expect(restoreBackup(file, false, signal, send, null, async () => false)).rejects.toThrow("Nothing was restored.");
    expect(await exportArchive(ROOT)).toEqual(before);
    expect(await t.db.prepare("SELECT count(*) AS n FROM backup_restore_stage").first()).toEqual({ n: 0 });
    const asked: string[][] = [];
    const took = await restoreBackup(file, false, signal, send, null, async (lines) => (asked.push(lines), true));
    expect(took.ok).toBe(true);
    expect(asked).toEqual([[expect.stringMatching(/^Chair of .+: Theo Brandt$/)]]);
  });

  it("ends the first tab's upload when a second tab of the same admin starts one, whatever the first was asked", async () => {
    const archive = await site();
    await live("UPDATE member_roles SET role = 'member' WHERE role = 'chair'");
    await ready(archive);
    const lines = (await json(await finish())).problems as string[];
    expect((await transfer("start", { requestId: OTHER_ID })).status).toBe(200);
    expect(await json(await finish({ confirmRights: await confirmed(lines) }))).toEqual({ error: "restore-expired" });
    expect(await json(await transfer("cancel", { session: ID }))).toEqual({ error: "restore-expired" }); // and leaves the second alone
    expect((await transfer("start", { requestId: OTHER_ID })).status).toBe(200);
  });
});
