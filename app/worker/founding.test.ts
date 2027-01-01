// The founding chair (SPEC §10, Roles; §20): an admin invites someone who may import one new set, becomes its chair, and may replace that
// import or seed the set while it holds no filed proposal. Nothing else on the instance is open to them.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fingerprint } from "../core/members";
import type { AccessClient } from "./access";
import { handleRead } from "./read";
import { addMember } from "./seedD1";
import { KEY, afterBatch, json, writeKit } from "./testkit";
import { openTestDb, type TestDb } from "./testdb";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());

const ROOT = "root@example.org";
const NEW = "founder@example.org";
const PAT = "pat@example.org";
const fp = (email: string) => fingerprint(email, KEY);
const { call, deps, archive: exportArchive, restore } = writeKit(() => t.db);

let emails: string[];
const access: AccessClient = { read: async () => [...emails], write: async (next) => void (emails = [...next]) };
const withAccess = () => deps({ access: () => access });
const invite = (email = NEW, as = ROOT, extra: Record<string, unknown> = {}) =>
  call("/api/members", { action: "add", email, name: "Fran Founder", founding: true, ...extra }, as, withAccess());
const members = (body: Record<string, unknown>, as = ROOT) => call("/api/members", body, as, withAccess());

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
template:
  - { heading: Justification, role: rationale, required: true }
`;
const upload = (id: string, body = "One.") => ({ config: config(id), files: { "bylaws.md": `# Bylaws\n\n${body}\n` } });
const seedText = (id: string) => `set: ${id}
proposals:
  - id: "A"
    title: Change one
    justification: Because.
    edits:
      - { find: "One.", replace: "Uno." }
`;
const importSet = (id: string, as = NEW, d = deps(), body?: string) => call("/api/admin/import-set", upload(id, body), as, d);
const textOf = async (id: string) =>
  (await t.db.prepare("SELECT text FROM documents WHERE set_id = ?").bind(id).first<{ text: string }>())!.text;
const seed = (id: string, as = NEW, d = deps()) => call("/api/admin/seed", { seed: seedText(id) }, as, d);

const read = (path: string, as: string) =>
  handleRead(new Request(`https://example.org${path}`, { headers: { "x-email": as } }), {
    ...deps(),
    verify: async (r) => ({ email: r.headers.get("x-email")! }),
  }) as Promise<Response>;
const row = async (email: string) =>
  t.db
    .prepare("SELECT id, admin, founding FROM members WHERE fingerprint = ?")
    .bind(await fp(email))
    .first<{ id: number; admin: number; founding: string | null }>();
const rolesOf = async (email: string) =>
  Object.fromEntries(
    (
      await t.db
        .prepare("SELECT set_id, role FROM member_roles WHERE fingerprint = ?")
        .bind(await fp(email))
        .all<{ set_id: string; role: string }>()
    ).results.map((r) => [r.set_id, r.role]),
  );
const count = async (table: string) => (await t.db.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())!.n;

beforeEach(async () => {
  await t.reset();
  await addMember(t.db, { fingerprint: await fp(ROOT), name: "Ruth Root", admin: true });
  emails = [ROOT];
});

