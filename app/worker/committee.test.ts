// POST /api/admin/committee-settings (SPEC §15; §20): an admin changes a set's cycle, convention and committee_rules and nothing else,
// through the shared validator, guarded by the config the form was read against.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fingerprint } from "../core/members";
import { addMember } from "./seedD1";
import { KEY, json, writeKit } from "./testkit";
import { openTestDb, type TestDb } from "./testdb";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());

const ROOT = "root@example.org";
const CHAIR = "chair@example.org";
const { call, deps, afterRead } = writeKit(() => t.db);

const CONFIG = `v: 2
id: mini
name: Mini Committee
short: MC
cycle: "2027"
documents:
  - { id: bylaws, file: bylaws.md, title: Mini Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
report_order: ["2", "1"]
`;
const RULE = { label: "Quorum", detail: "A majority of the committee", basis: "Bylaws Art. IV §2" };
const stored = async () =>
  JSON.parse(
    (await t.db.prepare("SELECT config_json FROM sets WHERE id = 'mini'").first<{ config_json: string }>())!.config_json,
  ) as Record<string, unknown>;
const rawConfig = async () =>
  (await t.db.prepare("SELECT config_json FROM sets WHERE id = 'mini'").first<{ config_json: string }>())!.config_json;
const version = async () => (await t.db.prepare("SELECT data_version AS v FROM instance_settings").first<{ v: number }>())!.v;
/** The three fields as the form read them: a fresh set holds only the cycle. */
const READ = { cycle: "2027" };
const save = (body: Record<string, unknown>, as = ROOT, d = deps()) =>
  call("/api/admin/committee-settings", { set: "mini", expected: READ, ...body }, as, d);

beforeEach(async () => {
  await t.reset();
  await addMember(t.db, { fingerprint: await fingerprint(ROOT, KEY), name: "Ruth Root", admin: true });
  expect((await call("/api/admin/import-set", { config: CONFIG, files: { "bylaws.md": "# Bylaws\n\nOne.\n" } }, ROOT)).status).toBe(201);
  await addMember(t.db, { fingerprint: await fingerprint(CHAIR, KEY), name: "Chris Chair", roles: { mini: "chair" } });
});

