// The generated SQL, applied to a real local D1: the member it creates is the one the Worker will find.
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { fingerprint } from "../core/members";
import { memberSql } from "../core/memberSql";
import { addSet } from "./seedD1";
import { openTestDb, statements, type TestDb } from "./testdb";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
beforeEach(() => t.reset());

const KEY = "a-long-enough-fingerprint-key";
const apply = async (sql: string) => void (await t.db.batch(statements(sql).map((s) => t.db.prepare(s))));

it("creates an admin and a chair role the Worker's own lookup finds, and running it again changes nothing", async () => {
  await addSet(t.db, "birthday-party");
  const { sql } = await memberSql({
    email: "Pat@Example.org",
    name: "Pat O'Neil",
    key: KEY,
    admin: true,
    roles: { "birthday-party": "chair" },
  });
  await apply(sql);
  await apply(sql);
  const print = await fingerprint("pat@example.org", KEY);
  expect(await t.db.prepare("SELECT name, admin FROM members WHERE fingerprint = ?").bind(print).first()).toEqual({
    name: "Pat O'Neil",
    admin: 1,
  });
  expect((await t.db.prepare("SELECT set_id, role FROM member_roles WHERE fingerprint = ?").bind(print).all()).results).toEqual([
    { set_id: "birthday-party", role: "chair" },
  ]);
  expect(await t.db.prepare("SELECT count(*) AS n FROM members").first()).toEqual({ n: 1 });
});

it("updates the name and role of someone already there", async () => {
  await addSet(t.db, "birthday-party");
  await apply((await memberSql({ email: "pat@example.org", name: "Pat", key: KEY, roles: { "birthday-party": "member" } })).sql);
  await apply(
    (await memberSql({ email: "pat@example.org", name: "Patricia", key: KEY, admin: true, roles: { "birthday-party": "chair" } })).sql,
  );
  expect(await t.db.prepare("SELECT name, admin FROM members").first()).toEqual({ name: "Patricia", admin: 1 });
  expect((await t.db.prepare("SELECT role FROM member_roles").all()).results).toEqual([{ role: "chair" }]);
});
