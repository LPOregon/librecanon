// POST /api/members and the Access policy client (SPEC §10, "The sign-in list follows the tables"): who may change the roster, in what
// order D1 and the Access policy change, and what is refused.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fingerprint } from "../core/members";
import { AccessError, cloudflareAccess, type AccessClient } from "./access";
import { REWRITTEN } from "./members";
import { addComment, addMember, addProposal, addRationale, addStatusEvent } from "./seedD1";
import { KEY, afterBatch, json, writeKit } from "./testkit";
import { readDrift } from "./signInState";
import { openTestDb, type TestDb } from "./testdb";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());

const ROOT = "root@example.org";
const CHAIR = "chair@example.org";
const PAT = "pat@example.org";
const OTHER_CHAIR = "other-chair@example.org";
const NEW = "new.person@example.org";
const STALE = "stale@example.org";
const fp = (email: string) => fingerprint(email, KEY);
const { call, deps, afterRead } = writeKit(() => t.db);

/** The Access policy as a test double: the addresses it holds, what was called and in what order, and what D1 held at each write. */
class FakeAccess implements AccessClient {
  log: string[] = [];
  atWrite: Array<{ members: number }> = [];
  fail: "read" | "write" | null = null;
  /** Awaited at the start of every read: holds a request inside its policy step. */
  gate?: Promise<void>;
  /** Fails only the nth call of one kind (1-based, counted from when it is set). */
  failOn?: { op: "read" | "write"; nth: number };
  /** Runs once after each successful write: a change to the policy landing from elsewhere. */
  afterWrite?: () => void;
  private seen = { read: 0, write: 0 };
  constructor(public emails: string[]) {}
  private failing(op: "read" | "write") {
    if (this.fail === op) return true;
    if (this.failOn?.op !== op) return false;
    return ++this.seen[op] === this.failOn.nth;
  }
  async read() {
    this.log.push("read");
    await this.gate;
    if (this.failing("read")) throw new AccessError("read");
    return [...this.emails];
  }
  async write(emails: string[]) {
    this.log.push("write");
    this.atWrite.push({ members: await count("members") });
    if (this.failing("write")) throw new AccessError("write");
    this.emails = [...emails];
    this.afterWrite?.();
  }
}
let access: FakeAccess;
const withAccess = (over: Parameters<typeof deps>[0] = {}) => deps({ access: () => access, ...over });
const act = (body: Record<string, unknown>, as = ROOT, d = withAccess()) => call("/api/members", body, as, d);

const count = async (table: string) => (await t.db.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())!.n;
const rolesOf = async (email: string) =>
  Object.fromEntries(
    (
      await t.db
        .prepare("SELECT set_id, role FROM member_roles WHERE fingerprint = ?")
        .bind(await fp(email))
        .all<{ set_id: string; role: string }>()
    ).results.map((r) => [r.set_id, r.role]),
  );
const memberOf = async (email: string) =>
  t.db
    .prepare("SELECT name, admin FROM members WHERE fingerprint = ?")
    .bind(await fp(email))
    .first<{ name: string; admin: number }>();
const dump = async () => ({
  members: (await t.db.prepare("SELECT * FROM members ORDER BY fingerprint").all()).results,
  roles: (await t.db.prepare("SELECT * FROM member_roles ORDER BY fingerprint, set_id").all()).results,
  version: (await t.db.prepare("SELECT data_version FROM instance_settings").first())!["data_version"],
});

const config = (id: string) => `v: 2
id: ${id}
name: ${id} committee
short: ${id}
cycle: "2027"
documents:
  - { id: bylaws, file: bylaws.md, title: Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
template: []
`;
beforeEach(async () => {
  await t.reset();
  await addMember(t.db, { fingerprint: await fp(ROOT), name: "Ruth Root", admin: true });
  for (const id of ["mini", "other"])
    expect((await call("/api/admin/import-set", { config: config(id), files: { "bylaws.md": "# Bylaws\n\nOne.\n" } }, ROOT)).status).toBe(
      201,
    );
  await addMember(t.db, { fingerprint: await fp(CHAIR), name: "Chris Chair", roles: { mini: "chair" } });
  await addMember(t.db, { fingerprint: await fp(PAT), name: "Pat Member", roles: { mini: "member" } });
  await addMember(t.db, { fingerprint: await fp(OTHER_CHAIR), name: "Olive Other", roles: { other: "chair" } });
  access = new FakeAccess([ROOT, CHAIR, PAT, OTHER_CHAIR]);
});

