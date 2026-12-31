// The in-process test database answers as D1 does where the Worker depends on it (worker/testdb.ts); TEST_D1=workerd checks the same against wrangler's local D1.
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { openTestDb, type TestDb } from "./testdb";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
beforeEach(() => t.reset());

const insert = (id: string) => t.db.prepare("INSERT INTO sets (id, sort_order, config_json, updated_at) VALUES (?, 0, '{}', 'n')").bind(id);

it("words errors as D1 does and rolls a failed batch back whole", async () => {
  await insert("a").run();
  await expect(t.db.batch([insert("b"), insert("a")])).rejects.toThrow(/^D1_ERROR: UNIQUE constraint failed: .*: SQLITE_CONSTRAINT/);
  expect((await t.db.prepare("SELECT id FROM sets").all()).results).toEqual([{ id: "a" }]);
  await expect(t.db.prepare("SELECT abs(-9223372036854775808)").first()).rejects.toThrow(/integer overflow.*SQLITE_ERROR/);
  await expect(
    t.db
      .prepare(`SELECT ${Array(101).fill("?").join(",")}`)
      .bind(...Array(101).fill(1))
      .first(),
  ).rejects.toThrow(/too many SQL variables/);
});

it("binds as D1 does", async () => {
  expect(await t.db.prepare("SELECT ? AS y, ? AS n").bind(true, false).first()).toEqual({ y: 1, n: 0 });
  expect(await t.db.prepare("SELECT 9007199254740993 AS big").first()).toEqual({ big: 9007199254740992 });
  for (const bad of [undefined, 10n, { a: 1 }])
    await expect((async () => t.db.prepare("SELECT ?").bind(bad).first())()).rejects.toThrow(/^D1_TYPE_ERROR/);
});

it("reports a write's changes and row id, with or without RETURNING", async () => {
  const done = (await insert("a").run()) as { meta: { changes: number } };
  expect(done.meta.changes).toBe(1);
  const returned = (await t.db.prepare("UPDATE sets SET updated_at = 'm' RETURNING id").all()) as {
    results: unknown[];
    meta: { changes: number };
  };
  expect(returned).toMatchObject({ results: [{ id: "a" }], meta: { changes: 1 } });
  expect(await t.db.prepare("SELECT id FROM sets").all()).toMatchObject({ meta: { changes: 0 } });
});

// workerd runs every statement in the string; the in-process database refuses rather than run only the first.
it.skipIf(process.env["TEST_D1"] === "workerd")("refuses more than one statement per prepare", async () => {
  await expect(t.db.prepare("SELECT 1; SELECT 2").first()).rejects.toThrow();
});

it("fixture puts the database back as the first build left it", async () => {
  const build = async () => (await insert("a").run(), { n: 1 });
  expect(await t.fixture(build)).toEqual({ n: 1 });
  await t.reset();
  expect(await t.fixture(build)).toEqual({ n: 1 });
  expect((await t.db.prepare("SELECT id FROM sets").all()).results).toEqual([{ id: "a" }]);
});