describe("inviting a founding chair", () => {
  it("puts them on the sign-in list with a pending grant and nothing else", async () => {
    expect((await invite()).status).toBe(201);
    expect(emails).toContain(NEW);
    expect(await row(NEW)).toMatchObject({ admin: 0, founding: "" });
    expect(await rolesOf(NEW)).toEqual({});
    expect(await json(await read("/api/session", NEW))).toMatchObject({ admin: false, roles: {}, founding: "" });
    expect((await json(await read("/api/session", ROOT)))["founding"]).toBeUndefined();
  });

  it("is the admin's alone, and never comes with a set, a role or the admin flag", async () => {
    await addMember(t.db, { fingerprint: await fp(PAT), roles: {} });
    expect((await invite(NEW, PAT)).status).toBe(403);
    for (const extra of [{ admin: true }, { set: "mini", role: "chair" }]) expect((await invite(NEW, ROOT, extra)).status).toBe(400);
    expect((await call("/api/members", { action: "add", email: NEW, name: "Fran", founding: false }, ROOT, withAccess())).status).toBe(400);
    expect(await row(NEW)).toBeNull();
  });

  it("gives the grant to someone already on the list", async () => {
    await addMember(t.db, { fingerprint: await fp(NEW), name: "Already Here" });
    emails.push(NEW);
    expect((await invite()).status).toBe(201);
    expect(await row(NEW)).toMatchObject({ founding: "" });
  });

  it("is refused for someone who is already an admin, even one made so during the request", async () => {
    const res = await invite(ROOT);
    expect(res.status).toBe(409);
    expect((await json(res))["error"]).toBe("already-admin");
    await addMember(t.db, { fingerprint: await fp(NEW), name: "Already Here", roles: {} });
    emails.push(NEW);
    const raced = await call(
      "/api/members",
      { action: "add", email: NEW, name: "Fran", founding: true },
      ROOT,
      deps({
        access: () => access,
        db: afterBatch(t.db, 2, async () =>
          t.db
            .prepare("UPDATE members SET admin = 1 WHERE fingerprint = ?")
            .bind(await fp(NEW))
            .run(),
        ),
      }),
    );
    expect(raced.status).toBe(409);
    expect(await row(NEW)).toMatchObject({ founding: null });
  });

  it("is not shown for someone made an admin since, nor ever to a chair", async () => {
    await invite();
    await importSet("mini", ROOT);
    await addMember(t.db, { fingerprint: await fp(PAT), name: "Pat Chair", roles: { mini: "chair" } });
    await t.db
      .prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'mini', 'member')")
      .bind(await fp(NEW))
      .run();
    const chairs = (await json(await read("/api/members?set=mini", PAT)))["people"] as Array<Record<string, unknown>>;
    expect(chairs.some((p) => "founding" in p)).toBe(false);
    await members({ action: "set-admin", id: (await row(NEW))!.id, admin: true });
    const all = (await json(await read("/api/members", ROOT)))["people"] as Array<Record<string, unknown>>;
    expect(all.some((p) => "founding" in p)).toBe(false);
  });

  it("starts a used grant over, ending the rights on the set it made", async () => {
    await invite();
    await importSet("mini");
    expect((await invite()).status).toBe(201);
    expect(await row(NEW)).toMatchObject({ founding: "" });
    expect((await seed("mini")).status).toBe(403);
    expect((await importSet("mini", NEW, deps(), "Again.")).status).toBe(409);
  });

  it("reports a pending founder who cannot sign in, to the whole-instance check", async () => {
    await invite();
    emails = [ROOT];
    const res = await json(await members({ action: "unmatched" }));
    expect((res["unmatched"] as Array<{ name: string }>).map((p) => p.name)).toEqual(["Fran Founder"]);
  });

  it("is marked on the roster for an admin", async () => {
    await invite();
    const people = (await json(await read("/api/members", ROOT)))["people"] as Array<Record<string, unknown>>;
    expect(people.find((p) => p["name"] === "Fran Founder")).toMatchObject({ founding: true, role: null, admin: false });
    expect(people.find((p) => p["name"] === "Ruth Root")).not.toHaveProperty("founding");
  });
});

