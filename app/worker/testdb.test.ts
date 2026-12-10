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