// What a backup test builds on: under workerd the restore is row by row, so compare everything a test could tell apart.
it("a restored fixture is the built database, row for row and id for id", async () => {
  const run = (sql: string, ...values: unknown[]) =>
    t.db
      .prepare(sql)
      .bind(...values)
      .run();
  const all = async <T>(sql: string) => (await t.db.prepare(sql).all<T>()).results;
  const fp = "a".repeat(64);
  const proposal = (id: string, number: number) => [
    t.db
      .prepare(
        "INSERT INTO proposals (set_id, id, number, cycle, proposer_name, status_id, current_rev, created_at, updated_at) VALUES ('a', ?, ?, '2027', 'P', 's', 1, 'n', 'n')",
      )
      .bind(id, number),
    t.db
      .prepare(
        "INSERT INTO proposal_revisions (set_id, proposal_id, rev, editor_name, reason, title, sections_json, blanks_json, alternatives_json, changes_json, created_at) VALUES ('a', ?, 1, 'P', 'create', 'T', '[]', '[]', '[]', '[]', 'n')",
      )
      .bind(id),
  ];
  const member = (fingerprint: string) => run("INSERT INTO members (fingerprint, name, created_at) VALUES (?, 'M', 'n')", fingerprint);
  const comment = () =>
    run("INSERT INTO comments (set_id, proposal_id, author_name, body, created_at) VALUES ('a', 'A', 'M', 'Two\nlines, \"é\"', 'n')");
  const event = (reconsiders: number | null) =>
    run(
      "INSERT INTO status_events (set_id, proposal_id, status_id, recorder_name, reconsiders_event_id, created_at) VALUES ('a', 'A', 's', 'M', ?, 'n')",
      reconsiders,
    );
  const rationale = () =>
    run(
      "INSERT INTO report_rationales (set_id, proposal_id, decision_id, bound_rev, heading, text, submitter_name, submitted_at) VALUES ('a', 'A', 1, 1, 'H', 'T', 'M', 'n')",
    );

  /** A row in every AUTOINCREMENT table, with a last row deleted, so the next id is not one past what is there. */
  const build = async () => {
    await insert("a").run();
    await t.db.batch([...proposal("A", 1), ...proposal("B", 2)]);
    await member(fp);
    await member("b".repeat(64));
    await run("DELETE FROM members WHERE fingerprint = ?", "b".repeat(64));
    await run("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'a', 'chair')", fp);
    await comment();
    await comment();
    await run("DELETE FROM comments WHERE id = 1");
    await event(null);
    await event(1);
    await rationale();
    await run("DELETE FROM report_rationales");
    // A gap in an implicit rowid, a table without one, rows schema.sql inserts, and tables the Worker makes as it goes.
    await run("INSERT INTO snapshot_paths (set_id, id, path) VALUES ('a', 'A', 'p')");
    await run("UPDATE instance_settings SET data_version = 7, easter_eggs = 0");
    await run("CREATE TABLE made_later (k TEXT PRIMARY KEY, n INTEGER) STRICT");
    await run("CREATE INDEX made_later_by_n ON made_later (n)");
    await run("INSERT INTO made_later VALUES ('x', 1), ('y', NULL)");
    await run("DELETE FROM made_later WHERE k = 'x'");
    return { n: 1 };
  };
  const dump = async () => {
    const objects = await all<{ type: string; name: string; sql: string }>(
      "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY name",
    );
    const rows: Record<string, unknown[]> = {};
    for (const { type, name, sql } of objects) {
      if (type !== "table") continue;
      const rowid = name === "sqlite_sequence" || /\bWITHOUT ROWID\b/i.test(sql) ? "" : "rowid AS _rowid_, ";
      rows[name] = await all(`SELECT ${rowid}* FROM "${name}"`);
    }
    // sqlite_sequence has no key: its row order says nothing.
    rows["sqlite_sequence"] = await all("SELECT name, seq FROM sqlite_sequence ORDER BY name");
    return { objects, rows };
  };
  const nextIds = async () => {
    const id = async (done: Promise<unknown>) => ((await done) as { meta: { last_row_id: number } }).meta.last_row_id;
    return {
      comments: await id(comment()),
      members: await id(member("c".repeat(64))),
      report_rationales: await id(rationale()),
      status_events: await id(event(2)),
    };
  };

  await t.fixture(build);
  const built = await dump();
  const autoincrement = built.objects.filter((o) => o.sql?.includes("AUTOINCREMENT")).map((o) => o.name);
  const ids = await nextIds();
  expect(Object.keys(ids)).toEqual(autoincrement); // a new AUTOINCREMENT table needs its own row above
  expect(ids).toEqual({ comments: 3, members: 3, report_rationales: 2, status_events: 3 });

  await t.reset();
  await insert("left-over").run();
  expect(await t.fixture(build)).toEqual({ n: 1 });
  expect(await dump()).toEqual(built);
  expect(await nextIds()).toEqual(ids);
});