describe("committee settings", () => {
  it("an admin saves cycle, convention and committee_rules; every other key is byte-identical and data_version rises by one", async () => {
    const before = await stored();
    const v = await version();
    const sent = {
      cycle: "2028",
      convention: { name: "Spring Convention", date: "2028-04-15" },
      committee_rules: { quorum: RULE, recommendation: { ...RULE, label: "Recommendation" } },
    };
    const res = await save(sent);
    expect(res.status).toBe(201);
    const after = await stored();
    expect(after).toMatchObject(sent);
    const { cycle: _c, convention: _v, committee_rules: _r, ...restBefore } = before;
    const { cycle: _c2, convention: _v2, committee_rules: _r2, ...restAfter } = after;
    expect(JSON.stringify(restAfter)).toBe(JSON.stringify(restBefore));
    expect(await version()).toBe(v + 1);
    expect(await json(res)).toEqual({ ok: true, config: sent, dataVersion: v + 1 });
  });

  it("refuses a cycle whose slug a past cycle of the set already has (409 cycle-used), and still accepts a new one", async () => {
    await t.db.batch([
      t.db.prepare(
        "INSERT INTO proposals (set_id, id, number, cycle, proposer_name, status_id, current_rev, created_at, updated_at) VALUES ('mini', 'X', 1, '2026', 'Pat', 'discussing', 1, 'n', 'n')",
      ),
      t.db.prepare(
        "INSERT INTO proposal_revisions (set_id, proposal_id, rev, editor_name, reason, title, sections_json, blanks_json, alternatives_json, changes_json, created_at) VALUES ('mini', 'X', 1, 'Pat', 'seed', 'X', '[]', '{}', '[]', '[]', 'n')",
      ),
    ]);
    const before = await rawConfig();
    const res = await save({ cycle: "2026" });
    expect([res.status, (await json(res))["error"]]).toEqual([409, "cycle-used"]);
    expect(await rawConfig()).toBe(before);
    expect((await save({ cycle: "2028" })).status).toBe(201);
  });

  it("refuses any change of cycle while a filed proposal sits under the held one (409 cycle-used)", async () => {
    await t.db.batch([
      t.db.prepare(
        "INSERT INTO proposals (set_id, id, number, cycle, proposer_name, status_id, current_rev, created_at, updated_at) VALUES ('mini', 'Y', 2, '2027', 'Pat', 'discussing', 1, 'n', 'n')",
      ),
      t.db.prepare(
        "INSERT INTO proposal_revisions (set_id, proposal_id, rev, editor_name, reason, title, sections_json, blanks_json, alternatives_json, changes_json, created_at) VALUES ('mini', 'Y', 1, 'Pat', 'seed', 'Y', '[]', '{}', '[]', '[]', 'n')",
      ),
    ]);
    const before = await rawConfig();
    const res = await save({ cycle: "2207" });
    expect([res.status, (await json(res))["error"]]).toEqual([409, "cycle-used"]);
    expect(await rawConfig()).toBe(before);
  });

  it("saves one field and leaves the others as they were", async () => {
    expect((await save({ convention: { name: "Spring Convention", date: "2028-04-15" } })).status).toBe(201);
    expect(await stored()).toMatchObject({
      cycle: "2027",
      convention: { name: "Spring Convention", date: "2028-04-15" },
      report_order: ["2", "1"],
    });
  });

  it("null clears an optional field (convention, committee_rules); the cycle cannot be cleared", async () => {
    expect((await save({ convention: { name: "Spring Convention", date: "2028-04-15" }, committee_rules: { quorum: RULE } })).status).toBe(
      201,
    );
    const read = { cycle: "2027", convention: { name: "Spring Convention", date: "2028-04-15" }, committee_rules: { quorum: RULE } };
    const res = await call("/api/admin/committee-settings", { set: "mini", expected: read, convention: null, committee_rules: null }, ROOT);
    expect([res.status, await json(res)]).toEqual([201, { ok: true, config: { cycle: "2027" }, dataVersion: await version() }]);
    const after = await stored();
    expect(after).not.toHaveProperty("convention");
    expect(after).not.toHaveProperty("committee_rules");
    expect(after["report_order"]).toEqual(["2", "1"]);
    const refused = await call("/api/admin/committee-settings", { set: "mini", expected: { cycle: "2027" }, cycle: null }, ROOT);
    expect(refused.status).toBe(400);
  });

  it("null for a field the config does not hold is accepted and changes nothing", async () => {
    const before = await stored();
    const res = await save({ convention: null });
    expect(res.status).toBe(201);
    expect(await stored()).toEqual(before);
  });

  it("a chair is refused (403) before the body is read, and nothing is written", async () => {
    const before = await rawConfig();
    expect((await save({ cycle: "2028" }, CHAIR)).status).toBe(403);
    expect(await rawConfig()).toBe(before);
  });

  it("a stale expected is a conflict (409) and the config is unchanged", async () => {
    expect((await save({ cycle: "2028" })).status).toBe(201);
    const before = await rawConfig();
    const res = await save({ cycle: "2029" }); // still says the cycle is 2027
    expect([res.status, await json(res)]).toEqual([409, { error: "conflict" }]);
    expect(await rawConfig()).toBe(before);
  });

  it("an expected that names a field the stored config lacks, or lacks one it holds, is stale (409)", async () => {
    expect((await save({ cycle: "2028" }, ROOT, deps())).status).toBe(201);
    expect(
      (
        await call(
          "/api/admin/committee-settings",
          { set: "mini", expected: { cycle: "2028", convention: { name: "X", date: "2028-01-01" } }, cycle: "2029" },
          ROOT,
        )
      ).status,
    ).toBe(409);
    expect((await call("/api/admin/committee-settings", { set: "mini", expected: {}, cycle: "2029" }, ROOT)).status).toBe(409);
  });

  it("key order inside expected does not make a current read stale", async () => {
    expect((await save({ convention: { name: "A", date: "2028-01-01" } })).status).toBe(201);
    const res = await call(
      "/api/admin/committee-settings",
      { set: "mini", expected: { convention: { date: "2028-01-01", name: "A" }, cycle: "2027" }, cycle: "2030" },
      ROOT,
    );
    expect(res.status).toBe(201);
  });

  it("a config that changed between the read and the commit is a conflict (409) and nothing half-written", async () => {
    const raced = afterRead("SELECT config_json FROM sets", () =>
      t.db.prepare("UPDATE sets SET config_json = replace(config_json, '\"2027\"', '\"2099\"') WHERE id = 'mini'").run(),
    );
    const v = await version();
    const res = await save({ cycle: "2028" }, ROOT, deps({ db: raced }));
    expect(res.status).toBe(409);
    expect((await stored())["cycle"]).toBe("2099");
    expect(await version()).toBe(v);
  });

  it("an admin demoted between the read and the commit is refused (403) and nothing is written", async () => {
    const raced = afterRead("SELECT config_json FROM sets", () =>
      t.db.prepare("UPDATE members SET admin = 0 WHERE name = 'Ruth Root'").run(),
    );
    expect((await save({ cycle: "2028" }, ROOT, deps({ db: raced }))).status).toBe(403);
    expect((await stored())["cycle"]).toBe("2027");
  });

  it("committee_rules without a basis is refused by the shared validator (400 invalid-config) and nothing is written", async () => {
    const before = await rawConfig();
    const res = await save({ committee_rules: { quorum: { label: "Quorum", detail: "A majority" } } });
    const refusal = await json(res);
    expect([res.status, refusal["error"]]).toEqual([400, "invalid-config"]);
    expect(JSON.stringify(refusal)).toContain("committee_rules.quorum.basis");
    expect(await rawConfig()).toBe(before);
  });

  it("an invalid cycle or convention is refused with the validator's problems (400 invalid-config)", async () => {
    for (const body of [
      { cycle: "" },
      { cycle: "two\nlines" },
      { convention: { name: "X", date: "soon" } },
      { convention: { name: "X", date: "2028-04-15", extra: 1 } },
    ]) {
      const res = await save(body);
      expect([res.status, (await json(res))["error"]]).toEqual([400, "invalid-config"]);
    }
  });

  it("fields that are not committee settings are refused (400 bad-request), and so is a body with nothing to change", async () => {
    const before = await rawConfig();
    for (const body of [
      { statuses: [] },
      { documents: [] },
      { report_order: ["1"] },
      { minority_report: { allowed: false } },
      { name: "Renamed" },
    ]) {
      const res = await save(body);
      expect([res.status, (await json(res))["error"]]).toEqual([400, "bad-request"]);
    }
    expect((await save({})).status).toBe(400);
    expect((await call("/api/admin/committee-settings", { set: "mini", cycle: "2028" }, ROOT)).status).toBe(400); // no expected
    expect((await call("/api/admin/committee-settings", { set: "mini", expected: { statuses: [] }, cycle: "2028" }, ROOT)).status).toBe(
      400,
    ); // expected names another field
    expect(await rawConfig()).toBe(before);
  });

  it("a set that does not exist is 404, and a malformed set id is 400", async () => {
    expect((await call("/api/admin/committee-settings", { set: "nope", expected: {}, cycle: "2028" }, ROOT)).status).toBe(404);
    expect((await call("/api/admin/committee-settings", { set: "No Such", expected: {}, cycle: "2028" }, ROOT)).status).toBe(400);
  });
});
