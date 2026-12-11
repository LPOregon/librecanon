// The roster by member id (SPEC §10, "Roster by member id"; §20): GET /api/members, and the id-addressed actions of POST /api/members
// (set-role, set-admin, remove, rename). Every authority rule of the email path applies unchanged to the id path.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fingerprint } from "../core/members";
import { AccessError, type AccessClient } from "./access";
import { handleRead } from "./read";
import { addMember, addProposal } from "./seedD1";
import { KEY, afterBatch, json, writeKit } from "./testkit";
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
const ALT = "alt@example.org";
const fp = (email: string) => fingerprint(email, KEY);
const { call, deps } = writeKit(() => t.db);

class FakeAccess implements AccessClient {
  log: string[] = [];
  constructor(public emails: string[]) {}
  async read() {
    this.log.push("read");
    return [...this.emails];
  }
  async write(emails: string[]) {
    this.log.push("write");
    if (emails.length === 0) throw new AccessError("none");
    this.emails = [...emails];
  }
}
let access: FakeAccess;
const withAccess = (over: Parameters<typeof deps>[0] = {}) => deps({ access: () => access, ...over });
const act = (body: Record<string, unknown>, as = ROOT, d = withAccess()) => call("/api/members", body, as, d);
const idOf = async (email: string) =>
  (
    await t.db
      .prepare("SELECT id FROM members WHERE fingerprint = ?")
      .bind(await fp(email))
      .first<{ id: number }>()
  )?.id ?? 0;
const nameOf = async (email: string) =>
  (
    await t.db
      .prepare("SELECT name FROM members WHERE fingerprint = ?")
      .bind(await fp(email))
      .first<{ name: string }>()
  )?.name ?? null;
const rolesOf = async (email: string) =>
  Object.fromEntries(
    (
      await t.db
        .prepare("SELECT set_id, role FROM member_roles WHERE fingerprint = ?")
        .bind(await fp(email))
        .all<{ set_id: string; role: string }>()
    ).results.map((r) => [r.set_id, r.role]),
  );