describe("add", () => {
  it("writes the Access policy first, then the tables: a half-done add leaves an address too many, never one too few", async () => {
    const res = await act({ action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" }, CHAIR);
    expect(res.status).toBe(201);
    expect(access.emails).toContain(NEW);
    expect(access.atWrite[0]).toEqual({ members: 4 }); // the first write (the address) found the tables as they were
    expect(await memberOf(NEW)).toEqual({ name: "Nina New", admin: 0 });
    expect(await rolesOf(NEW)).toEqual({ mini: "member" });
    expect(await json(res)).toMatchObject({ ok: true, signIn: { added: true } });
  });

  it("lower-cases A to Z only: an address with another letter is another person, on the list and at sign-in", async () => {
    const KIM = "kim@example.org";
    const OTHER = "\u212Aim@example.org";
    expect((await act({ action: "add", email: "KIM@Example.org", name: "Kim One", set: "mini", role: "member" }, CHAIR)).status).toBe(201);
    expect((await act({ action: "tidy" }, "", withAccess({ verify: async () => ({ email: OTHER }) }))).status).toBe(403);
    const res = await act({ action: "add", email: OTHER, name: "Kim Two", set: "mini", role: "alternate" }, CHAIR);
    expect([res.status, (await json(res))["signIn"]]).toMatchObject([201, { added: true }]);
    expect([await memberOf(KIM), await memberOf(OTHER)]).toEqual([
      { name: "Kim One", admin: 0 },
      { name: "Kim Two", admin: 0 },
    ]);
    expect(access.emails.slice(-2)).toEqual([KIM, OTHER]);
  });

  it("refuses an email address as the name (400), and writes nothing", async () => {
    const before = await dump();
    expect((await act({ action: "add", email: NEW, name: NEW, set: "mini", role: "member" }, CHAIR)).status).toBe(400);
    expect(await dump()).toEqual(before);
    expect(access.log).toEqual([]);
  });

  it("stores a fingerprint and never the address, and never returns one", async () => {
    const res = await act({ action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" }, CHAIR);
    expect(await res.clone().text()).not.toContain("example.org");
    const rows = JSON.stringify([
      (await t.db.prepare("SELECT * FROM members").all()).results,
      (await t.db.prepare("SELECT * FROM member_roles").all()).results,
    ]);
    expect(rows).not.toContain("new.person");
  });

  it("lets a chair add an alternate, a non-voting member or a member to their own set, and nothing more", async () => {
    for (const role of ["alternate", "nonvoting", "member"])
      expect((await act({ action: "add", email: `${role}@example.org`, name: `A ${role}`, set: "mini", role }, CHAIR)).status).toBe(201);
    const before = await dump();
    access.log = [];
    for (const body of [
      { action: "add", email: NEW, name: "Nina", set: "mini", role: "chair" }, // the chair is the admin's to name
      { action: "add", email: NEW, name: "Nina", admin: true }, // so is the admin flag
      { action: "add", email: NEW, name: "Nina", set: "mini", role: "member", admin: true }, // even beside a role the chair may give
      { action: "add", email: NEW, name: "Nina", set: "other", role: "member" }, // another committee's roster
    ])
      expect((await act(body, CHAIR)).status).toBe(403);
    expect(await dump()).toEqual(before);
    expect(access.log).toEqual([]); // refused before the policy, not after it
  });

  it.each([
    ["a member", PAT],
    ["the chair of another set", OTHER_CHAIR],
  ])("refuses %s, and touches neither the tables nor the policy", async (_, as) => {
    const before = await dump();
    expect((await act({ action: "add", email: NEW, name: "Nina", set: "mini", role: "member" }, as)).status).toBe(403);
    expect(await dump()).toEqual(before);
    expect(access.log).toEqual([]);
  });

  it("lets an admin name a chair in any set, and make an admin", async () => {
    expect((await act({ action: "add", email: NEW, name: "Nina New", set: "other", role: "chair" })).status).toBe(201);
    expect((await act({ action: "add", email: "second@example.org", name: "Sam Second", admin: true })).status).toBe(201);
    expect(await rolesOf(NEW)).toEqual({ other: "chair" });
    expect(await memberOf("second@example.org")).toEqual({ name: "Sam Second", admin: 1 });
  });

  it("gives a person already on the list a role in another set without touching the policy", async () => {
    const res = await act({ action: "add", email: PAT, name: "Pat Member", set: "other", role: "nonvoting" }, OTHER_CHAIR);
    expect(res.status).toBe(201);
    expect(await rolesOf(PAT)).toEqual({ mini: "member", other: "nonvoting" });
    expect(access.atWrite).toEqual([]); // nothing to add, nothing stale: no write
    expect(await json(res)).toMatchObject({ signIn: { added: false } });
  });

  it("refuses a person who already holds a role in that set (409), keeping the name they have", async () => {
    const res = await act({ action: "add", email: PAT, name: "Someone Else", set: "mini", role: "alternate" }, CHAIR);
    expect(res.status).toBe(409);
    expect(await json(res)).toEqual({ error: "exists" });
    expect(await memberOf(PAT)).toEqual({ name: "Pat Member", admin: 0 });
    expect(await rolesOf(PAT)).toEqual({ mini: "member" });
  });

  it.each([
    ["no action", { email: NEW, name: "N N", set: "mini", role: "member" }],
    ["an unknown action", { action: "promote", email: NEW, name: "N N", set: "mini", role: "member" }],
    ["an address that is not one", { action: "add", email: "not an address", name: "N N", set: "mini", role: "member" }],
    ["an address of a header injection", { action: "add", email: "a@b.org\nX: y", name: "N N", set: "mini", role: "member" }],
    ["a name the roster refuses", { action: "add", email: NEW, name: "<b>N</b>", set: "mini", role: "member" }],
    ["no name", { action: "add", email: NEW, set: "mini", role: "member" }],
    ["a role that does not exist", { action: "add", email: NEW, name: "N N", set: "mini", role: "king" }],
    ["a role without a set", { action: "add", email: NEW, name: "N N", role: "member" }],
    ["nothing to grant", { action: "add", email: NEW, name: "N N" }],
    ["an admin flag that is text", { action: "add", email: NEW, name: "N N", admin: "yes" }],
    ["a field of its own invention", { action: "add", email: NEW, name: "N N", set: "mini", role: "member", fingerprint: "f".repeat(64) }],
  ])("refuses %s (400) before anything is written", async (_, body) => {
    const before = await dump();
    expect((await act(body)).status).toBe(400);
    expect(await dump()).toEqual(before);
    expect(access.log).toEqual([]);
  });

  it("refuses a set that does not exist (404)", async () => {
    expect((await act({ action: "add", email: NEW, name: "N N", set: "nowhere", role: "member" })).status).toBe(404);
    expect(access.log).toEqual([]);
  });

  it("matches the address whatever its case: Access and the fingerprint both fold it", async () => {
    expect(
      (await act({ action: "add", email: "  New.Person@Example.ORG ", name: "Nina New", set: "mini", role: "member" }, CHAIR)).status,
    ).toBe(201);
    expect(await rolesOf(NEW)).toEqual({ mini: "member" });
    expect(access.emails).toContain(NEW);
  });

  it("is refused (502) when the policy cannot be changed, and writes nothing to the tables", async () => {
    access.fail = "write";
    const before = await dump();
    const res = await act({ action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" }, CHAIR);
    expect(res.status).toBe(502);
    expect(await json(res)).toEqual({ error: "sign-in-list-failed" });
    expect(await dump()).toEqual(before);
  });

  it("is refused (503) when the Access settings are not there, and writes nothing", async () => {
    const before = await dump();
    const res = await act({ action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" }, CHAIR, deps());
    expect([res.status, await json(res)]).toEqual([503, { error: "access-not-configured" }]);
    expect(await dump()).toEqual(before);
  });

  it("a chair demoted after the checks is refused (403): the policy kept the address, the tables kept nothing", async () => {
    const raced = afterBatch(t.db, 2, () => t.db.prepare("DELETE FROM member_roles WHERE fingerprint = ?").bind(CHAIR_FP).run());
    const res = await act({ action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" }, CHAIR, withAccess({ db: raced }));
    expect(res.status).toBe(403);
    expect(await memberOf(NEW)).toBeNull();
    expect(access.emails).toContain(NEW); // the one thing left behind: an address too many, which a tidy removes
    expect(await readDrift(t.db)).toMatchObject({ step: "tidy" }); // and Admin says so until that tidy
  });

  it("a refused add that found its address already on the policy leaves no marker: nothing changed", async () => {
    access.emails = [...access.emails, NEW];
    const raced = afterBatch(t.db, 2, () => t.db.prepare("DELETE FROM member_roles WHERE fingerprint = ?").bind(CHAIR_FP).run());
    expect(
      (await act({ action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" }, CHAIR, withAccess({ db: raced }))).status,
    ).toBe(403);
    expect(await readDrift(t.db)).toBeNull();
  });

  it("puts an address back that a simultaneous change to the policy overwrote after the commit", async () => {
    const overwritten = () => ((access.emails = access.emails.filter((e) => e !== NEW)), Promise.resolve());
    const res = await act(
      { action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" },
      CHAIR,
      withAccess({ db: afterBatch(t.db, 3, overwritten) }),
    );
    expect(res.status).toBe(201);
    expect(access.emails).toContain(NEW);
  });

  it("repeating an add repairs the policy and leaves the tables, the name and data_version alone", async () => {
    access.emails = access.emails.filter((e) => e !== PAT); // the address was lost
    const before = await dump();
    const res = await act({ action: "add", email: PAT, name: "Another Name", set: "mini", role: "member" }, CHAIR);
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ signIn: { added: false }, dataVersion: null });
    expect(access.emails).toContain(PAT);
    expect(await dump()).toEqual(before);
  });

  it("puts the address of a person already on the list onto the policy when they gain a role elsewhere", async () => {
    access.emails = access.emails.filter((e) => e !== PAT);
    expect((await act({ action: "add", email: PAT, name: "Pat Member", set: "other", role: "member" }, OTHER_CHAIR)).status).toBe(201);
    expect(access.emails).toContain(PAT);
  });

  it("makes a person already on the list an admin when an admin adds them as one", async () => {
    expect((await act({ action: "add", email: PAT, name: "Pat Member", admin: true })).status).toBe(201);
    expect((await memberOf(PAT))!.admin).toBe(1);
  });

  it("puts an address back when a simultaneous change both dropped it and put a stale one in its place", async () => {
    const swapped = () => ((access.emails = [...access.emails.filter((e) => e !== NEW), STALE]), Promise.resolve());
    await act(
      { action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" },
      CHAIR,
      withAccess({ db: afterBatch(t.db, 3, swapped) }),
    );
    expect(access.emails.sort()).toEqual([ROOT, CHAIR, PAT, OTHER_CHAIR, NEW].sort());
  });

  it("repeating an admin's add is a repeat, not a conflict", async () => {
    const before = await dump();
    expect((await act({ action: "add", email: ROOT, name: "Ruth Root", admin: true })).status).toBe(201);
    expect(await dump()).toEqual(before); // nothing written, data_version included
  });

  it("is refused (400) for an address with an invisible character in it", async () => {
    for (const email of ["new\u200b.person@example.org", "new\u00ad@example.org", "new\u0000@example.org"])
      expect((await act({ action: "add", email, name: "N N", set: "mini", role: "member" }, CHAIR)).status).toBe(400);
  });

  it("is a conflict (409), not a server error, when the set disappears after the checks", async () => {
    const vanish = () =>
      t.db.batch(
        ["base_texts WHERE set_id", "documents WHERE set_id", "member_roles WHERE set_id", "sets WHERE id"].map((where) =>
          t.db.prepare(`DELETE FROM ${where} = 'other'`),
        ),
      );
    expect(
      (
        await act(
          { action: "add", email: NEW, name: "Nina New", set: "other", role: "member" },
          ROOT,
          withAccess({ db: afterBatch(t.db, 2, vanish) }),
        )
      ).status,
    ).toBe(409);
  });

  it("a person already on the list who is removed after the checks is a conflict (409), not a half-written role", async () => {
    const gone = () => t.db.prepare("DELETE FROM members WHERE fingerprint = ?").bind(PAT_FP).run();
    const res = await act(
      { action: "add", email: PAT, name: "Pat Member", set: "other", role: "member" },
      OTHER_CHAIR,
      withAccess({ db: afterBatch(t.db, 2, gone) }),
    );
    expect(res.status).toBe(409);
    expect(await rolesOf(PAT)).toEqual({});
  });

  it("does not write the policy for an address it already holds", async () => {
    access.emails.push(NEW);
    expect((await act({ action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" }, CHAIR)).status).toBe(201);
    expect(access.atWrite).toEqual([]);
  });

  it("the same person added by someone else after the checks is a conflict (409), and their entry stands", async () => {
    const theirs = () =>
      call("/api/members", { action: "add", email: NEW, name: "First Name", set: "other", role: "member" }, OTHER_CHAIR, withAccess());
    const res = await act(
      { action: "add", email: NEW, name: "Second Name", set: "mini", role: "member" },
      CHAIR,
      withAccess({ db: afterBatch(t.db, 2, theirs) }),
    );
    expect(res.status).toBe(409);
    expect(await memberOf(NEW)).toEqual({ name: "First Name", admin: 0 });
    expect(await rolesOf(NEW)).toEqual({ other: "member" });
  });
});
let CHAIR_FP = "";
beforeEach(async () => void (CHAIR_FP = await fp(CHAIR)));

describe("remove", () => {
  it("changes the tables first, then the policy: writes are refused from the moment the entry is gone", async () => {
    const res = await act({ action: "remove", email: PAT, set: "mini" }, CHAIR);
    expect(res.status).toBe(201);
    expect(await memberOf(PAT)).toBeNull();
    expect(access.emails).not.toContain(PAT);
    expect(access.atWrite[0]).toEqual({ members: 3 }); // when the address went, the entry was already gone
    expect(await json(res)).toMatchObject({ signIn: { removed: true } });
  });

  it("keeps a person who holds a role elsewhere on the list, and removes only the role", async () => {
    await act({ action: "add", email: PAT, name: "Pat Member", set: "other", role: "member" }, OTHER_CHAIR);
    await t.db
      .prepare("INSERT INTO rankings SELECT set_id,fingerprint,'[]','[]','now' FROM member_roles WHERE fingerprint=?")
      .bind(await fp(PAT))
      .run();
    access.log = [];
    expect((await act({ action: "remove", email: PAT, set: "mini" }, CHAIR)).status).toBe(201);
    expect((await t.db.prepare("SELECT set_id FROM rankings").all()).results).toEqual([{ set_id: "other" }]);
    expect(await rolesOf(PAT)).toEqual({ other: "member" });
    expect(access.emails).toContain(PAT);
  });

  it("keeps an admin who loses their last role, still an admin and still on the list", async () => {
    await act({ action: "add", email: ROOT, name: "Ruth Root", set: "mini", role: "member" });
    expect((await act({ action: "remove", email: ROOT, set: "mini" }, CHAIR)).status).toBe(201);
    expect(await memberOf(ROOT)).toEqual({ name: "Ruth Root", admin: 1 });
    expect(access.emails).toContain(ROOT);
  });

  it("will not let a chair remove a chair, a person of another set, or one who holds no role in theirs", async () => {
    const before = await dump();
    expect((await act({ action: "remove", email: CHAIR, set: "mini" }, CHAIR)).status).toBe(403); // the chair themself, and a chair
    expect((await act({ action: "remove", email: OTHER_CHAIR, set: "mini" }, CHAIR)).status).toBe(404);
    expect((await act({ action: "remove", email: PAT, set: "other" }, CHAIR)).status).toBe(403);
    expect((await act({ action: "remove", email: PAT }, CHAIR)).status).toBe(403); // wholly off the list: the admin's
    expect(await dump()).toEqual(before);
  });

  it("refuses a chair acting on another chair before it reaches the transaction", async () => {
    await addMember(t.db, { fingerprint: await fp("chair2@example.org"), name: "Cleo Chair", roles: { mini: "chair" } });
    let reached = false;
    for (const body of [
      { action: "remove", email: "chair2@example.org", set: "mini" },
      { action: "set-role", email: "chair2@example.org", set: "mini", role: "member" },
    ]) {
      const watch = afterBatch(t.db, 3, async () => void (reached = true)); // the 3rd batch is the write
      expect((await act(body, CHAIR, withAccess({ db: watch }))).status).toBe(403);
    }
    expect(reached).toBe(false);
  });

  it("reports a failure after the tables changed as a failed sign-in step, not as a failed request", async () => {
    const real = t.db;
    const broken = {
      prepare: (sql: string) => {
        const st = real.prepare(sql);
        return sql.includes("sum(admin)")
          ? {
              bind: () => broken.prepare(sql),
              first: async () => {
                throw new Error("D1 went away");
              },
              all: st.all,
              run: st.run,
            }
          : st;
      },
      batch: real.batch.bind(real),
    } as unknown as typeof real;
    const res = await act({ action: "remove", email: PAT, set: "mini" }, CHAIR, withAccess({ db: broken }));
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ signIn: { failed: "remove" } });
    expect(await memberOf(PAT)).toBeNull();
  });

  it("will not let a member remove anyone", async () => {
    expect((await act({ action: "remove", email: CHAIR, set: "mini" }, PAT)).status).toBe(403);
  });

  it("lets an admin remove a chair, and a person from every set at once", async () => {
    expect((await act({ action: "remove", email: CHAIR, set: "mini" })).status).toBe(201);
    expect(await rolesOf(CHAIR)).toEqual({});
    expect((await act({ action: "remove", email: OTHER_CHAIR })).status).toBe(201);
    expect(await memberOf(OTHER_CHAIR)).toBeNull();
    expect(access.emails).not.toContain(OTHER_CHAIR);
  });

  it("never removes the caller", async () => {
    await act({ action: "add", email: "second@example.org", name: "Sam Second", admin: true });
    const before = await dump();
    for (const body of [
      { action: "remove", email: ROOT },
      { action: "remove", email: ROOT, set: "mini" },
    ]) {
      const res = await act(body);
      expect(res.status).toBe(409);
      expect(await json(res)).toEqual({ error: "self" });
    }
    expect(await dump()).toEqual(before);
  });

  it("cannot leave the instance without an admin: the only other admin goes, the caller (an admin) stays, and the last cannot go", async () => {
    await act({ action: "add", email: "second@example.org", name: "Sam Second", admin: true });
    expect((await act({ action: "remove", email: "second@example.org" })).status).toBe(201);
    expect((await t.db.prepare("SELECT count(*) AS n FROM members WHERE admin = 1").first<{ n: number }>())!.n).toBe(1);
    expect((await act({ action: "remove", email: ROOT })).status).toBe(409);
    expect((await act({ action: "set-admin", email: ROOT, admin: false })).status).toBe(409);
  });

  it("is refused (503) when a removal needs the policy and the Access settings are not there, and writes nothing", async () => {
    const before = await dump();
    expect((await act({ action: "remove", email: PAT, set: "mini" }, CHAIR, deps())).status).toBe(503);
    expect(await dump()).toEqual(before);
  });

  it("keeps the D1 role change when Access is not set up and says the sign-in list was skipped (not tidied)", async () => {
    await act({ action: "add", email: PAT, name: "Pat Member", set: "other", role: "member" }, OTHER_CHAIR);
    const res = await act({ action: "remove", email: PAT, set: "mini" }, CHAIR, deps());
    expect([res.status, await json(res)]).toMatchObject([201, { signIn: { skipped: true, removed: false } }]);
    expect(await rolesOf(PAT)).toEqual({ other: "member" });
    const ok = await act({ action: "remove", email: PAT, set: "other" }, OTHER_CHAIR);
    expect(await json(ok)).not.toMatchObject({ signIn: { skipped: true } });
  });

  it("refuses a person who is not on the list (404)", async () => {
    expect((await act({ action: "remove", email: "nobody@example.org", set: "mini" }, CHAIR)).status).toBe(404);
    expect(access.log).toEqual([]);
  });

  it("reports a policy that could not be changed after the tables were: saved, but not on the sign-in list yet", async () => {
    access.fail = "write";
    const res = await act({ action: "remove", email: PAT, set: "mini" }, CHAIR);
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ ok: true, signIn: { removed: false, failed: "remove" } });
    expect(await memberOf(PAT)).toBeNull();
    expect(access.emails).toContain(PAT); // an address too many, which the next change removes
  });

  it("is a conflict (409) when the person's role changed after the checks", async () => {
    const promote = () => t.db.prepare("UPDATE member_roles SET role = 'chair' WHERE fingerprint = ?").bind(PAT_FP).run();
    const res = await act({ action: "remove", email: PAT, set: "mini" }, CHAIR, withAccess({ db: afterBatch(t.db, 2, promote) }));
    expect(res.status).toBe(409);
    expect(await rolesOf(PAT)).toEqual({ mini: "chair" });
    expect(access.log).toEqual([]);
  });

  it("is a conflict (409), and nothing is removed, when the person gains a role elsewhere after the checks: the entry would take it with it", async () => {
    const gains = () =>
      t.db.prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'other', 'member')").bind(PAT_FP).run();
    const res = await act({ action: "remove", email: PAT, set: "mini" }, CHAIR, withAccess({ db: afterBatch(t.db, 2, gains) }));
    expect(res.status).toBe(409);
    expect(await rolesOf(PAT)).toEqual({ mini: "member", other: "member" });
    expect(access.log).toEqual([]);
  });

  it("an admin demoted after the checks is refused (403) and nothing is removed", async () => {
    const raced = afterBatch(t.db, 2, () => t.db.prepare("UPDATE members SET admin = 0 WHERE fingerprint = ?").bind(ROOT_FP).run());
    const res = await act({ action: "remove", email: OTHER_CHAIR }, ROOT, withAccess({ db: raced }));
    expect(res.status).toBe(403);
    expect(await memberOf(OTHER_CHAIR)).not.toBeNull();
  });
});
let PAT_FP = "";
let ROOT_FP = "";
beforeEach(async () => {
  PAT_FP = await fp(PAT);
  ROOT_FP = await fp(ROOT);
});

describe("set-role and set-admin", () => {
  it("lets a chair move a member among alternate, non-voting and member, and touches no policy", async () => {
    for (const role of ["alternate", "nonvoting", "member"]) {
      expect((await act({ action: "set-role", email: PAT, set: "mini", role }, CHAIR)).status).toBe(201);
      expect(await rolesOf(PAT)).toEqual({ mini: role });
    }
    expect(access.log).toEqual([]);
  });

  it("clears a ranking when the member loses the vote, and no one else's", async () => {
    const put = async (email: string) =>
      t.db
        .prepare("INSERT INTO rankings VALUES ('mini',?,'[]','[]','now')")
        .bind(await fp(email))
        .run();
    await put(PAT);
    await put(CHAIR);
    expect((await act({ action: "set-role", email: PAT, set: "mini", role: "alternate" }, CHAIR)).status).toBe(201);
    expect((await t.db.prepare("SELECT fingerprint FROM rankings").all()).results).toEqual([{ fingerprint: await fp(CHAIR) }]);
  });

  it("takes down the meeting's line when its chair is demoted or removed", async () => {
    await addProposal(t.db, { set: "mini", id: "A", number: 1, changes: {} });
    await addProposal(t.db, { set: "other", id: "Z", number: 2, changes: {} });
    const lines = () => t.db.prepare("INSERT OR REPLACE INTO meeting_now VALUES ('mini', 'A', 'now'), ('other', 'Z', 'now')").run();
    const left = async () =>
      (await t.db.prepare("SELECT set_id FROM meeting_now ORDER BY set_id").all<{ set_id: string }>()).results.map((r) => r.set_id);
    const after = async (req: Record<string, unknown>) => {
      await lines();
      expect((await act(req, ROOT)).status).toBe(201);
      return left();
    };
    expect(await after({ action: "set-role", email: PAT, set: "mini", role: "alternate" })).toEqual(["mini", "other"]);
    expect(await after({ action: "set-role", email: CHAIR, set: "mini", role: "member" })).toEqual(["other"]);
    expect(await after({ action: "set-role", email: CHAIR, set: "mini", role: "chair" })).toEqual(["mini", "other"]);
    expect(await after({ action: "remove", email: CHAIR, set: "mini" })).toEqual(["other"]);
    // Removed from the instance.
    expect(await after({ action: "remove", email: OTHER_CHAIR })).toEqual(["mini"]);
  });

  it("will not let a chair name a chair, change a chair, or act in another set", async () => {
    const before = await dump();
    expect((await act({ action: "set-role", email: PAT, set: "mini", role: "chair" }, CHAIR)).status).toBe(403);
    expect((await act({ action: "set-role", email: CHAIR, set: "mini", role: "member" }, CHAIR)).status).toBe(403);
    expect((await act({ action: "set-role", email: PAT, set: "mini", role: "member" }, OTHER_CHAIR)).status).toBe(403);
    expect((await act({ action: "set-role", email: PAT, set: "mini", role: "member" }, PAT)).status).toBe(403);
    expect(await dump()).toEqual(before);
  });

  it("lets an admin name a chair", async () => {
    expect((await act({ action: "set-role", email: PAT, set: "mini", role: "chair" })).status).toBe(201);
    expect(await rolesOf(PAT)).toEqual({ mini: "chair" });
  });

  it("refuses a set that does not exist, and a person who is not on the roster (404)", async () => {
    expect((await act({ action: "set-role", email: PAT, set: "nowhere", role: "member" })).status).toBe(404);
    expect((await act({ action: "set-role", email: NEW, set: "mini", role: "member" })).status).toBe(404);
  });

  describe("a first role in a set, for someone already on the roster", () => {
    it("lets an admin give any role, chair included, in any set, with no policy call", async () => {
      for (const [role, set] of [
        ["member", "other"],
        ["chair", "mini"],
      ] as const) {
        expect((await act({ action: "set-role", email: ROOT, set, role })).status).toBe(201);
        expect((await rolesOf(ROOT))[set]).toBe(role);
      }
      expect(access.log).toEqual([]);
    });

    it("is the admin's alone: a chair gets the same 404 as for a stranger, so ids cannot be probed, and nothing is written", async () => {
      const before = await dump();
      const id = (await t.db
        .prepare("SELECT id FROM members WHERE fingerprint = ?")
        .bind(await fp(OTHER_CHAIR))
        .first<{ id: number }>())!.id;
      for (const body of [{ id }, { email: OTHER_CHAIR }, { email: ROOT }, { id: 99999 }, { email: NEW }]) {
        expect([(await act({ action: "set-role", set: "mini", role: "member", ...body }, CHAIR)).status, "mini"]).toEqual([404, "mini"]);
      }
      expect((await act({ action: "set-role", email: ROOT, set: "mini", role: "chair" }, CHAIR)).status).toBe(403);
      expect((await act({ action: "set-role", email: ROOT, set: "other", role: "member" }, CHAIR)).status).toBe(403);
      expect((await act({ action: "set-role", email: ROOT, set: "mini", role: "member" }, PAT)).status).toBe(403);
      expect(await dump()).toEqual(before);
    });

    it("is a conflict (409) when the person gained a role in that set after the checks, and keeps that role", async () => {
      const gain = () =>
        t.db.prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'other', 'chair')").bind(PAT_FP).run();
      const res = await act(
        { action: "set-role", email: PAT, set: "other", role: "member" },
        ROOT,
        withAccess({ db: afterBatch(t.db, 2, gain) }),
      );
      expect(res.status).toBe(409);
      expect((await rolesOf(PAT))["other"]).toBe("chair");
    });

    it("is a conflict (409) when the person was removed and added back (a new id) after the checks", async () => {
      const id = (await t.db
        .prepare("SELECT id FROM members WHERE fingerprint = ?")
        .bind(await fp(OTHER_CHAIR))
        .first<{ id: number }>())!.id;
      const reuse = async () => {
        await t.db
          .prepare("DELETE FROM member_roles WHERE fingerprint = ?")
          .bind(await fp(OTHER_CHAIR))
          .run();
        await t.db
          .prepare("DELETE FROM members WHERE fingerprint = ?")
          .bind(await fp(OTHER_CHAIR))
          .run();
        await addMember(t.db, { fingerprint: await fp(OTHER_CHAIR), name: "Olive Again" });
      };
      expect(
        (await act({ action: "set-role", id, set: "mini", role: "member" }, ROOT, withAccess({ db: afterBatch(t.db, 2, reuse) }))).status,
      ).toBe(409);
      expect(await rolesOf(OTHER_CHAIR)).toEqual({});
    });

    it("an admin demoted after the checks cannot give a role (403)", async () => {
      const raced = afterBatch(
        t.db,
        2,
        async () =>
          void (await t.db
            .prepare("UPDATE members SET admin = 0 WHERE fingerprint = ?")
            .bind(await fp(ROOT))
            .run()),
      );
      expect((await act({ action: "set-role", email: PAT, set: "other", role: "member" }, ROOT, withAccess({ db: raced }))).status).toBe(
        403,
      );
      expect((await rolesOf(PAT))["other"]).toBeUndefined();
    });
  });

  it("is a conflict (409) when the role changed after the checks", async () => {
    const promote = () => t.db.prepare("UPDATE member_roles SET role = 'chair' WHERE fingerprint = ?").bind(PAT_FP).run();
    const res = await act(
      { action: "set-role", email: PAT, set: "mini", role: "alternate" },
      CHAIR,
      withAccess({ db: afterBatch(t.db, 2, promote) }),
    );
    expect(res.status).toBe(409);
    expect(await rolesOf(PAT)).toEqual({ mini: "chair" });
  });

  it("a chair demoted after the checks cannot change a role (403)", async () => {
    const raced = afterBatch(t.db, 2, () => t.db.prepare("DELETE FROM member_roles WHERE fingerprint = ?").bind(CHAIR_FP).run());
    expect((await act({ action: "set-role", email: PAT, set: "mini", role: "alternate" }, CHAIR, withAccess({ db: raced }))).status).toBe(
      403,
    );
    expect(await rolesOf(PAT)).toEqual({ mini: "member" });
  });

  it("an admin demoted after the checks cannot make an admin (403)", async () => {
    const raced = afterBatch(t.db, 2, () => t.db.prepare("UPDATE members SET admin = 0 WHERE fingerprint = ?").bind(ROOT_FP).run());
    expect((await act({ action: "set-admin", email: PAT, admin: true }, ROOT, withAccess({ db: raced }))).status).toBe(403);
    expect((await memberOf(PAT))!.admin).toBe(0);
  });

  it("will not unmake an admin who holds no role (409): they would keep a place on the list with no rights", async () => {
    await act({ action: "add", email: "second@example.org", name: "Sam Second", admin: true });
    const res = await act({ action: "set-admin", email: "second@example.org", admin: false });
    expect([res.status, await json(res)]).toEqual([409, { error: "no-roles" }]);
    expect((await memberOf("second@example.org"))!.admin).toBe(1);
  });

  describe("clearing the admin flag while the person's roles change", () => {
    const SECOND = "second@example.org";
    const clear = async (meanwhile: () => Promise<unknown>) =>
      act({ action: "set-admin", email: SECOND, admin: false }, ROOT, withAccess({ db: afterBatch(t.db, 2, meanwhile) }));
    const loseRole = async (set = "mini") => {
      expect((await act({ action: "remove", email: SECOND, set })).status).toBe(201);
    };
    beforeEach(async () => {
      await addMember(t.db, { fingerprint: await fp(SECOND), name: "Sam Second", admin: true, roles: { mini: "member" } });
      access.emails.push(SECOND);
    });

    it("is a conflict (409) when their last role went, and they stay an admin until someone decides again", async () => {
      const res = await clear(loseRole);
      expect([res.status, await json(res)]).toEqual([409, { error: "conflict" }]);
      expect((await memberOf(SECOND))!.admin).toBe(1);
      const again = await act({ action: "set-admin", email: SECOND, admin: false });
      expect([again.status, await json(again)]).toEqual([409, { error: "no-roles" }]);
    });

    it("is a conflict (409) when the set's roles were cleared", async () => {
      const res = await clear(async () => expect((await act({ action: "clear-set", set: "mini" })).status).toBe(201));
      expect(res.status).toBe(409);
      expect((await memberOf(SECOND))!.admin).toBe(1);
    });

    it("goes ahead when they still hold a role in another set", async () => {
      expect((await act({ action: "set-role", email: SECOND, set: "other", role: "member" })).status).toBe(201);
      expect((await clear(loseRole)).status).toBe(201);
      expect((await memberOf(SECOND))!.admin).toBe(0);
      expect(await rolesOf(SECOND)).toEqual({ other: "member" });
    });

    it("goes ahead when their last role went and they hold a pending founding grant", async () => {
      await t.db
        .prepare("UPDATE members SET founding = '' WHERE fingerprint = ?")
        .bind(await fp(SECOND))
        .run();
      expect((await clear(loseRole)).status).toBe(201);
      expect((await memberOf(SECOND))!.admin).toBe(0);
    });

    it("is a conflict (409) when they were removed, and puts no one back", async () => {
      const res = await clear(async () => expect((await act({ action: "remove", email: SECOND })).status).toBe(201));
      expect(res.status).toBe(409);
      expect(await memberOf(SECOND)).toBeNull();
    });

    it("another admin clearing it first leaves the same result, and one whose own flag went is refused (403)", async () => {
      expect((await clear(() => act({ action: "set-admin", email: SECOND, admin: false }))).status).toBe(201);
      expect((await memberOf(SECOND))!.admin).toBe(0);
      expect((await act({ action: "set-admin", email: SECOND, admin: true })).status).toBe(201);
      expect((await act({ action: "set-role", email: ROOT, set: "other", role: "member" })).status).toBe(201);
      expect((await clear(() => act({ action: "set-admin", email: ROOT, admin: false }, SECOND))).status).toBe(403);
      expect((await memberOf(SECOND))!.admin).toBe(1);
    });
  });

  it("writes nothing when the flag is already as asked", async () => {
    const before = await dump();
    expect((await act({ action: "set-admin", email: ROOT, admin: true })).status).toBe(201);
    expect(await dump()).toEqual(before);
  });

  it("makes and unmakes an admin, for an admin only, and never the caller's own", async () => {
    expect((await act({ action: "set-admin", email: PAT, admin: true }, CHAIR)).status).toBe(403);
    expect((await act({ action: "set-admin", email: PAT, admin: true })).status).toBe(201);
    expect((await memberOf(PAT))!.admin).toBe(1);
    expect((await act({ action: "set-admin", email: PAT, admin: false })).status).toBe(201);
    expect((await memberOf(PAT))!.admin).toBe(0);
    const own = await act({ action: "set-admin", email: ROOT, admin: false });
    expect([own.status, await json(own)]).toEqual([409, { error: "self" }]);
    expect((await memberOf(ROOT))!.admin).toBe(1);
  });
});

describe("the sign-in list is tidied after a change, and on demand", () => {
  it("removes an address whose fingerprint is not in the tables, and reports a count, never an address", async () => {
    access.emails.push(STALE);
    const res = await act({ action: "tidy" }, CHAIR);
    expect(res.status).toBe(201);
    expect(access.emails).not.toContain(STALE);
    expect(access.emails).toEqual([ROOT, CHAIR, PAT, OTHER_CHAIR]);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ ok: true, signIn: { tidied: 1, held: 0 } });
    expect(text).not.toContain("stale");
  });

  it("runs after an add, and keeps the new person", async () => {
    access.emails.push(STALE);
    await act({ action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" }, CHAIR);
    expect(access.emails.sort()).toEqual([ROOT, CHAIR, PAT, OTHER_CHAIR, NEW].sort());
  });

  it("does nothing, with no write, when there is nothing to tidy", async () => {
    expect(await json(await act({ action: "tidy" }))).toMatchObject({ signIn: { tidied: 0, held: 0 } });
    expect(access.atWrite).toEqual([]);
  });

  it("holds a tidy that would remove more than half the addresses, reports the count, and an admin's confirmation applies it", async () => {
    access.emails = [ROOT, "a1@example.org", "a2@example.org", "a3@example.org"];
    const held = await act({ action: "tidy" }, ROOT);
    expect(await json(held)).toMatchObject({ signIn: { tidied: 0, held: 3 } });
    expect(access.emails).toHaveLength(4);
    expect(access.atWrite).toEqual([]);
    const applied = await act({ action: "tidy", confirm: true }, ROOT);
    expect(await json(applied)).toMatchObject({ signIn: { tidied: 3, held: 0 } });
    expect(access.emails).toEqual([ROOT]);
  });

  it("applies exactly half without a confirmation, and refuses a confirmation from a chair (403)", async () => {
    access.emails = [ROOT, CHAIR, PAT, OTHER_CHAIR, "a1@example.org", "a2@example.org", "a3@example.org", "a4@example.org"];
    expect(await json(await act({ action: "tidy" }, CHAIR))).toMatchObject({ signIn: { tidied: 4, held: 0 } });
    access.emails.push("b1@example.org", "b2@example.org", "b3@example.org", "b4@example.org", "b5@example.org");
    expect((await act({ action: "tidy", confirm: true }, CHAIR)).status).toBe(403);
    expect(access.emails).toHaveLength(9);
  });

  it("holds the tidy but not the explicit removal when a remove happens beside stale addresses", async () => {
    access.emails = [ROOT, CHAIR, PAT, "a1@example.org", "a2@example.org", "a3@example.org", "a4@example.org"];
    const res = await act({ action: "remove", email: PAT, set: "mini" }, CHAIR);
    expect(await json(res)).toMatchObject({ signIn: { removed: true, held: 4 } });
    expect(access.emails).not.toContain(PAT);
    expect(access.emails).toContain("a1@example.org");
  });

  it("counts the half against what is left once the removed address is out", async () => {
    access.emails = [ROOT, CHAIR, PAT, OTHER_CHAIR, "a1@example.org", "a2@example.org", "a3@example.org", "a4@example.org"];
    expect(await json(await act({ action: "remove", email: PAT, set: "mini" }, CHAIR))).toMatchObject({
      signIn: { removed: true, tidied: 0, held: 4 },
    }); // 4 of the 7 left
  });

  it("never runs on tables it cannot trust: no admin in them", async () => {
    await t.db.prepare("UPDATE members SET admin = 0").run();
    access.emails.push(STALE);
    const res = await act({ action: "tidy" }, CHAIR);
    expect(res.status).toBe(409);
    expect(access.emails).toContain(STALE);
    expect(access.log).toEqual([]);
  });

  it("is not run after a change either when the tables cannot be trusted: the stale address stays and the step is reported", async () => {
    access.emails.push(STALE);
    await t.db.prepare("UPDATE members SET admin = 0").run();
    const res = await act({ action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" }, CHAIR);
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ signIn: { added: true, tidied: 0, failed: "tidy" } });
    expect(access.emails).toContain(STALE);
  });

  it("writes nothing when the caller is demoted while the policy is being read", async () => {
    access.emails.push(STALE);
    const demote = async () =>
      void (await t.db
        .prepare("UPDATE member_roles SET role = 'member' WHERE fingerprint = ?")
        .bind(await fp(CHAIR))
        .run());
    access.gate = { then: (resolve: () => void) => void demote().then(resolve) } as unknown as Promise<void>;
    const res = await act({ action: "tidy" }, CHAIR);
    expect(res.status).toBe(403);
    expect(access.log).toEqual(["read"]);
    expect(access.emails).toContain(STALE);
  });

  it("takes the sign-in lease at the time it is taken, not at the start of the request", async () => {
    const ticks = ["2026-12-05T10:00:00.000Z", "2026-12-05T10:00:30.000Z"];
    let held: unknown;
    access.gate = {
      then: (resolve: () => void) =>
        void t.db
          .prepare("SELECT lease_until FROM sign_in_state")
          .first()
          .then((r) => ((held = r?.["lease_until"]), resolve())),
    } as unknown as Promise<void>;
    expect((await act({ action: "tidy" }, CHAIR, withAccess({ now: () => ticks.shift() ?? "2026-12-05T10:00:30.000Z" }))).status).toBe(201);
    expect(held).toBe("2026-12-05T10:01:30.000Z");
  });

  it("is refused (503) when the Access settings are not there", async () => {
    const res = await act({ action: "tidy" }, CHAIR, deps());
    expect([res.status, await json(res)]).toEqual([503, { error: "access-not-configured" }]);
  });

  it("is reported, not retried, when the policy cannot be read (502)", async () => {
    access.fail = "read";
    expect((await act({ action: "tidy" }, CHAIR)).status).toBe(502);
    expect(access.log).toEqual(["read"]);
  });

  it("refuses a member (403) and an invalid body (400)", async () => {
    expect((await act({ action: "tidy" }, PAT)).status).toBe(403);
    expect((await act({ action: "tidy", confirm: "yes" })).status).toBe(400);
  });
});

describe("unmatched: roster rows whose address is not on the sign-in list", () => {
  const QUINN = "quinn@example.org";
  const names = (r: unknown) => (r as { unmatched: Array<{ id: number; name: string }> }).unmatched;
  /** Pat (mini) and Quinn (other) are on the roster and off the policy; the two chairs and the admin are on it. */
  beforeEach(async () => {
    await addMember(t.db, { fingerprint: await fp(QUINN), name: "Quinn Other", roles: { other: "member" } });
    access.emails = [ROOT, CHAIR, OTHER_CHAIR];
  });
  const idOf = async (email: string) =>
    (await t.db
      .prepare("SELECT id FROM members WHERE fingerprint = ?")
      .bind(await fp(email))
      .first<{ id: number }>())!.id;

  it("lists a roster row whose address is not on the policy, by id and name only", async () => {
    const res = await act({ action: "unmatched" });
    expect(res.status).toBe(201);
    const text = await res.clone().text();
    expect(names(JSON.parse(text)).sort((a, b) => a.id - b.id)).toEqual([
      { id: await idOf(PAT), name: "Pat Member" },
      { id: await idOf(QUINN), name: "Quinn Other" },
    ]);
    expect(JSON.parse(text)).toMatchObject({ ok: true, dataVersion: null });
    for (const leak of [PAT, QUINN, ROOT, "example.org", await fp(PAT), await fp(QUINN)]) expect(text).not.toContain(leak);
  });

  it("a chair sees only rows that hold a role in their set", async () => {
    expect(names(await json(await act({ action: "unmatched", set: "mini" }, CHAIR)))).toEqual([
      { id: await idOf(PAT), name: "Pat Member" },
    ]);
  });

  it("refuses a chair for a set they do not chair, and a chair who names no set (403), before any read", async () => {
    expect((await act({ action: "unmatched", set: "other" }, CHAIR)).status).toBe(403);
    expect((await act({ action: "unmatched" }, CHAIR)).status).toBe(403);
    expect(access.log).toEqual([]);
  });

  it("an alternate or member is refused (403)", async () => {
    await addMember(t.db, { fingerprint: await fp("alt@example.org"), name: "Alex Alt", roles: { mini: "alternate" } });
    for (const as of [PAT, "alt@example.org"]) expect((await act({ action: "unmatched", set: "mini" }, as)).status).toBe(403);
    expect(access.log).toEqual([]);
  });

  it("is refused (503) when the Access settings are not there, and (409) on tables it cannot trust", async () => {
    expect([(await act({ action: "unmatched" }, ROOT, deps())).status]).toEqual([503]);
    await t.db.prepare("UPDATE members SET admin = 0").run();
    expect((await act({ action: "unmatched", set: "mini" }, CHAIR)).status).toBe(409);
    expect(access.log).toEqual([]);
  });

  it("refuses an admin demoted after the rows are read (403)", async () => {
    const demoted = withAccess({
      db: afterRead(
        (sql) => sql.includes("ORDER BY id"),
        async () => {
          await t.db
            .prepare("UPDATE members SET admin = 0 WHERE fingerprint = ?")
            .bind(await fp(ROOT))
            .run();
        },
      ),
    });
    expect((await act({ action: "unmatched" }, ROOT, demoted)).status).toBe(403);
    expect(access.log).toEqual(["read"]);
  });

  it("refuses a chair unseated after the rows are read (403)", async () => {
    const unseated = withAccess({
      db: afterRead(
        (sql) => sql.includes("JOIN member_roles"),
        async () => {
          await t.db
            .prepare("DELETE FROM member_roles WHERE fingerprint = ?")
            .bind(await fp(CHAIR))
            .run();
        },
      ),
    });
    expect((await act({ action: "unmatched", set: "mini" }, CHAIR, unseated)).status).toBe(403);
    expect(access.log).toEqual(["read"]);
  });

  it("is reported (502) when the policy cannot be read, and rejects a body with another key or no set string (400)", async () => {
    access.fail = "read";
    expect((await act({ action: "unmatched" })).status).toBe(502);
    expect((await act({ action: "unmatched", email: PAT })).status).toBe(400);
    expect((await act({ action: "unmatched", set: 3 })).status).toBe(400);
  });

  it("writes nothing: neither data_version, the tables nor the policy", async () => {
    const before = await dump();
    await act({ action: "unmatched" });
    expect(await dump()).toEqual(before);
    expect(access.atWrite).toEqual([]);
    expect(access.log).toEqual(["read"]);
  });
});

describe("the Cloudflare Access client", () => {
  const POLICY = {
    id: "p1",
    connection_rules: { ssh: { usernames: ["a"] } },
    name: "Committee",
    decision: "allow",
    include: [{ email: { email: "a@example.org" } }, { email_domain: { domain: "example.org" } }, { email: { email: "b@example.org" } }],
    exclude: [],
    require: [],
    session_duration: "24h",
    reusable: true,
    app_count: 1,
    created_at: "x",
    updated_at: "y",
  };
  const stub = (responses: Array<{ status?: number; body: unknown }>) => {
    const calls: Array<{ url: string; method: string; auth: string | null; body: unknown }> = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      calls.push({
        url,
        method: init.method ?? "GET",
        auth: new Headers(init.headers).get("authorization"),
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      });
      const r = responses.shift()!;
      return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    return { fetcher, calls };
  };
  const env = { token: "secret-token-value", account: "acct1", policy: "pol1" };

  it("reads the addresses of the policy's email rules, with the token in a header", async () => {
    const { fetcher, calls } = stub([{ body: { success: true, result: POLICY } }]);
    expect(await cloudflareAccess(env, fetcher).read()).toEqual(["a@example.org", "b@example.org"]);
    expect(calls).toEqual([
      {
        url: "https://api.cloudflare.com/client/v4/accounts/acct1/access/policies/pol1",
        method: "GET",
        auth: "Bearer secret-token-value",
        body: undefined,
      },
    ]);
  });

  it("writes the same policy back with only its email rules replaced: other rules and settings are kept", async () => {
    const { fetcher, calls } = stub([{ body: { success: true, result: POLICY } }, { body: { success: true, result: POLICY } }]);
    const client = cloudflareAccess(env, fetcher);
    await client.read();
    await client.write(["b@example.org", "c@example.org"]);
    expect(calls[1]).toMatchObject({ method: "PUT", url: calls[0]!.url });
    // Every setting goes back (including one this code has never heard of); only what Cloudflare owns does not.
    expect(calls[1]!.body).toEqual({
      connection_rules: { ssh: { usernames: ["a"] } },
      name: "Committee",
      decision: "allow",
      include: [{ email_domain: { domain: "example.org" } }, { email: { email: "b@example.org" } }, { email: { email: "c@example.org" } }],
      exclude: [],
      require: [],
      session_duration: "24h",
    });
  });

  it("refuses to write before it has read, and to write a policy with no include rule at all", async () => {
    const ok = { body: { success: true, result: { ...POLICY, include: [{ email: { email: "a@example.org" } }] } } };
    const { fetcher, calls } = stub([ok, ok, ok]);
    const client = cloudflareAccess(env, fetcher);
    await expect(client.write(["a@example.org"])).rejects.toBeInstanceOf(AccessError);
    expect(calls).toHaveLength(0);
    await client.read();
    await expect(client.write([])).rejects.toBeInstanceOf(AccessError);
    expect(calls.map((c) => c.method)).toEqual(["GET"]); // the PUT was never sent
  });

  it.each([
    ["an HTTP error", { status: 403, body: { success: true, result: POLICY, errors: [{ message: "secret-token-value is bad" }] } }],
    ["success false", { body: { success: false, result: POLICY, errors: [{ message: "nope" }] } }],
    ["a result that is not a policy", { body: { success: true, result: "x" } }],
  ])("fails with an error that carries nothing of the answer or the token on %s", async (_, response) => {
    const { fetcher } = stub([response]);
    const error = await cloudflareAccess(env, fetcher)
      .read()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AccessError);
    expect(String((error as Error).message)).not.toMatch(/secret|nope|bad/);
  });

  it("fails the same way when the network does", async () => {
    const failing = (async () => {
      throw new Error("connect ECONNREFUSED with secret-token-value");
    }) as unknown as typeof fetch;
    const error = await cloudflareAccess(env, failing)
      .read()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AccessError);
    expect(String((error as Error).message)).not.toContain("secret");
  });
});

describe("one change to the sign-in list at a time", () => {
  const NEW2 = "second.person@example.org";
  const holdLease = () =>
    t.db.prepare("UPDATE sign_in_state SET lease_holder = 'elsewhere', lease_until = '2999-01-01T00:00:00.000Z' WHERE id = 1").run();
  const within = <T>(p: Promise<T>, ms = 2000) => Promise.race([p, new Promise<"timed out">((r) => setTimeout(() => r("timed out"), ms))]);

  it("an add that overlaps another is refused before anything is written, and the first one lands", async () => {
    let open!: () => void;
    let reading!: () => void;
    const entered = new Promise<void>((resolve) => (reading = resolve));
    access.gate = new Promise((resolve) => (open = resolve));
    const read = access.read.bind(access);
    access.read = () => {
      reading();
      return read();
    };
    const first = act({ action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" }, CHAIR);
    try {
      expect(await within(entered)).not.toBe("timed out"); // Access read begins only after acquiring the lease.
      const second = await within(act({ action: "add", email: NEW2, name: "Sam Second", set: "mini", role: "member" }, CHAIR));
      expect(second).not.toBe("timed out");
      const res = second as Response;
      expect([res.status, await json(res)]).toEqual([409, { error: "sign-in-busy" }]);
      expect(await memberOf(NEW2)).toBeNull();
      expect(access.log).toEqual(["read"]); // only the first add's read
    } finally {
      open();
      await first;
    }
    expect((await first).status).toBe(201);
    expect(access.emails).toContain(NEW);
  });

  it("two adds one after the other both stay on the policy", async () => {
    expect((await act({ action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" }, CHAIR)).status).toBe(201);
    expect((await act({ action: "add", email: NEW2, name: "Sam Second", set: "mini", role: "member" }, CHAIR)).status).toBe(201);
    expect(access.emails).toEqual(expect.arrayContaining([NEW, NEW2]));
  });

  it("a remove that leaves the person on the list still rewrites the policy, so it waits its turn and writes nothing", async () => {
    await t.db
      .prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'other', 'member')")
      .bind(await fp(PAT))
      .run();
    await holdLease();
    const before = await dump();
    const res = await act({ action: "remove", email: PAT, set: "mini" }, CHAIR);
    expect([res.status, await json(res)]).toEqual([409, { error: "sign-in-busy" }]);
    expect(await dump()).toEqual(before);
    expect(access.log).toEqual([]);
  });

  it("a remove that takes someone off, refused as busy, leaves the tables unchanged", async () => {
    await holdLease();
    const before = await dump();
    const res = await act({ action: "remove", email: PAT, set: "mini" }, CHAIR);
    expect(res.status).toBe(409);
    expect(await dump()).toEqual(before);
  });

  it("a removal by id or from the whole instance, refused as busy, leaves the tables unchanged", async () => {
    await holdLease();
    const before = await dump();
    const id = (await t.db
      .prepare("SELECT id FROM members WHERE fingerprint = ?")
      .bind(await fp(PAT))
      .first<{ id: number }>())!.id;
    expect((await act({ action: "remove", id, set: "mini" }, CHAIR)).status).toBe(409);
    expect((await act({ action: "remove", email: PAT })).status).toBe(409);
    expect(await dump()).toEqual(before);
  });

  it("a lease left by a Worker that died is taken once its time is up, and let go after", async () => {
    await t.db.prepare("UPDATE sign_in_state SET lease_holder = 'dead', lease_until = '2000-01-01T00:00:00.000Z' WHERE id = 1").run();
    expect((await act({ action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" }, CHAIR)).status).toBe(201);
    expect(await t.db.prepare("SELECT lease_holder, lease_until FROM sign_in_state").first()).toEqual({
      lease_holder: null,
      lease_until: null,
    });
  });

  it("a lease that cannot be let go does not turn a saved change into a failure: its time runs out", async () => {
    const wrap = (st: ReturnType<typeof t.db.prepare>): ReturnType<typeof t.db.prepare> => ({
      bind: (...v) => wrap(st.bind(...v)),
      first: () => st.first(),
      all: () => st.all(),
      run: () => Promise.reject(new Error("d1 down")),
    });
    const db = {
      prepare: (sql: string) => (sql.includes("lease_holder = NULL") ? wrap(t.db.prepare(sql)) : t.db.prepare(sql)),
      batch: (st: Parameters<typeof t.db.batch>[0]) => t.db.batch(st),
    };
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await act({ action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" }, CHAIR, withAccess({ db }));
    expect(res.status).toBe(201);
    expect(await memberOf(NEW)).not.toBeNull();
    expect(errors.mock.calls).toEqual([["sign-in lease not released"]]);
    errors.mockRestore();
  });

  it("Check sign-in list waits its turn too", async () => {
    await holdLease();
    const res = await act({ action: "tidy" });
    expect([res.status, await json(res)]).toEqual([409, { error: "sign-in-busy" }]);
    expect(access.log).toEqual([]);
  });

  it("the lease is let go after a failed policy step", async () => {
    access.fail = "write";
    expect((await act({ action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" }, CHAIR)).status).toBe(502);
    access.fail = null;
    expect((await act({ action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" }, CHAIR)).status).toBe(201);
  });

  it("the lease is let go after an unexpected error", async () => {
    // The third batch is the add's commit (sign-in lookup, the handler's reads, then the commit): D1 fails inside the lease.
    let batches = 0;
    const failing = {
      prepare: (sql: string) => t.db.prepare(sql),
      batch: (st: Parameters<typeof t.db.batch>[0]) => (++batches === 3 ? Promise.reject(new Error("d1 down")) : t.db.batch(st)),
    };
    const res = await act(
      { action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" },
      CHAIR,
      withAccess({ db: failing }),
    ).catch(() => "threw");
    expect(res === "threw" || (res as Response).status >= 500).toBe(true);
    expect(await memberOf(NEW)).toBeNull();
    expect(access.log).toContain("read"); // the failure came inside the lease, after the policy was read
    expect(await readDrift(t.db)).toMatchObject({ step: "tidy" }); // the address it put on the policy is one too many until a tidy
    expect((await act({ action: "add", email: NEW2, name: "Sam Second", set: "mini", role: "member" }, CHAIR)).status).toBe(201);
  });

  it("a change that never touches the policy takes no lease", async () => {
    await holdLease();
    expect((await act({ action: "set-role", email: PAT, set: "mini", role: "alternate" }, CHAIR)).status).toBe(201);
    expect(
      (
        await act(
          {
            action: "rename",
            id: (await t.db
              .prepare("SELECT id FROM members WHERE fingerprint = ?")
              .bind(await fp(PAT))
              .first<{ id: number }>())!.id,
            name: "Pat Renamed",
          },
          CHAIR,
        )
      ).status,
    ).toBe(201);
    expect((await act({ action: "unmatched", set: "mini" }, CHAIR)).status).toBe(201);
  });

  it("with no Access settings, a remove that leaves the person on the list takes no lease", async () => {
    await t.db
      .prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'other', 'member')")
      .bind(await fp(PAT))
      .run();
    await holdLease();
    expect((await act({ action: "remove", email: PAT, set: "mini" }, CHAIR, deps())).status).toBe(201);
  });
});

describe("the sign-in list's out-of-step marker", () => {
  const marker = () => readDrift(t.db);
  const noAddressOrPrint = async () => {
    const row = JSON.stringify(await t.db.prepare("SELECT * FROM sign_in_state").first());
    expect(row).not.toContain("@");
    expect(row).not.toMatch(/[0-9a-f]{64}/);
  };

  it("is set when the tidy after an add fails", async () => {
    access.afterWrite = () => ((access.afterWrite = undefined), (access.emails = access.emails.filter((e) => e !== NEW))); // overwritten from elsewhere
    access.failOn = { op: "write", nth: 2 }; // and the tidy cannot put it back
    const res = await act({ action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" }, CHAIR);
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ signIn: { failed: "tidy" } });
    expect(await marker()).toMatchObject({ step: "tidy" });
    await noAddressOrPrint();
  });

  it("is set when the policy step of a remove fails", async () => {
    access.fail = "write";
    const res = await act({ action: "remove", email: PAT, set: "mini" }, CHAIR);
    expect(await json(res)).toMatchObject({ signIn: { failed: "remove" } });
    expect(await marker()).toMatchObject({ step: "remove" });
  });

  it("is cleared by a clean Check sign-in list, which reports nobody missing", async () => {
    await t.db.prepare("UPDATE sign_in_state SET drift_step = 'tidy', drift_since = '2026-11-01T00:00:00.000Z' WHERE id = 1").run();
    const res = await act({ action: "tidy" });
    expect(await json(res)).toMatchObject({ signIn: { missing: 0, tidied: 0, held: 0 } });
    expect(await marker()).toBeNull();
  });

  it("stays when the check finds someone on the list who cannot sign in, and keeps its first time", async () => {
    await t.db.prepare("UPDATE sign_in_state SET drift_step = 'tidy', drift_since = '2026-11-01T00:00:00.000Z' WHERE id = 1").run();
    access.emails = access.emails.filter((e) => e !== PAT);
    const res = await act({ action: "tidy" });
    expect(await json(res)).toMatchObject({ signIn: { missing: 1 } });
    expect(await marker()).toEqual({ since: "2026-11-01T00:00:00.000Z", step: "missing" });
    await noAddressOrPrint();
  });

  it("is set by a check that finds someone missing even when nothing failed", async () => {
    access.emails = access.emails.filter((e) => e !== PAT);
    expect(await json(await act({ action: "tidy" }))).toMatchObject({ signIn: { missing: 1 } });
    expect(await marker()).toMatchObject({ step: "missing" });
  });

  it("stays while a large tidy waits for an admin's confirmation", async () => {
    access.emails = [...access.emails, "a@x.org", "b@x.org", "c@x.org", "d@x.org", "e@x.org"];
    expect(await json(await act({ action: "tidy" }))).toMatchObject({ signIn: { held: 5 } });
    expect(await marker()).toMatchObject({ step: "held" });
    expect(await json(await act({ action: "tidy", confirm: true }))).toMatchObject({ signIn: { tidied: 5, held: 0, missing: 0 } });
    expect(await marker()).toBeNull();
  });

  it("is cleared by the clean tidy that follows an add, since it reads the whole policy", async () => {
    await t.db.prepare("UPDATE sign_in_state SET drift_step = 'remove', drift_since = '2026-11-01T00:00:00.000Z' WHERE id = 1").run();
    expect((await act({ action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" }, CHAIR)).status).toBe(201);
    expect(await marker()).toBeNull();
  });

  it("a marker that cannot be saved does not change the answer", async () => {
    const wrap = (st: ReturnType<typeof t.db.prepare>, sql: string): ReturnType<typeof t.db.prepare> => ({
      bind: (...v) => wrap(st.bind(...v), sql),
      first: () => st.first(),
      all: () => st.all(),
      run: () => (sql.includes("drift_") ? Promise.reject(new Error("d1 down")) : st.run()),
    });
    // Only the marker's statements are wrapped: a wrapped statement cannot go into batch().
    const db = {
      prepare: (sql: string) => (sql.includes("drift_") ? wrap(t.db.prepare(sql), sql) : t.db.prepare(sql)),
      batch: (st: Parameters<typeof t.db.batch>[0]) => t.db.batch(st),
    };
    access.emails = access.emails.filter((e) => e !== PAT);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const tidyRes = await act({ action: "tidy" }, ROOT, withAccess({ db }));
    expect(errors.mock.calls).toEqual([["members: sign-in marker not saved"]]);
    errors.mockRestore();
    expect([tidyRes.status, await json(tidyRes)]).toMatchObject([201, { signIn: { missing: 1 } }]);
    const addRes = await act({ action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" }, CHAIR, withAccess({ db }));
    expect(addRes.status).toBe(201);
    expect(await json(addRes)).not.toMatchObject({ signIn: { failed: expect.anything() } });
  });

  it("is set when Check sign-in list cannot write the policy it read", async () => {
    access.emails = [...access.emails, STALE];
    access.fail = "write";
    expect((await act({ action: "tidy" })).status).toBe(502);
    expect(await readDrift(t.db)).toMatchObject({ step: "tidy" });
  });

  it("is never written when the Access settings are not there", async () => {
    await t.db
      .prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'other', 'member')")
      .bind(await fp(PAT))
      .run();
    expect((await act({ action: "remove", email: PAT, set: "mini" }, CHAIR, deps())).status).toBe(201);
    expect(await marker()).toBeNull();
  });
});

describe("clear-set", () => {
  const clear = { action: "clear-set", set: "mini" };

  it("refuses a chair and member before touching D1 or Access", async () => {
    const before = await dump();
    for (const actor of [CHAIR, PAT]) expect((await act(clear, actor)).status).toBe(403);
    expect(await dump()).toEqual(before);
    expect(access.log).toEqual([]);
  });

  it("clears only the set's roles before editing Access, under its lease", async () => {
    await t.db
      .prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'mini', 'chair'), (?, 'mini', 'member')")
      .bind(await fp(ROOT), await fp(OTHER_CHAIR))
      .run();
    await t.db
      .prepare("UPDATE members SET admin = 1 WHERE fingerprint = ?")
      .bind(await fp(CHAIR))
      .run();
    const write = access.write.bind(access);
    access.write = async (emails) => {
      expect(await count("member_roles")).toBe(1);
      expect((await t.db.prepare("SELECT lease_holder FROM sign_in_state").first<{ lease_holder: string }>())?.lease_holder).toBeTruthy();
      await write(emails);
    };
    await addProposal(t.db, { set: "mini", id: "A", number: 1, changes: {} });
    await t.db.prepare("INSERT INTO meeting_now VALUES ('mini', 'A', 'now')").run();
    expect((await act(clear)).status).toBe(201);
    expect(await count("meeting_now")).toBe(0);
    expect(access.atWrite).toEqual([{ members: 3 }]);
    expect(access.emails).toEqual([ROOT, CHAIR, OTHER_CHAIR]);
    expect(await rolesOf(ROOT)).toEqual({});
    expect(await rolesOf(CHAIR)).toEqual({});
    expect(await rolesOf(OTHER_CHAIR)).toEqual({ other: "chair" });
    expect(await memberOf(PAT)).toBeNull();
  });

  it("refuses a reset if the archive revision changed after authorization", async () => {
    const before = await dump();
    const db = afterBatch(t.db, 1, () => t.db.prepare("UPDATE instance_settings SET data_version = data_version + 1").run());
    const response = await act({ ...clear, expectedDataVersion: before.version }, ROOT, withAccess({ db }));
    expect([response.status, await json(response)]).toEqual([409, { error: "archive-changed" }]);
    expect(await dump()).toEqual({ ...before, version: Number(before.version) + 1 });
    expect(access.log).toEqual([]);
  });

  it("retires a pending receipt by identity, including a standalone reset after a rename", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    await t.db
      .prepare("UPDATE sets SET new_term_json = ?, config_json = json_set(config_json, '$.cycle', 'Renamed') WHERE id = 'mini'")
      .bind(JSON.stringify({ id, cycle: "2027", cleared: false }))
      .run();
    expect((await act(clear)).status).toBe(201);
    expect(await t.db.prepare("SELECT json_extract(new_term_json, '$.cleared') AS cleared FROM sets WHERE id = 'mini'").first()).toEqual({
      cleared: 1,
    });
    await t.db.prepare("UPDATE sets SET config_json = json_set(config_json, '$.cycle', '2027') WHERE id = 'mini'").run();
    await t.db
      .prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'mini', 'chair')")
      .bind(await fp(OTHER_CHAIR))
      .run();
    const before = await dump();
    access.log.length = 0;
    const replay = await act({ ...clear, expectedDataVersion: before.version, transition: id });
    expect([replay.status, await json(replay)]).toEqual([409, { error: "term-advanced" }]);
    expect(await dump()).toEqual(before);
    expect(access.log).toEqual([]);
  });

  it("rechecks the caller's admin flag inside the reset transaction", async () => {
    const before = await dump();
    const root = await fp(ROOT);
    const db = afterBatch(t.db, 1, () => t.db.prepare("UPDATE members SET admin = 0 WHERE fingerprint = ?").bind(root).run());
    expect((await act(clear, ROOT, withAccess({ db }))).status).toBe(403);
    expect((await dump()).roles).toEqual(before.roles);
    expect(access.log).toEqual([]);
  });

  it("holds large policy removals until explicitly confirmed, with D1 already cleared", async () => {
    access.emails.push(STALE);
    expect(await json(await act(clear))).toMatchObject({ signIn: { held: 3, tidied: 0 } });
    expect(await count("member_roles")).toBe(1);
    expect(access.emails).toContain(PAT);
    expect(await json(await act({ action: "tidy", confirm: true }))).toMatchObject({ signIn: { held: 0, tidied: 3 } });
    expect(access.emails).toEqual([ROOT, OTHER_CHAIR]);
  });

  it("reports policy failure with roles already cleared and records drift", async () => {
    access.fail = "write";
    expect(await json(await act(clear))).toMatchObject({ signIn: { failed: "tidy" } });
    expect(await count("member_roles")).toBe(1);
    expect(await readDrift(t.db)).toMatchObject({ step: "tidy" });
  });

  it("answers with the record version that delete-set then accepts: the Delete a set screen sends one after the other", async () => {
    const asked = { set: "mini", expectedDataVersion: (await dump()).version };
    const cleared = await act(clear);
    expect(cleared.status).toBe(201);
    expect((await call("/api/admin/delete-set", asked, ROOT, withAccess())).status).toBe(409);
    const { dataVersion } = await json(cleared);
    const res = await call("/api/admin/delete-set", { set: "mini", expectedDataVersion: dataVersion }, ROOT, withAccess());
    expect([res.status, await t.db.prepare("SELECT 1 FROM sets WHERE id = 'mini'").first()]).toEqual([201, null]);
  });
});

describe("re-address and reveal: one person, a new address", () => {
  const NEWER = "pat.new@example.org";
  const SECOND = "second@example.org";
  const idOf = async (email: string) =>
    (await t.db
      .prepare("SELECT id FROM members WHERE fingerprint = ?")
      .bind(await fp(email))
      .first<{ id: number }>())!.id;
  const readd = async (who: string, to: string, as = ROOT, d = withAccess()) =>
    act({ action: "re-address", id: await idOf(who), email: to }, as, d);
  const reveal = async (who: string, as = ROOT, d = withAccess()) => act({ action: "reveal", id: await idOf(who) }, as, d);
  const KEYED_ONE = new Set(["rankings.fingerprint", "minority_signers.fingerprint", "review_usage.fingerprint"]);
  const counts = async (email: string) => ({ roles: await rolesOf(email), member: await memberOf(email) });

  describe("who may", () => {
    beforeEach(async () => {
      await addMember(t.db, { fingerprint: await fp("both@example.org"), name: "Bo Both", roles: { mini: "member", other: "member" } });
      await addMember(t.db, { fingerprint: await fp("grant@example.org"), name: "Gale Grant", founding: "", roles: { mini: "member" } });
      await addMember(t.db, { fingerprint: await fp("twin@example.org"), name: "Tess Twin", roles: { mini: "chair", other: "chair" } });
      access.emails = [...access.emails, "both@example.org", "grant@example.org", "twin@example.org"];
    });
    // Both actions use the rename rule: an admin on anyone; a chair only on a non-admin whose every role is a non-chair role in a set they chair.
    it.each([
      ["an admin, on a member", ROOT, PAT, 201],
      ["an admin, on a chair", ROOT, OTHER_CHAIR, 201],
      ["a chair, on a member of their set", CHAIR, PAT, 201],
      ["a chair, on a person who also sits in another set", CHAIR, "both@example.org", 403],
      ["a chair, on a chair", CHAIR, OTHER_CHAIR, 403],
      ["a chair, on an admin", CHAIR, ROOT, 403],
      ["a chair, on a person holding a founding grant", CHAIR, "grant@example.org", 403],
      ["an admin, on a person holding a founding grant", ROOT, "grant@example.org", 201],
      ["a chair of two sets, on a person who sits in both", "twin@example.org", "both@example.org", 201],
      ["a chair, on themselves", CHAIR, CHAIR, 403],
      ["a member, on anyone", PAT, "both@example.org", 403],
    ])("%s", async (_, as, who, status) => {
      expect((await reveal(who, as)).status).toBe(status);
      expect((await readd(who, `x-${who}`, as)).status).toBe(status);
    });

    it("answers 404 for an id that is on no one, to an admin and to a chair", async () => {
      for (const as of [ROOT, CHAIR])
        for (const action of ["re-address", "reveal"])
          expect((await act({ action, id: 9999, ...(action === "re-address" && { email: NEWER }) }, as)).status).toBe(404);
    });

    it("refuses an admin re-addressing themselves (409), who may still reveal their own", async () => {
      expect((await readd(ROOT, NEWER)).status).toBe(409);
      expect((await reveal(ROOT)).status).toBe(201);
    });

    it("checks before the policy: a refused caller touches nothing", async () => {
      const before = await dump();
      access.log = [];
      expect((await readd("both@example.org", NEWER, CHAIR)).status).toBe(403);
      expect(await dump()).toEqual(before);
      expect(access.log).toEqual([]);
    });
  });

  describe("bodies", () => {
    it("takes exactly an id and an address (re-address) or an id (reveal)", async () => {
      const id = await idOf(PAT);
      for (const body of [
        { action: "re-address", id },
        { action: "re-address", email: NEWER },
        { action: "re-address", id, email: NEWER, name: "x" },
        { action: "re-address", id, email: "not an address" },
        { action: "reveal" },
        { action: "reveal", id, email: NEWER },
        { action: "reveal", id: "1" },
      ])
        expect((await act(body)).status).toBe(400);
    });
  });

  describe("re-address", () => {
    it("puts the new address on the policy first, then moves the row, then takes the old address off", async () => {
      const id = await idOf(PAT);
      await t.db
        .prepare("INSERT INTO rankings VALUES ('mini',?,'[]','[]','now')")
        .bind(await fp(PAT))
        .run();
      const res = await readd(PAT, NEWER);
      expect(await t.db.prepare("SELECT fingerprint FROM rankings").first()).toEqual({ fingerprint: await fp(NEWER) });
      expect(res.status).toBe(201);
      expect(access.atWrite[0]).toEqual({ members: 4 }); // the first write (the new address) found the tables as they were
      expect(access.emails.sort()).toEqual([ROOT, CHAIR, OTHER_CHAIR, NEWER].sort());
      expect(await json(res)).toMatchObject({ ok: true, signIn: { added: true, removed: true } });
      expect(await idOf(NEWER)).toBe(id); // the same row, so open roster pages keep acting on it
      expect(await memberOf(PAT)).toBeNull();
      expect(await counts(NEWER)).toEqual({ roles: { mini: "member" }, member: { name: "Pat Member", admin: 0 } });
      expect(await rolesOf(PAT)).toEqual({});
    });

    it("keeps every role, the admin flag and a founding grant, and bumps data_version once", async () => {
      await addMember(t.db, {
        fingerprint: await fp(SECOND),
        name: "Sam Second",
        admin: true,
        founding: "",
        roles: { mini: "alternate", other: "member" },
      });
      const version = (await dump()).version as number;
      expect((await readd(SECOND, NEWER)).status).toBe(201);
      expect(
        await t.db
          .prepare("SELECT name, admin, founding FROM members WHERE fingerprint = ?")
          .bind(await fp(NEWER))
          .first(),
      ).toEqual({ name: "Sam Second", admin: 1, founding: "" });
      expect(await rolesOf(NEWER)).toEqual({ mini: "alternate", other: "member" });
      expect((await dump()).version).toBe(version + 1);
    });

    it("refuses an address that already belongs to someone (409), writing nothing", async () => {
      const before = await dump();
      access.log = [];
      expect((await readd(PAT, CHAIR)).status).toBe(409);
      expect(await json(await readd(PAT, CHAIR))).toMatchObject({ error: "address-in-use" });
      expect(await dump()).toEqual(before);
      expect(access.log).toEqual([]);
    });

    it("the same address is a repair: the policy is made right, the tables are not written", async () => {
      access.emails = [ROOT, CHAIR, OTHER_CHAIR];
      const before = await dump();
      const res = await readd(PAT, PAT);
      expect(res.status).toBe(201);
      expect(access.emails).toContain(PAT);
      expect(await dump()).toEqual(before);
    });

    it("moves the person's whole history with them, and merges it with a former member's under the new address", async () => {
      const old = await fp(PAT);
      const next = await fp(NEWER);
      await addProposal(t.db, { id: "p1", number: 1, set: "mini", changes: { bylaws: "# Bylaws\n\nUno.\n" } });
      await addProposal(t.db, {
        id: "m1",
        number: 2,
        set: "mini",
        changes: { bylaws: "# Bylaws\n\nUno.\n" },
        minorityReport: { for: "p1", declaredBy: "Pat Member", signers: [{ name: "Pat Member" }, { name: "Former Member", note: "kept" }] },
      });
      await addComment(t.db, { set: "mini", proposal: "p1", body: "Hello" });
      await addStatusEvent(t.db, { set: "mini", proposal: "p1", status: "proposed" });
      const event = (await t.db.prepare("SELECT id FROM status_events").first<{ id: number }>())!.id;
      await addRationale(t.db, {
        set: "mini",
        proposal: "p1",
        decision: event,
        heading: "Why",
        text: "Because",
        acceptedBy: "Chair Person",
      });
      // And one the chair declined, so the decliner's column is seeded as the acceptor's is.
      await addRationale(t.db, { set: "mini", proposal: "p1", decision: event, heading: "Why", text: "Not this" });
      await t.db.prepare("UPDATE report_rationales SET decliner_name = 'Chair Person', declined_at = 'now' WHERE text = 'Not this'").run();
      await t.db
        .prepare(
          "INSERT INTO passage_suggestions (suggestion_id, set_id, proposal_id, source_rev, doc_id, source_sha, start_line, end_line, excerpt, replacement, author_fingerprint, author_name, created_at) VALUES ('s1', 'mini', 'p1', 1, 'bylaws', 'x', 0, 1, 'a', 'b', ?, 'Pat Member', '2026-11-16')",
        )
        .bind(old)
        .run();
      await t.db.prepare("INSERT INTO rankings VALUES ('mini',?,'[]','[]','now'),('mini',?,'[]','[]','now')").bind(old, next).run();
      // Every column but the keyed ones is set to the old fingerprint; the keyed ones carry a former member's rows under the new one.
      // A fingerprint of who accepted or declined goes only beside the name.
      const named: Record<string, string> = {
        "report_rationales.acceptor_fingerprint": " WHERE acceptor_name IS NOT NULL",
        "report_rationales.decliner_fingerprint": " WHERE decliner_name IS NOT NULL",
      };
      for (const c of REWRITTEN) {
        const [table, column] = c.split(".") as [string, string];
        if (!KEYED_ONE.has(c))
          await t.db
            .prepare(`UPDATE ${table} SET ${column} = ?${named[c] ?? ""}`)
            .bind(old)
            .run();
      }
      await t.db.prepare("UPDATE minority_signers SET fingerprint = ? WHERE name = 'Pat Member'").bind(old).run();
      await t.db.prepare("UPDATE minority_signers SET fingerprint = ? WHERE name = 'Former Member'").bind(next).run();
      await t.db
        .prepare("INSERT INTO review_usage (fingerprint, window_start, count) VALUES (?, '2026-12-08T09', 2), (?, '2026-12-08T09', 3)")
        .bind(old, next)
        .run();
      const n = async (c: string, print: string) => {
        const [table, column] = c.split(".") as [string, string];
        return (await t.db.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${column} = ?`).bind(print).first<{ n: number }>())!.n;
      };
      const before = Object.fromEntries(await Promise.all(REWRITTEN.map(async (c) => [c, await n(c, old)])));
      expect((Object.values(before) as number[]).every((x) => x >= 1)).toBe(true); // every column was seeded: none is covered by luck
      expect((await readd(PAT, NEWER)).status).toBe(201);
      for (const c of REWRITTEN) {
        expect([c, await n(c, old)]).toEqual([c, 0]);
        // The keyed tables hold one row per person, so the new address's own row stands in for the old one's.
        expect([c, await n(c, next)]).toEqual([c, KEYED_ONE.has(c) ? 1 : before[c]]);
      }
      expect(
        (await t.db
          .prepare("SELECT count FROM review_usage WHERE fingerprint = ? AND window_start = '2026-12-08T09'")
          .bind(next)
          .first<{ count: number }>())!.count,
      ).toBe(5); // one person, one counter for the hour
      expect(
        (await t.db
          .prepare("SELECT note FROM minority_signers WHERE fingerprint = ? AND name = 'Former Member'")
          .bind(next)
          .first<{ note: string }>())!.note,
      ).toBe("kept");
    });

    it("rewrites every column that holds a fingerprint (a new one cannot be missed)", async () => {
      const found: string[] = [];
      for (const { name } of (
        await t.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all<{ name: string }>()
      ).results)
        for (const c of (
          await t.db
            .prepare(`SELECT name FROM pragma_table_info('${name}') WHERE name = 'fingerprint' OR name LIKE '%\\_fingerprint' ESCAPE '\\'`)
            .all<{ name: string }>()
        ).results)
          found.push(`${name}.${c.name}`);
      expect(found.filter((f) => !f.startsWith("members.") && !f.startsWith("member_roles.")).sort()).toEqual([...REWRITTEN].sort());
    });

    it("is refused (502) when the policy cannot be changed, and writes nothing to the tables", async () => {
      access.fail = "write";
      const before = await dump();
      expect((await readd(PAT, NEWER)).status).toBe(502);
      expect(await dump()).toEqual(before);
    });

    it("is refused (503) without Access settings", async () => {
      expect((await readd(PAT, NEWER, ROOT, deps())).status).toBe(503);
      expect(await memberOf(PAT)).not.toBeNull();
    });

    it("reports a policy step that fails after the tables moved as a failed tidy, not a failed request", async () => {
      access.failOn = { op: "read", nth: 2 };
      const res = await readd(PAT, NEWER);
      expect(res.status).toBe(201);
      expect(await json(res)).toMatchObject({ signIn: { added: true, failed: "tidy" } });
      expect((await readDrift(t.db))?.step).toBe("tidy");
      expect(await memberOf(NEWER)).not.toBeNull();
    });

    it("returns neither address nor fingerprint, and logs neither", async () => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      access.failOn = { op: "read", nth: 2 };
      const text = await (await readd(PAT, NEWER)).text();
      for (const leak of ["example.org", await fp(PAT), await fp(NEWER)]) {
        expect(text).not.toContain(leak);
        expect(JSON.stringify(spy.mock.calls)).not.toContain(leak);
      }
      spy.mockRestore();
    });

    it("the old address is refused at once, and the new address acts as the same person with the same rights", async () => {
      expect((await act({ action: "unmatched", set: "other" }, OTHER_CHAIR)).status).toBe(201);
      expect((await readd(OTHER_CHAIR, NEWER)).status).toBe(201);
      expect((await act({ action: "unmatched", set: "other" }, OTHER_CHAIR)).status).toBe(403);
      expect((await act({ action: "unmatched", set: "other" }, NEWER)).status).toBe(201);
    });

    describe("a change between the checks and the write", () => {
      it("the new address given to someone else after the read is refused (409 address-in-use): the row is as it was, the policy marker says tidy", async () => {
        const raced = withAccess({
          db: afterRead(
            (sql) => sql === "SELECT 1 FROM members WHERE fingerprint = ?",
            async () => {
              await addMember(t.db, { fingerprint: await fp(NEWER), name: "Newt", roles: { mini: "member" } });
            },
          ),
        });
        const res = await readd(PAT, NEWER, ROOT, raced);
        expect(res.status).toBe(409);
        expect(await json(res)).toMatchObject({ error: "address-in-use" });
        expect(await memberOf(PAT)).not.toBeNull();
        expect((await readDrift(t.db))?.step).toBe("tidy");
      });

      it("the row removed and added again after the read is a conflict (409): nothing moves", async () => {
        const raced = withAccess({
          db: afterRead(
            (sql) => sql === "SELECT 1 FROM members WHERE fingerprint = ?",
            async () => {
              await t.db
                .prepare("DELETE FROM members WHERE fingerprint = ?")
                .bind(await fp(PAT))
                .run();
              await addMember(t.db, { fingerprint: await fp(PAT), name: "Pat Again", roles: { mini: "member" } });
            },
          ),
        });
        expect((await readd(PAT, NEWER, ROOT, raced)).status).toBe(409);
        expect(await memberOf(NEWER)).toBeNull();
        expect((await memberOf(PAT))?.name).toBe("Pat Again");
      });

      it.each([
        ["a role added", "INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'other', 'member')"],
        ["a role changed", "UPDATE member_roles SET role = 'alternate' WHERE fingerprint = ?"],
        ["the admin flag set", "UPDATE members SET admin = 1 WHERE fingerprint = ?"],
        ["a founding grant made", "UPDATE members SET founding = '' WHERE fingerprint = ?"],
      ])("%s after the read is a conflict (409): nothing moves", async (_, sql) => {
        const raced = withAccess({
          db: afterRead(
            (sql) => sql === "SELECT 1 FROM members WHERE fingerprint = ?",
            async () => {
              await t.db
                .prepare(sql)
                .bind(await fp(PAT))
                .run();
            },
          ),
        });
        expect((await readd(PAT, NEWER, ROOT, raced)).status).toBe(409);
        expect(await memberOf(NEWER)).toBeNull();
      });

      it("a role removed after the read leaves the row nothing for a chair to act on (403): nothing moves", async () => {
        const raced = withAccess({
          db: afterRead(
            (sql) => sql === "SELECT 1 FROM members WHERE fingerprint = ?",
            async () => {
              await t.db
                .prepare("DELETE FROM member_roles WHERE fingerprint = ?")
                .bind(await fp(PAT))
                .run();
            },
          ),
        });
        expect((await readd(PAT, NEWER, CHAIR, raced)).status).toBe(403);
        expect(await memberOf(NEWER)).toBeNull();
      });

      it("a chair unseated after the read is refused (403): nothing moves, the policy marker says tidy", async () => {
        const raced = withAccess({
          db: afterRead(
            (sql) => sql === "SELECT 1 FROM members WHERE fingerprint = ?",
            async () => {
              await t.db
                .prepare("DELETE FROM member_roles WHERE fingerprint = ?")
                .bind(await fp(CHAIR))
                .run();
            },
          ),
        });
        expect((await readd(PAT, NEWER, CHAIR, raced)).status).toBe(403);
        expect(await memberOf(NEWER)).toBeNull();
        expect((await readDrift(t.db))?.step).toBe("tidy");
      });

      it("while another change to the sign-in list runs, is refused (409 sign-in-busy) and the policy is untouched", async () => {
        await t.db.prepare("UPDATE sign_in_state SET lease_holder = 'x', lease_until = '2999-01-01T00:00:00Z'").run();
        access.log = [];
        const res = await readd(PAT, NEWER);
        expect(res.status).toBe(409);
        expect(await json(res)).toMatchObject({ error: "sign-in-busy" });
        expect(access.log).toEqual([]);
      });
    });
  });

  describe("reveal", () => {
    it("returns the address on the policy that is this person's, and only that", async () => {
      const res = await reveal(PAT, CHAIR);
      expect(res.status).toBe(201);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(await json(res)).toEqual({ ok: true, address: PAT, dataVersion: null });
    });

    it("says none when this person's address is not on the policy, and never names another", async () => {
      access.emails = [ROOT, CHAIR, OTHER_CHAIR];
      const text = await (await reveal(PAT, CHAIR)).text();
      expect(JSON.parse(text)).toEqual({ ok: true, address: null, dataVersion: null });
      expect(text).not.toContain("example.org");
    });

    it("is refused (503) without Access settings and (502) when the policy cannot be read", async () => {
      expect((await reveal(PAT, ROOT, deps())).status).toBe(503);
      access.fail = "read";
      expect((await reveal(PAT)).status).toBe(502);
    });

    it("refuses a caller who loses the right after the policy was read (403), without the address", async () => {
      access.gate = (async () => {
        await t.db
          .prepare("DELETE FROM member_roles WHERE fingerprint = ?")
          .bind(await fp(CHAIR))
          .run();
      })(); // lands while the policy is being read
      const res = await reveal(PAT, CHAIR);
      expect(res.status).toBe(403);
      expect(await res.text()).not.toContain("example.org");
    });

    it("writes nothing", async () => {
      const before = await dump();
      await reveal(PAT);
      expect(await dump()).toEqual(before);
      expect(access.atWrite).toEqual([]);
    });
  });
});