describe("what the grant opens", () => {
  beforeEach(async () => void (await invite()));

  it("imports one new set and makes them its chair", async () => {
    expect((await importSet("mini")).status).toBe(201);
    expect(await rolesOf(NEW)).toEqual({ mini: "chair" });
    expect(await row(NEW)).toMatchObject({ admin: 0, founding: "mini" });
    expect((await importSet("second")).status).toBe(403);
    expect(await count("sets")).toBe(1);
  });

  it("lets them replace their own import while it has no filed proposal, and not after", async () => {
    await importSet("mini");
    expect((await importSet("mini", NEW, deps(), "Right.")).status).toBe(201);
    expect(await textOf("mini")).toContain("Right.");
    expect((await call("/api/admin/import-set", { config: config("mini"), files: {} }, NEW)).status).toBe(201);
    expect(await rolesOf(NEW)).toEqual({ mini: "chair" });
    expect(await row(NEW)).toMatchObject({ founding: "mini" });
    await importSet("mini", NEW, deps(), "One.");
    await seed("mini");
    const late = await importSet("mini", NEW, deps(), "Too late.");
    expect(late.status).toBe(409);
    expect((await json(late))["error"]).toBe("not-empty");
    expect(await textOf("mini")).toContain("One.");
  });

  it("replaces nothing for them once they no longer chair it, nor any other set", async () => {
    await importSet("mini");
    await importSet("other", ROOT);
    expect((await importSet("other", NEW, deps(), "Mine now.")).status).toBe(403);
    await t.db
      .prepare("DELETE FROM member_roles WHERE fingerprint = ?")
      .bind(await fp(NEW))
      .run();
    expect((await importSet("mini", NEW, deps(), "Mine still.")).status).toBe(403);
    expect(await textOf("mini")).toContain("One.");
    expect(await textOf("other")).toContain("One.");
  });

  it("never replaces a set that exists", async () => {
    expect((await importSet("mini", ROOT)).status).toBe(201);
    const res = await importSet("mini");
    expect(res.status).toBe(409);
    expect((await json(res))["error"]).toBe("set-exists");
    expect((await call("/api/admin/import-set", { config: config("mini"), files: {} }, NEW)).status).toBe(409);
    expect(await rolesOf(NEW)).toEqual({});
    expect(await row(NEW)).toMatchObject({ founding: "" });
  });

  it("with create, never replaces a set, their own included", async () => {
    await importSet("mini");
    const res = await call("/api/admin/import-set", { ...upload("mini", "Right."), create: true }, NEW);
    expect([res.status, await json(res)]).toEqual([409, { error: "set-exists" }]);
    expect(await textOf("mini")).toContain("One.");
  });

  it("seeds only the set they founded, and only while it has no proposal", async () => {
    await importSet("other", ROOT);
    expect((await seed("other")).status).toBe(403); // pending: nothing to seed yet
    await importSet("mini");
    expect((await seed("other")).status).toBe(403);
    expect((await seed("mini")).status).toBe(201);
    const again = await seed("mini");
    expect(again.status).toBe(409);
    expect((await json(again))["error"]).toBe("not-empty");
    expect(await count("proposals")).toBe(1);
  });

  it("stops seeding for them once they no longer chair it", async () => {
    await importSet("mini");
    await t.db
      .prepare("UPDATE member_roles SET role = 'member' WHERE fingerprint = ?")
      .bind(await fp(NEW))
      .run();
    expect((await seed("mini")).status).toBe(403);
    expect(await count("proposals")).toBe(0);
  });

  it("opens no other admin route", async () => {
    await importSet("mini");
    for (const path of [
      "settings",
      "export/start",
      "restore/start",
      "new-term",
      "import-document",
      "delete-set",
      "committee-settings",
      "review-settings",
      "review-test",
    ]) {
      expect([path, (await call(`/api/admin/${path}`, {}, NEW)).status]).toEqual([path, 403]);
    }
  });

  it("lets someone without a grant do neither", async () => {
    await addMember(t.db, { fingerprint: await fp(PAT) });
    expect((await importSet("mini", PAT)).status).toBe(403);
    await importSet("mini", ROOT);
    expect((await seed("mini", PAT)).status).toBe(403);
  });
});

describe("an admin's change to the founded set", () => {
  beforeEach(async () => {
    await invite();
    await importSet("mini");
  });
  const sha = async () => (await t.db.prepare("SELECT sha FROM documents WHERE set_id = 'mini'").first<{ sha: string }>())!.sha;
  const version = async () =>
    (await t.db.prepare("SELECT data_version AS v FROM instance_settings WHERE id = 1").first<{ v: number }>())!.v;

  it.each([
    ["an import", async () => importSet("mini", ROOT, deps(), "Fixed.")],
    [
      "committee settings",
      async () => call("/api/admin/committee-settings", { set: "mini", expected: { cycle: "2027" }, cycle: "2028" }, ROOT),
    ],
    [
      "an adopted text",
      async () =>
        call("/api/admin/import-document", { set: "mini", doc: "bylaws", expectedSha: await sha(), text: "# Bylaws\n\nFixed.\n" }, ROOT),
    ],
    [
      "a new term",
      async () =>
        call(
          "/api/admin/new-term",
          { set: "mini", expectedDataVersion: await version(), expected: { cycle: "2027" }, cycle: "2029", rows: [] },
          ROOT,
        ),
    ],
  ])("by %s ends the founder's right to replace or seed it, and leaves them its chair", async (_, change) => {
    expect((await change()).status).toBe(201);
    expect(await row(NEW)).toMatchObject({ founding: null });
    expect(await rolesOf(NEW)).toEqual({ mini: "chair" });
    expect((await importSet("mini", NEW, deps(), "Mine.")).status).toBe(403);
    expect((await seed("mini")).status).toBe(403);
  });

  it.each([
    ["changing their role", async (id: number) => members({ action: "set-role", id, set: "mini", role: "member" })],
    ["removing them from the set", async (id: number) => members({ action: "remove", id, set: "mini" })],
    ["clearing the set's roles", async () => members({ action: "clear-set", set: "mini" })],
  ])("by %s ends the right for good, even if they are made its chair again", async (_, change) => {
    await importSet("other", ROOT);
    await members({ action: "add", email: NEW, name: "Fran Founder", set: "other", role: "member" }); // keeps them on the list
    const id = (await row(NEW))!.id;
    expect((await change(id)).status).toBe(201);
    expect(await row(NEW)).toMatchObject({ founding: null });
    await members(
      (await rolesOf(NEW))["mini"]
        ? { action: "set-role", id, set: "mini", role: "chair" }
        : { action: "add", email: NEW, name: "Fran Founder", set: "mini", role: "chair" },
    );
    expect(await rolesOf(NEW)).toMatchObject({ mini: "chair" });
    expect((await seed("mini")).status).toBe(403);
  });

  it("elsewhere, or by seeding, ends nothing", async () => {
    await importSet("other", ROOT);
    await importSet("other", ROOT, deps(), "Changed.");
    expect(await row(NEW)).toMatchObject({ founding: "mini" });
  });

  it("made during the founder's replacement stands", async () => {
    const res = await importSet("mini", NEW, deps({ db: afterBatch(t.db, 2, () => importSet("mini", ROOT, deps(), "Fixed.")) }), "Mine.");
    expect(res.status).toBe(403);
    expect(await textOf("mini")).toContain("Fixed.");
  });
});