const dump = async () => ({
  members: (await t.db.prepare("SELECT * FROM members ORDER BY id").all()).results,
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
const beforeEachSetup = async () => {
  await t.reset();
  await addMember(t.db, { fingerprint: await fp(ROOT), name: "Ruth Root", admin: true });
  for (const id of ["mini", "other"])
    expect((await call("/api/admin/import-set", { config: config(id), files: { "bylaws.md": "# Bylaws\n\nOne.\n" } }, ROOT)).status).toBe(
      201,
    );
  await addMember(t.db, { fingerprint: await fp(CHAIR), name: "Chris Chair", roles: { mini: "chair" } });
  await addMember(t.db, { fingerprint: await fp(PAT), name: "Pat Member", roles: { mini: "member" } });
  await addMember(t.db, { fingerprint: await fp(ALT), name: "Alex Alternate", roles: { mini: "alternate" } });
  await addMember(t.db, { fingerprint: await fp(OTHER_CHAIR), name: "Olive Other", roles: { other: "chair" } });
  access = new FakeAccess([ROOT, CHAIR, PAT, ALT, OTHER_CHAIR]);
};
beforeEach(beforeEachSetup);

describe("GET /api/members", () => {
  const read = (path: string, as?: string, method = "GET") =>
    handleRead(new Request(`https://example.org${path}`, { method, headers: as ? { "x-email": as } : {} }), {
      ...deps(),
      verify: async (r) =>
        r.headers.get("x-email")
          ? { email: r.headers.get("x-email")! }
          : new Response(JSON.stringify({ error: "missing-token" }), { status: 401 }),
    }) as Promise<Response>;
  const people = async (path: string, as: string) => (await json(await read(path, as)))["people"] as Array<Record<string, unknown>>;

  it("carries the sign-in list's out-of-step marker, instance-wide, as a time and a step only", async () => {
    expect((await json(await read("/api/members?set=mini", CHAIR)))["drift"]).toBeNull();
    await t.db.prepare("UPDATE sign_in_state SET drift_step = 'missing', drift_since = '2026-11-01T00:00:00.000Z' WHERE id = 1").run();
    const res = await read("/api/members?set=mini", CHAIR);
    const body = await res.clone().text();
    expect((await json(res))["drift"]).toEqual({ since: "2026-11-01T00:00:00.000Z", step: "missing" });
    expect(body).not.toContain("@");
    expect(body).not.toMatch(/[0-9a-f]{64}/);
  });

  it("carries the updater's notice to a chair and an admin, as a notice, a version and a time and nothing else, and to no one else", async () => {
    for (const as of [CHAIR, ROOT]) expect((await json(await read("/api/members?set=mini", as)))["update"]).toBeNull();
    await t.db
      .prepare("INSERT INTO update_status (id, notice, version, at) VALUES (1, 'rolled back', 'v1.2.0', '2026-12-08T04:00:00.000Z')")
      .run();
    const seen = { notice: "rolled back", version: "v1.2.0", at: "2026-12-08T04:00:00.000Z" };
    for (const as of [CHAIR, ROOT]) expect((await json(await read("/api/members?set=mini", as)))["update"]).toEqual(seen);
    expect((await json(await read("/api/members", ROOT)))["update"]).toEqual(seen);
    // A row the updater cleared (no notice) is no notice.
    await t.db.prepare("UPDATE update_status SET notice = NULL WHERE id = 1").run();
    expect((await json(await read("/api/members", ROOT)))["update"]).toBeNull();
    // A cleared row the updater has not touched for two days says it has stopped (#142); NOW is 2026-11-17T09:00:00Z.
    await t.db.prepare("UPDATE update_status SET at = '2026-11-15T09:00:01.000Z' WHERE id = 1").run();
    expect((await json(await read("/api/members", ROOT)))["update"]).toBeNull();
    await t.db.prepare("UPDATE update_status SET at = '2026-11-15T08:59:59.000Z' WHERE id = 1").run();
    expect((await json(await read("/api/members?set=mini", CHAIR)))["update"]).toEqual({
      notice: "stopped",
      version: "v1.2.0",
      at: "2026-11-15T08:59:59.000Z",
    });
    await t.db.prepare("UPDATE update_status SET notice = 'failing' WHERE id = 1").run();
    // Not in a member's or an alternate's reduced roster, nor another set's chair's or a stranger's read, and never the public snapshot.
    for (const as of [PAT, ALT, OTHER_CHAIR, "stranger@example.org"]) {
      const res = await read("/api/members?set=mini", as);
      expect(res.status).toBe([PAT, ALT].includes(as) ? 200 : 403);
      expect(await res.text()).not.toContain("update");
    }
    const res = await read("/api/snapshot", ROOT);
    expect(res.status).toBe(200);
    const snapshot = await res.text();
    expect(snapshot).not.toContain("update_status");
    expect(snapshot).not.toContain("failing");
  });

  it("lists the set's people for its chair as id, name, admin and role, and nothing else", async () => {
    const res = await read("/api/members?set=mini", CHAIR);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const list = (await json(res))["people"] as Array<Record<string, unknown>>;
    expect(list.map((p) => [p["name"], p["role"], p["admin"]]).sort()).toEqual([
      ["Alex Alternate", "alternate", false],
      ["Chris Chair", "chair", false],
      ["Pat Member", "member", false],
    ]);
    for (const p of list) expect(Object.keys(p).sort()).toEqual(["admin", "id", "name", "role"]);
    expect(list.map((p) => p["id"])).toContain(await idOf(PAT));
  });

  it("never carries a fingerprint or an address", async () => {
    const text = await (await read("/api/members?set=mini", ROOT)).text();
    for (const email of [ROOT, CHAIR, PAT]) {
      expect(text).not.toContain(email);
      expect(text).not.toContain(await fp(email));
    }
  });

  it("lets an admin list any set, with the people who have no role in it marked null", async () => {
    const list = await people("/api/members?set=other", ROOT);
    expect(list.find((p) => p["name"] === "Olive Other")!["role"]).toBe("chair");
    expect(list.find((p) => p["name"] === "Pat Member")!["role"]).toBeNull();
    expect(list.length).toBe(5);
  });

  it("shows a chair only their own set", async () => {
    expect((await read("/api/members?set=other", CHAIR)).status).toBe(403);
    expect((await read("/api/members?set=mini", OTHER_CHAIR)).status).toBe(403);
  });

  it("gives a member, an alternate and a non-voting member of the set its names and roles only, whatever the visibility", async () => {
    await addMember(t.db, { fingerprint: await fp("nv@example.org"), name: "Nia Nonvoting", roles: { mini: "nonvoting" } });
    await t.db.prepare("UPDATE sign_in_state SET drift_step = 'missing', drift_since = '2026-11-01T00:00:00.000Z' WHERE id = 1").run();
    await t.db
      .prepare("INSERT INTO update_status (id, notice, version, at) VALUES (1, 'failing', 'v1.2.0', '2026-12-08T04:00:00.000Z')")
      .run();
    const expected = [
      { name: "Alex Alternate", role: "alternate" },
      { name: "Chris Chair", role: "chair" },
      { name: "Nia Nonvoting", role: "nonvoting" },
      { name: "Pat Member", role: "member" },
    ];
    for (const visibility of ["private", "redacted", "public"]) {
      await t.db.prepare("UPDATE instance_settings SET visibility = ?").bind(visibility).run();
      for (const as of [PAT, ALT, "nv@example.org"]) {
        const res = await read("/api/members?set=mini", as);
        expect(res.status).toBe(200);
        expect(res.headers.get("cache-control")).toBe("private, no-store");
        const text = await res.clone().text();
        // Exactly the people with a role in the set (not Ruth Root, who has none), as name and role: no id, admin flag, grant, drift or update.
        expect(JSON.parse(text)).toEqual({ people: expected });
        expect(text).not.toContain("@");
        expect(text).not.toMatch(/[0-9a-f]{64}/);
      }
    }
  });

  it("refuses the reduced roster to a person with no role in that set, to a stranger, without a set, and signed out", async () => {
    for (const visibility of ["private", "redacted", "public"]) {
      await t.db.prepare("UPDATE instance_settings SET visibility = ?").bind(visibility).run();
      expect((await read("/api/members?set=other", PAT)).status).toBe(403); // a role in another set only
      expect((await read("/api/members?set=mini", OTHER_CHAIR)).status).toBe(403);
      expect((await read("/api/members", PAT)).status).toBe(403); // no instance-wide list
      expect((await read("/api/members?set=constructor", PAT)).status).toBe(403); // not an inherited key
      expect((await read("/api/members?set=mini", "stranger@example.org")).status).toBe(403);
      expect((await read("/api/members?set=mini")).status).toBe(401);
    }
  });

  it("refuses an admin demoted after the check and before the read (403), and a chair whose role was removed too", async () => {
    const before = (db: typeof t.db, action: () => Promise<unknown>): typeof t.db => {
      let seen = 0;
      // The 1st batch is the caller's sign-in lookup; the 2nd is the roster's own read.
      return {
        prepare: (sql) => db.prepare(sql),
        batch: async (s) => {
          if (++seen === 2) await action();
          return db.batch(s);
        },
      };
    };
    const readWith = (path: string, as: string, db: typeof t.db) =>
      handleRead(new Request(`https://example.org${path}`, { headers: { "x-email": as } }), {
        ...deps({ db }),
        verify: async (r) => ({ email: r.headers.get("x-email")! }),
      }) as Promise<Response>;
    const demote = before(
      t.db,
      async () =>
        void (await t.db
          .prepare("UPDATE members SET admin = 0 WHERE fingerprint = ?")
          .bind(await fp(ROOT))
          .run()),
    );
    expect((await readWith("/api/members?set=mini", ROOT, demote)).status).toBe(403);
    const removed = before(
      t.db,
      async () =>
        void (await t.db
          .prepare("DELETE FROM member_roles WHERE fingerprint = ?")
          .bind(await fp(CHAIR))
          .run()),
    );
    expect((await readWith("/api/members?set=mini", CHAIR, removed)).status).toBe(403);
    // A member removed from the set between the check and the read gets nothing, not the reduced roster.
    const gone = before(
      t.db,
      async () =>
        void (await t.db
          .prepare("DELETE FROM member_roles WHERE fingerprint = ?")
          .bind(await fp(PAT))
          .run()),
    );
    expect((await readWith("/api/members?set=mini", PAT, gone)).status).toBe(403);
  });

  it("lists everyone to an admin who names no set, with no roles, on an empty instance too", async () => {
    const list = await people("/api/members", ROOT);
    expect(list.map((p) => [p["name"], p["role"]])).toEqual([
      ["Alex Alternate", null],
      ["Chris Chair", null],
      ["Olive Other", null],
      ["Pat Member", null],
      ["Ruth Root", null],
    ]);
    for (const p of list) expect(Object.keys(p).sort()).toEqual(["admin", "id", "name", "role"]);
    await t.reset();
    await addMember(t.db, { fingerprint: await fp(ROOT), name: "Ruth Root", admin: true });
    expect((await people("/api/members", ROOT)).map((p) => p["name"])).toEqual(["Ruth Root"]);
  });

  it("carries the sign-in marker on the list without a set, and no set's new-term receipt", async () => {
    await t.db.prepare("UPDATE sign_in_state SET drift_step = 'missing', drift_since = '2026-11-01T00:00:00.000Z' WHERE id = 1").run();
    const body = await json(await read("/api/members", ROOT));
    expect(body["drift"]).toEqual({ since: "2026-11-01T00:00:00.000Z", step: "missing" });
    expect(body).not.toHaveProperty("newTerm");
  });

  it("refuses the list without a set to everyone but an admin, whatever the visibility", async () => {
    for (const visibility of ["private", "redacted", "public"]) {
      await t.db.prepare("UPDATE instance_settings SET visibility = ?").bind(visibility).run();
      for (const who of [CHAIR, OTHER_CHAIR, PAT, ALT, "stranger@example.org"]) expect((await read("/api/members", who)).status).toBe(403);
      expect((await read("/api/members")).status).toBe(401);
    }
  });

  it("is a bad request with a malformed set, and not found for an admin naming a set that is not there", async () => {
    expect((await read("/api/members?set=", ROOT)).status).toBe(400);
    expect((await read("/api/members?set=Not%20A%20Set", ROOT)).status).toBe(400);
    expect((await read("/api/members?set=nowhere", ROOT)).status).toBe(404);
  });

  it("does not take the POST route's methods, and leaves POST to the write route", async () => {
    expect(await read("/api/members?set=mini", CHAIR, "POST")).toBeNull();
    expect((await read("/api/members?set=mini", CHAIR, "HEAD")).status).toBe(200);
  });

  it("is not part of the snapshot", async () => {
    const res = (await handleRead(new Request("https://example.org/api/snapshot", { headers: { "x-email": ROOT } }), {
      ...deps(),
      verify: async () => ({ email: ROOT }),
    })) as Response;
    const text = await res.text();
    expect(text).not.toContain("Chris Chair");
  });
});

describe("addressing a person by id", () => {
  it("changes a role by id under the chair's authority, with no email and no policy call", async () => {
    expect((await act({ action: "set-role", id: await idOf(PAT), set: "mini", role: "alternate" }, CHAIR)).status).toBe(201);
    expect(await rolesOf(PAT)).toEqual({ mini: "alternate" });
    expect(access.log).toEqual([]);
  });

  it("keeps every authority rule of the email path", async () => {
    const before = await dump();
    const pat = await idOf(PAT);
    const chair = await idOf(CHAIR);
    expect((await act({ action: "set-role", id: pat, set: "mini", role: "chair" }, CHAIR)).status).toBe(403); // naming a chair
    expect((await act({ action: "set-role", id: chair, set: "mini", role: "member" }, CHAIR)).status).toBe(403); // changing a chair
    expect((await act({ action: "set-role", id: pat, set: "mini", role: "member" }, OTHER_CHAIR)).status).toBe(403); // another set
    expect((await act({ action: "set-role", id: pat, set: "mini", role: "member" }, PAT)).status).toBe(403); // a member
    expect((await act({ action: "set-admin", id: pat, admin: true }, CHAIR)).status).toBe(403); // the admin flag
    expect((await act({ action: "remove", id: chair, set: "mini" }, CHAIR)).status).toBe(403); // removing a chair
    expect((await act({ action: "remove", id: pat }, CHAIR)).status).toBe(403); // wholly off the list
    expect(await dump()).toEqual(before);
  });

  it("makes and unmakes an admin by id, and never the caller's own", async () => {
    const pat = await idOf(PAT);
    expect((await act({ action: "set-admin", id: pat, admin: true })).status).toBe(201);
    expect((await act({ action: "set-admin", id: pat, admin: false })).status).toBe(201);
    const own = await act({ action: "set-admin", id: await idOf(ROOT), admin: false });
    expect([own.status, await json(own)]).toEqual([409, { error: "self" }]);
  });

  it("will not remove the caller by id", async () => {
    const before = await dump();
    for (const body of [{ id: await idOf(ROOT) }, { id: await idOf(ROOT), set: "mini" }]) {
      const res = await act({ action: "remove", ...body });
      expect([res.status, await json(res)]).toEqual([409, { error: "self" }]);
    }
    expect(await dump()).toEqual(before);
  });

  it("an id that is on no one is not found (404), including one that was removed", async () => {
    const pat = await idOf(PAT);
    expect((await act({ action: "remove", id: pat, set: "mini" }, CHAIR)).status).toBe(201);
    for (const body of [
      { action: "set-role", set: "mini", role: "member" },
      { action: "remove", set: "mini" },
      { action: "rename", name: "Pat Again" },
    ])
      expect((await act({ ...body, id: pat }, CHAIR)).status).toBe(404);
    expect((await act({ action: "remove", id: 99999, set: "mini" }, CHAIR)).status).toBe(404);
  });

  it("names a person by exactly one of email and id, and an id is a whole number", async () => {
    const pat = await idOf(PAT);
    const bad: Array<Record<string, unknown>> = [
      { action: "set-role", set: "mini", role: "member" }, // neither
      { action: "set-role", set: "mini", role: "member", id: pat, email: PAT }, // both
      { action: "set-role", set: "mini", role: "member", id: "1" },
      { action: "set-role", set: "mini", role: "member", id: 1.5 },
      { action: "set-role", set: "mini", role: "member", id: 0 },
      { action: "set-role", set: "mini", role: "member", id: -1 },
      { action: "set-role", set: "mini", role: "member", id: 2 ** 53 },
      { action: "add", id: pat, name: "Pat", set: "mini", role: "member" }, // an add needs the address
      { action: "rename", name: "Pat Again" },
      { action: "rename", id: pat, email: PAT, name: "Pat Again" },
    ];
    for (const body of bad) expect((await act(body, ROOT)).status).toBe(400);
  });

  it("removes a person from a set by id: the tables change first and the tidy then takes the address off the list", async () => {
    const res = await act({ action: "remove", id: await idOf(PAT), set: "mini" }, CHAIR);
    expect(res.status).toBe(201);
    expect(await nameOf(PAT)).toBeNull();
    expect(access.emails).not.toContain(PAT);
    expect(await json(res)).toMatchObject({ signIn: { removed: true, tidied: 0, held: 0 } });
  });

  it("removes only the role by id from a person who holds another, and leaves them on the list", async () => {
    await act({ action: "add", email: PAT, name: "Pat Member", set: "other", role: "member" }, OTHER_CHAIR);
    expect((await act({ action: "remove", id: await idOf(PAT), set: "mini" }, CHAIR)).status).toBe(201);
    expect(await rolesOf(PAT)).toEqual({ other: "member" });
    expect(access.emails).toContain(PAT);
  });

  it("lets an admin remove a person from the instance by id, and a chair not", async () => {
    expect((await act({ action: "remove", id: await idOf(OTHER_CHAIR) })).status).toBe(201);
    expect(await nameOf(OTHER_CHAIR)).toBeNull();
    expect(access.emails).not.toContain(OTHER_CHAIR);
  });

  it("is a plain 503 and writes nothing when the sign-in list cannot be changed, as for an email", async () => {
    const before = await dump();
    const res = await act({ action: "remove", id: await idOf(PAT), set: "mini" }, CHAIR, deps());
    expect([res.status, await json(res)]).toEqual([503, { error: "access-not-configured" }]);
    expect(await dump()).toEqual(before);
  });

  it("a stale page cannot act on a newly added person: an id is never reused", async () => {
    const pat = await idOf(PAT);
    expect((await act({ action: "remove", id: pat, set: "mini" }, CHAIR)).status).toBe(201);
    const newest = await idOf(OTHER_CHAIR);
    expect((await act({ action: "add", email: "new@example.org", name: "Nina New", set: "mini", role: "member" }, CHAIR)).status).toBe(201);
    const nina = await idOf("new@example.org");
    expect(nina).toBeGreaterThan(newest);
    expect(nina).not.toBe(pat);
    // The last person added was never the highest id once: remove them and add another, still a fresh id.
    expect((await act({ action: "remove", id: nina, set: "mini" }, CHAIR)).status).toBe(201);
    expect((await act({ action: "add", email: "newer@example.org", name: "Nora Newer", set: "mini", role: "member" }, CHAIR)).status).toBe(
      201,
    );
    expect(await idOf("newer@example.org")).toBeGreaterThan(nina);
    expect((await act({ action: "set-role", id: pat, set: "mini", role: "alternate" }, CHAIR)).status).toBe(404);
  });

  describe("the tidy hold after a removal by id", () => {
    const only = async (...keep: string[]) => {
      const keepFps = await Promise.all(keep.map(fp));
      await t.db.batch([
        t.db.prepare(`DELETE FROM member_roles WHERE fingerprint NOT IN (${keepFps.map(() => "?").join(",")})`).bind(...keepFps),
        t.db.prepare(`DELETE FROM members WHERE fingerprint NOT IN (${keepFps.map(() => "?").join(",")})`).bind(...keepFps),
      ]);
    };

    it("removes one of two, so a small committee is not held", async () => {
      await only(ROOT, PAT);
      access = new FakeAccess([ROOT, PAT]);
      const res = await act({ action: "remove", id: await idOf(PAT), set: "mini" }, ROOT);
      expect(res.status).toBe(201);
      expect(await json(res)).toMatchObject({ signIn: { removed: true, tidied: 0, held: 0 } });
      expect(access.emails).toEqual([ROOT]);
    });

    it("removes the last person other than the caller, who stays on the list", async () => {
      await only(ROOT, CHAIR);
      access = new FakeAccess([ROOT, CHAIR]);
      expect((await act({ action: "remove", id: await idOf(CHAIR) }, ROOT)).status).toBe(201);
      expect(access.emails).toEqual([ROOT]);
    });

    it("holds the other stale entries a removal would also take, for an admin to confirm, but always drops the removed person's own address", async () => {
      access = new FakeAccess([ROOT, CHAIR, PAT, ALT, OTHER_CHAIR, ...[1, 2, 3, 4, 5, 6].map((n) => `s${n}@example.org`)]);
      const res = await act({ action: "remove", id: await idOf(PAT), set: "mini" }, CHAIR);
      expect(res.status).toBe(201);
      expect(await nameOf(PAT)).toBeNull(); // the tables changed: writes by this person are already refused
      expect(await json(res)).toMatchObject({ signIn: { removed: true, tidied: 0, held: 6 } });
      expect(access.emails).not.toContain(PAT); // their own entry goes whatever happens to the hold
      expect(access.emails).toContain("s1@example.org");
      expect((await act({ action: "tidy", confirm: true }, CHAIR)).status).toBe(403); // a chair cannot confirm
      expect((await act({ action: "tidy", confirm: true }, ROOT)).status).toBe(201);
      expect(access.emails).toEqual([ROOT, CHAIR, ALT, OTHER_CHAIR]);
    });
  });

  it("is a conflict (409), not an act on someone new, when the address was removed and added back after the checks", async () => {
    const pat = await idOf(PAT);
    const readded = async () => {
      await t.db
        .prepare("DELETE FROM members WHERE fingerprint = ?")
        .bind(await fp(PAT))
        .run();
      await addMember(t.db, { fingerprint: await fp(PAT), name: "Pat Again", roles: { mini: "member" } });
    };
    for (const body of [
      { action: "remove", set: "mini" },
      { action: "set-role", set: "mini", role: "alternate" },
      { action: "rename", name: "Patricia" },
    ]) {
      await t.reset();
      await beforeEachSetup();
      const res = await act({ ...body, id: pat }, ROOT, withAccess({ db: afterBatch(t.db, 2, readded) }));
      expect(res.status, body.action).toBe(409);
      expect(await nameOf(PAT)).toBe("Pat Again");
      expect(await rolesOf(PAT)).toEqual({ mini: "member" });
    }
  });

  it("is a conflict (409), not a half-write, when the person's roles changed after the checks", async () => {
    const pat = await idOf(PAT);
    const gains = async () =>
      void (await t.db
        .prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'other', 'member')")
        .bind(await fp(PAT))
        .run());
    const res = await act({ action: "remove", id: pat, set: "mini" }, CHAIR, withAccess({ db: afterBatch(t.db, 2, gains) }));
    expect(res.status).toBe(409);
    expect(await rolesOf(PAT)).toEqual({ mini: "member", other: "member" });
  });
});

describe("rename", () => {
  it("renames by id for a chair, a person whose only role is in their set", async () => {
    const res = await act({ action: "rename", id: await idOf(PAT), name: "Patricia Member" }, CHAIR);
    expect(res.status).toBe(201);
    expect(await nameOf(PAT)).toBe("Patricia Member");
    expect(access.log).toEqual([]); // the policy holds addresses, not names
    expect(typeof (await json(res))["dataVersion"]).toBe("number");
  });

  it("lets an admin rename anyone, a chair, another admin and themself included", async () => {
    for (const [email, name] of [
      [CHAIR, "Chris C."],
      [OTHER_CHAIR, "Olive O."],
      [ROOT, "Ruth R."],
    ] as const) {
      expect((await act({ action: "rename", id: await idOf(email), name })).status).toBe(201);
      expect(await nameOf(email)).toBe(name);
    }
  });

  it("will not let a chair rename a chair, an admin, a person of another set, or someone who also sits in another set", async () => {
    await addMember(t.db, { fingerprint: await fp("both@example.org"), name: "Bo Both", roles: { mini: "member", other: "member" } });
    await addMember(t.db, { fingerprint: await fp("adm@example.org"), name: "Ada Admin", admin: true, roles: { mini: "member" } });
    const before = await dump();
    for (const email of [CHAIR, OTHER_CHAIR, "both@example.org", "adm@example.org", ROOT])
      expect((await act({ action: "rename", id: await idOf(email), name: "Someone Else" }, CHAIR)).status).toBe(403);
    expect(await dump()).toEqual(before);
  });

  it("refuses a chair's rename of someone out of their reach before it reaches the transaction", async () => {
    let batches = 0;
    const counting = {
      prepare: (sql: string) => t.db.prepare(sql),
      batch: (s: Parameters<typeof t.db.batch>[0]) => (batches++, t.db.batch(s)),
    };
    expect(
      (await act({ action: "rename", id: await idOf(OTHER_CHAIR), name: "Someone Else" }, CHAIR, withAccess({ db: counting }))).status,
    ).toBe(403);
    expect(batches).toBe(2); // the sign-in lookup and the handler's read: no write batch
  });

  it("will not let a member, an alternate or a chair of another set rename a member of this one", async () => {
    for (const as of [PAT, ALT, OTHER_CHAIR])
      expect((await act({ action: "rename", id: await idOf(PAT), name: "Someone Else" }, as)).status).toBe(403);
    expect(await nameOf(PAT)).toBe("Pat Member");
  });

  it("accepts only a name the roster accepts", async () => {
    const pat = await idOf(PAT);
    for (const name of ["<b>Pat</b>", " Pat", "Pat ", "", "Pat\nMember", "Pat Member", "x".repeat(101), 7, null])
      expect((await act({ action: "rename", id: pat, name }, CHAIR)).status).toBe(400);
    expect(await nameOf(PAT)).toBe("Pat Member");
  });

  it("writes nothing when the name is the one already held", async () => {
    const before = await dump();
    expect((await act({ action: "rename", id: await idOf(PAT), name: "Pat Member" }, CHAIR)).status).toBe(201);
    expect(await dump()).toEqual(before);
  });

  it("leaves earlier records under the name they were written with, and later ones carry the new name", async () => {
    await addProposal(t.db, { set: "mini", id: "A", number: 1, changes: { bylaws: "# Bylaws\n\nOne, changed.\n" } });
    expect((await call("/api/comment", { set: "mini", number: 1, body: "Before the rename." }, PAT)).status).toBe(201);
    expect((await act({ action: "rename", id: await idOf(PAT), name: "Patricia Member" }, CHAIR)).status).toBe(201);
    expect((await call("/api/comment", { set: "mini", number: 1, body: "After the rename." }, PAT)).status).toBe(201);
    const names = (await t.db.prepare("SELECT body, author_name FROM comments ORDER BY id").all<{ body: string; author_name: string }>())
      .results;
    expect(names).toEqual([
      { body: "Before the rename.", author_name: "Pat Member" },
      { body: "After the rename.", author_name: "Patricia Member" },
    ]);
  });

  it("is refused (403) when the chair's authority over that person is gone after the checks, and writes nothing", async () => {
    const gains = async () =>
      void (await t.db
        .prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'other', 'member')")
        .bind(await fp(PAT))
        .run());
    const res = await act(
      { action: "rename", id: await idOf(PAT), name: "Patricia Member" },
      CHAIR,
      withAccess({ db: afterBatch(t.db, 2, gains) }),
    );
    expect(res.status).toBe(403);
    expect(await nameOf(PAT)).toBe("Pat Member");
  });

  it("tells a chair 409, not 403, when the person was removed after the checks", async () => {
    const gone = async () =>
      void (await t.db
        .prepare("DELETE FROM members WHERE fingerprint = ?")
        .bind(await fp(PAT))
        .run());
    expect(
      (await act({ action: "rename", id: await idOf(PAT), name: "Patricia Member" }, CHAIR, withAccess({ db: afterBatch(t.db, 2, gone) })))
        .status,
    ).toBe(409);
  });

  it("is a conflict (409) when the person was removed after the checks", async () => {
    const gone = async () =>
      void (await t.db
        .prepare("DELETE FROM members WHERE fingerprint = ?")
        .bind(await fp(PAT))
        .run());
    const res = await act(
      { action: "rename", id: await idOf(PAT), name: "Patricia Member" },
      ROOT,
      withAccess({ db: afterBatch(t.db, 2, gone) }),
    );
    expect(res.status).toBe(409);
  });
});