describe("a grant that changes during the request", () => {
  beforeEach(async () => void (await invite()));
  const during = (action: () => Promise<unknown>) => deps({ db: afterBatch(t.db, 2, action) });

  it("writes nothing when the grant is taken away before the import commits", async () => {
    const res = await importSet(
      "mini",
      NEW,
      during(async () =>
        t.db
          .prepare("UPDATE members SET founding = NULL WHERE fingerprint = ?")
          .bind(await fp(NEW))
          .run(),
      ),
    );
    expect(res.status).toBe(403);
    expect(await count("sets")).toBe(0);
  });

  it("writes nothing when someone else creates the set first", async () => {
    const res = await importSet(
      "mini",
      NEW,
      during(() => importSet("mini", ROOT)),
    );
    expect(res.status).toBe(409);
    expect((await json(res))["error"]).toBe("set-exists");
    expect(await rolesOf(NEW)).toEqual({});
  });

  it("answers their create as set-exists when the set was made meanwhile, and 403 when the grant went", async () => {
    const create = (id: string, d: ReturnType<typeof deps>) => call("/api/admin/import-set", { ...upload(id), create: true }, NEW, d);
    const raced = await create(
      "mini",
      during(() => importSet("mini", ROOT)),
    );
    expect([raced.status, await json(raced)]).toEqual([409, { error: "set-exists" }]);
    const barred = await create(
      "second",
      during(async () =>
        t.db
          .prepare("UPDATE members SET founding = NULL WHERE fingerprint = ?")
          .bind(await fp(NEW))
          .run(),
      ),
    );
    expect(barred.status).toBe(403);
    expect(await count("sets")).toBe(1);
  });

  it("replaces nothing when a proposal is filed, or the chair is taken away, before their correction commits", async () => {
    await importSet("mini");
    const raced = await importSet(
      "mini",
      NEW,
      during(() => seed("mini", ROOT)),
      "Raced.",
    );
    expect(raced.status).toBe(409);
    expect((await json(raced))["error"]).toBe("not-empty");
    expect(await textOf("mini")).toContain("One.");
    await importSet("bare", ROOT);
    await t.db
      .prepare("UPDATE members SET founding = 'bare' WHERE fingerprint = ?")
      .bind(await fp(NEW))
      .run();
    await t.db
      .prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'bare', 'chair')")
      .bind(await fp(NEW))
      .run();
    const res = await importSet(
      "bare",
      NEW,
      during(async () =>
        t.db
          .prepare("DELETE FROM member_roles WHERE fingerprint = ?")
          .bind(await fp(NEW))
          .run(),
      ),
      "Raced.",
    );
    expect(res.status).toBe(403);
    expect(await textOf("bare")).toContain("One.");
  });

  it("seeds nothing when another proposal arrives before the seed commits", async () => {
    await importSet("mini");
    const res = await seed(
      "mini",
      NEW,
      during(() => call("/api/admin/seed", { seed: seedText("mini").replace('id: "A"', 'id: "B"') }, ROOT)),
    );
    expect(res.status).toBe(409);
    expect((await json(res))["error"]).toBe("not-empty");
    expect(await count("proposals")).toBe(1);
  });

  it("seeds nothing when they stop being chair before the seed commits", async () => {
    await importSet("mini");
    const res = await seed(
      "mini",
      NEW,
      during(async () =>
        t.db
          .prepare("DELETE FROM member_roles WHERE fingerprint = ?")
          .bind(await fp(NEW))
          .run(),
      ),
    );
    expect(res.status).toBe(403);
    expect(await count("proposals")).toBe(0);
  });
});

describe("a pending grant keeps its holder on the list", () => {
  beforeEach(async () => {
    await invite();
    await importSet("mini", ROOT);
    await members({ action: "add", email: NEW, name: "Fran Founder", set: "mini", role: "member" });
  });

  it("through removal from a set", async () => {
    expect((await members({ action: "remove", id: (await row(NEW))!.id, set: "mini" })).status).toBe(201);
    expect(await row(NEW)).toMatchObject({ founding: "" });
    expect(emails).toContain(NEW);
  });

  it("through a term's clearing of roles", async () => {
    expect((await members({ action: "clear-set", set: "mini" })).status).toBe(201);
    expect(await row(NEW)).toMatchObject({ founding: "" });
    expect(emails).toContain(NEW);
  });

  it("through losing the admin flag with no role", async () => {
    await members({ action: "remove", id: (await row(NEW))!.id, set: "mini" });
    const id = (await row(NEW))!.id;
    await members({ action: "set-admin", id, admin: true });
    expect((await members({ action: "set-admin", id, admin: false })).status).toBe(201);
  });

  it("while a spent grant does not: such a person with nothing left goes", async () => {
    await t.db
      .prepare("UPDATE members SET founding = 'mini' WHERE fingerprint = ?")
      .bind(await fp(NEW))
      .run();
    const id = (await row(NEW))!.id;
    await members({ action: "set-admin", id, admin: true });
    await t.db
      .prepare("DELETE FROM member_roles WHERE fingerprint = ?")
      .bind(await fp(NEW))
      .run();
    const refused = await members({ action: "set-admin", id, admin: false });
    expect((await json(refused))["error"]).toBe("no-roles");
    await t.db
      .prepare("UPDATE members SET admin = 0 WHERE fingerprint = ?")
      .bind(await fp(NEW))
      .run();
    await t.db
      .prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'mini', 'member')")
      .bind(await fp(NEW))
      .run();
    expect((await members({ action: "clear-set", set: "mini" })).status).toBe(201);
    expect(await row(NEW)).toBeNull();
  });

  it("and a grant spent during a removal makes the removal a conflict", async () => {
    const id = (await row(NEW))!.id;
    const res = await call(
      "/api/members",
      { action: "remove", id, set: "mini" },
      ROOT,
      deps({
        access: () => access,
        db: afterBatch(t.db, 2, async () => t.db.prepare("UPDATE members SET founding = 'mini' WHERE id = ?").bind(id).run()),
      }),
    );
    expect(res.status).toBe(409);
    expect(await rolesOf(NEW)).toEqual({ mini: "member" });
  });

  it("but not through removal from the instance", async () => {
    expect((await members({ action: "remove", id: (await row(NEW))!.id })).status).toBe(201);
    expect(await row(NEW)).toBeNull();
    expect(emails).not.toContain(NEW);
  });
});

describe("the archive", () => {
  it("keeps the grant through export and restore, and refuses one that is not a grant", async () => {
    await invite();
    const archive = await exportArchive(ROOT);
    expect((archive["members"] as Array<Record<string, unknown>>).map((m) => m["founding"])).toEqual([null, ""]);
    await t.db.prepare("UPDATE members SET founding = NULL").run();
    expect((await restore(archive, ROOT)).status).toBe(201);
    expect(await row(NEW)).toMatchObject({ founding: "" });
    for (const bad of ["Not A Set", "-", "-x"]) {
      (archive["members"] as Array<Record<string, unknown>>)[1]!["founding"] = bad;
      const refused = await restore(archive, ROOT);
      expect([bad, refused.status]).toEqual([bad, 400]);
      expect(await refused.text()).toContain("founding");
      await expect(t.db.prepare("UPDATE members SET founding = ?").bind(bad).run()).rejects.toThrow();
    }
  });
});
