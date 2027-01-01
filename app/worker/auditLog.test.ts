// The admin log (SPEC §7, §10, §20): which requests write a row and what it says, who may read it, and what a restore does with it.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { restoreBackup } from "../core/backupTransfer";
import { fingerprint } from "../core/members";
import { AccessError, type AccessClient } from "./access";
import { pruneLog } from "./auditLog";
import { createWorker } from "./index";
import { handleRead } from "./read";
import { addMember } from "./seedD1";
import { KEY, NOW, ORIGIN, afterBatch, json, writeKit } from "./testkit";
import { openTestDb, type TestDb } from "./testdb";
import type { WriteDeps } from "./write";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());

const ROOT = "root@example.org";
const CHAIR = "chair@example.org";
const PAT = "pat@example.org";
const NEW = "new.person@example.org";
const NEWER = "newer.address@example.org";
const FOUNDER = "founder@example.org";
const fp = (email: string) => fingerprint(email, KEY);
const { deps, call, afterRead, archive, restore } = writeKit(() => t.db);

/** The Access policy as a test double: the addresses it holds, a read that can fail, and something that can land between a read and what follows. */
class Policy implements AccessClient {
  fail = false;
  onRead?: () => Promise<unknown>;
  constructor(public emails: string[]) {}
  async read() {
    if (this.fail) throw new AccessError("read");
    const emails = [...this.emails];
    await this.onRead?.();
    return emails;
  }
  async write(emails: string[]) {
    this.emails = [...emails];
  }
}
let policy: Policy;
const withPolicy = (over: Partial<WriteDeps> = {}) => deps({ access: () => policy, ...over });
const post = (path: string, body: Record<string, unknown>, as = ROOT, d = withPolicy()) => call(path, body, as, d);
const must = async (path: string, body: Record<string, unknown>, as = ROOT) => {
  const res = await post(path, body, as);
  expect(res.status, await res.clone().text()).toBe(201);
  return json(res);
};
const act = (body: Record<string, unknown>, as = ROOT) => must("/api/members", body, as);

type Line = [action: string, actor: string, target: string | null, set: string | null, detail: string | null];
const lines = async (): Promise<Line[]> =>
  (
    await t.db
      .prepare("SELECT action, actor_name, target_name, set_id, detail FROM audit_log ORDER BY rowid")
      .all<Record<string, string | null>>()
  ).results.map((r) => [r["action"]!, r["actor_name"]!, r["target_name"]!, r["set_id"]!, r["detail"]!]);
const version = async () => (await t.db.prepare("SELECT data_version AS v FROM instance_settings").first<{ v: number }>())!.v;
const idOf = async (email: string) =>
  (await t.db
    .prepare("SELECT id FROM members WHERE fingerprint = ?")
    .bind(await fp(email))
    .first<{ id: number }>())!.id;

const config = (id: string, extra = "") => `v: 2
id: ${id}
name: ${id} committee
short: ${id}
cycle: "2027"
${extra}documents:
  - { id: bylaws, file: bylaws.md, title: Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
template: []
`;
const TEXT = "# Bylaws\n\nOne.\n";
const importSet = (id: string, files: Record<string, string> = { "bylaws.md": TEXT }, as = ROOT) =>
  must("/api/admin/import-set", { config: config(id), files }, as);

beforeEach(async () => {
  await t.reset();
  await addMember(t.db, { fingerprint: await fp(ROOT), name: "Ruth Root", admin: true });
  policy = new Policy([ROOT, CHAIR, PAT, FOUNDER]);
  await importSet("mini");
  await addMember(t.db, { fingerprint: await fp(CHAIR), name: "Chris Chair", roles: { mini: "chair" } });
  await addMember(t.db, { fingerprint: await fp(PAT), name: "Pat Member", roles: { mini: "member" } });
  await t.db.prepare("DELETE FROM audit_log").run();
});

describe("a change to the roster", () => {
  it("is logged with who did it, to whom, in which set and what changed", async () => {
    await act({ action: "add", email: NEW, name: "Nina New", set: "mini", role: "member" }, CHAIR);
    await act({ action: "set-role", email: NEW, set: "mini", role: "alternate" }, CHAIR);
    await act({ action: "rename", id: await idOf(NEW), name: "Nina Newer" }, CHAIR);
    await act({ action: "set-admin", email: NEW, admin: true });
    await act({ action: "set-admin", email: NEW, admin: false });
    await act({ action: "remove", email: NEW, set: "mini" }, CHAIR);
    await act({ action: "add", email: NEW, name: "Nina New", admin: true });
    await importSet("other");
    await act({ action: "set-role", email: NEW, set: "other", role: "member" });
    await act({ action: "remove", email: NEW });
    await act({ action: "add", email: FOUNDER, name: "Fay Founder", founding: true });
    expect((await lines()).filter(([a]) => a !== "import-set")).toEqual([
      ["add", "Chris Chair", "Nina New", "mini", "role member"],
      ["set-role", "Chris Chair", "Nina New", "mini", "member to alternate"],
      ["rename", "Chris Chair", "Nina New", null, "to Nina Newer"],
      ["set-admin", "Ruth Root", "Nina Newer", null, "on"],
      ["set-admin", "Ruth Root", "Nina Newer", null, "off"],
      ["remove", "Chris Chair", "Nina Newer", "mini", "role alternate, whole instance"],
      ["add", "Ruth Root", "Nina New", null, "admin"],
      ["set-role", "Ruth Root", "Nina New", "other", "first role member"],
      ["remove", "Ruth Root", "Nina New", null, "whole instance"],
      ["add", "Ruth Root", "Fay Founder", null, "founding"],
    ]);
  });

  it("names every part of an add that changed something, and only those", async () => {
    await importSet("other");
    await act({ action: "add", email: PAT, name: "Pat Member", set: "other", role: "member", admin: true });
    expect((await lines()).at(-1)).toEqual(["add", "Ruth Root", "Pat Member", "other", "role member, admin"]);
  });

  it("logs a changed address and a looked-up one, and keeps neither address nor fingerprint", async () => {
    const id = await idOf(PAT);
    expect((await act({ action: "reveal", id }, CHAIR))["address"]).toBe(PAT);
    await act({ action: "re-address", id, email: NEWER }, CHAIR);
    await act({ action: "reveal", id });
    expect(await lines()).toEqual([
      ["reveal", "Chris Chair", "Pat Member", null, null],
      ["re-address", "Chris Chair", "Pat Member", null, null],
      ["reveal", "Ruth Root", "Pat Member", null, null],
    ]);
    const stored = JSON.stringify((await t.db.prepare("SELECT * FROM audit_log").all()).results);
    for (const secret of [PAT, NEWER, await fp(PAT), await fp(NEWER), await fp(CHAIR)]) expect(stored).not.toContain(secret);
    expect(stored).not.toMatch(/[0-9a-f]{64}/);
  });

  it("logs a look-up that found no address", async () => {
    policy.emails = [ROOT];
    expect((await act({ action: "reveal", id: await idOf(PAT) }))["address"]).toBeNull();
    expect((await lines()).map(([a]) => a)).toEqual(["reveal"]);
  });

  it("gives no address and writes no row to a chair demoted while the list was read", async () => {
    const id = await idOf(PAT);
    const chair = await fp(CHAIR);
    policy.onRead = () => t.db.prepare("UPDATE member_roles SET role = 'member' WHERE fingerprint = ?").bind(chair).run();
    const res = await post("/api/members", { action: "reveal", id }, CHAIR);
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain("@");
    expect(await lines()).toEqual([]);
  });

  it("writes no row for a look-up whose list could not be read", async () => {
    policy.fail = true;
    expect((await post("/api/members", { action: "reveal", id: await idOf(PAT) })).status).toBe(502);
    expect(await lines()).toEqual([]);
  });

  it("is not logged when nothing in the tables changes, or the request is refused", async () => {
    await act({ action: "rename", id: await idOf(PAT), name: "Pat Member" });
    await act({ action: "set-admin", email: PAT, admin: false });
    await act({ action: "set-role", email: PAT, set: "mini", role: "member" });
    await act({ action: "add", email: PAT, name: "Pat Member", set: "mini", role: "member" }); // repairs the policy only
    await act({ action: "re-address", id: await idOf(PAT), email: PAT }); // the same address: the policy only
    await act({ action: "tidy" });
    expect((await post("/api/members", { action: "remove", email: CHAIR, set: "mini" }, CHAIR)).status).toBe(403);
    expect((await post("/api/members", { action: "add", email: PAT, name: "Pat Member", set: "mini", role: "alternate" })).status).toBe(
      409,
    );
    expect((await post("/api/members", { action: "rename", id: await idOf(PAT), name: "Pat" }, PAT)).status).toBe(403);
    expect(await lines()).toEqual([]);
  });

  it("writes one row when two save the same name or flag at once", async () => {
    const id = await idOf(PAT);
    for (const body of [
      { action: "rename", id, name: "Pat Renamed" },
      { action: "set-admin", id, admin: true },
    ]) {
      // The second is taken between the first's reading of the person and its write.
      const res = await post("/api/members", body, ROOT, withPolicy({ db: afterBatch(t.db, 2, () => act(body)) }));
      expect(res.status, await res.clone().text()).toBe(201);
    }
    expect((await lines()).map(([a, , , , d]) => [a, d])).toEqual([
      ["rename", "to Pat Renamed"],
      ["set-admin", "on"],
    ]);
  });

  it.each([
    ["turned off", 1, 0],
    ["given", 0, 1],
  ])("refuses an add whose admin right was %s while the list was read, so the log says neither less nor more", async (_, was, now) => {
    await importSet("other");
    const pat = await fp(PAT);
    const flag = (admin: number) => t.db.prepare("UPDATE members SET admin = ? WHERE fingerprint = ?").bind(admin, pat).run();
    await flag(was);
    policy.onRead = () => flag(now);
    const res = await post("/api/members", { action: "add", email: PAT, name: "Pat Member", set: "other", role: "member", admin: true });
    expect(res.status).toBe(409);
    expect((await lines()).filter(([a]) => a === "add")).toEqual([]);
  });

  it("keeps the longest name there is whole, and the row still goes through a backup and a restore", async () => {
    const name = "\u{1F389}".repeat(100);
    await act({ action: "rename", id: await idOf(PAT), name });
    expect((await lines())[0]![4]).toBe(`to ${name}`);
    const res = await restore(await archive(ROOT, withPolicy()), ROOT, withPolicy());
    expect(res.status, await res.clone().text()).toBe(201);
  });

  it("gives no address when the look-up's row cannot be written", async () => {
    const id = await idOf(PAT);
    await t.db.prepare("CREATE TRIGGER no_log BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT, 'no room'); END").run();
    try {
      const res = await post("/api/members", { action: "reveal", id });
      expect(res.status).toBeGreaterThanOrEqual(500);
      expect(await res.text()).not.toContain("@");
    } finally {
      await t.db.prepare("DROP TRIGGER no_log").run();
    }
  });

  it("gives no address to a chair removed while the list was read", async () => {
    const id = await idOf(PAT);
    const chair = await fp(CHAIR);
    policy.onRead = () => t.db.prepare("DELETE FROM members WHERE fingerprint = ?").bind(chair).run();
    const res = await post("/api/members", { action: "reveal", id }, CHAIR);
    expect(res.status).toBe(403);
    expect(await lines()).toEqual([]);
  });

  it("logs the end of every committee role in a set", async () => {
    await act({ action: "clear-set", set: "mini", expectedDataVersion: await version() });
    await act({ action: "clear-set", set: "mini", expectedDataVersion: await version() }); // none left to end
    expect(await lines()).toEqual([["clear-set", "Ruth Root", null, "mini", "2 roles"]]);
  });
});

describe("a change to settings or sets", () => {
  it("logs the instance settings that change, visibility with what it was and became, and nothing for a save that changes none", async () => {
    await must("/api/admin/settings", { easterEggs: false, organization: {} });
    await must("/api/admin/settings", { visibility: "public", confirmOpen: true, easterEggs: true });
    await must("/api/admin/settings", { visibility: "public", easterEggs: true });
    expect(await lines()).toEqual([
      ["settings", "Ruth Root", null, null, "easterEggs"],
      ["settings", "Ruth Root", null, null, "visibility private to public, easterEggs"],
    ]);
  });

  it("logs committee settings, by an admin or the set's chair, and the report order", async () => {
    const convention = { name: "Convention", date: "2027-05-01" };
    await must("/api/admin/committee-settings", { set: "mini", expected: { cycle: "2027" }, convention });
    await must(
      "/api/admin/committee-settings",
      { set: "mini", expected: { cycle: "2027", convention }, convention: { ...convention, date: "2027-05-02" } },
      CHAIR,
    );
    await must("/api/report-order", { set: "mini", expected: null, order: ["A"] }, CHAIR);
    await must("/api/report-order", { set: "mini", expected: ["A"], order: ["A"] }, CHAIR); // the same order again
    await must("/api/meeting-order", { set: "mini", expected: null, order: ["A"] }, CHAIR);
    const held = { cycle: "2027", convention: { ...convention, date: "2027-05-02" } };
    await must("/api/admin/committee-settings", { set: "mini", expected: held, ...held }); // every field sent, none changed
    expect(await lines()).toEqual([
      ["committee-settings", "Ruth Root", null, "mini", "convention"],
      ["committee-settings", "Chris Chair", null, "mini", "convention"],
      ["report-order", "Chris Chair", null, "mini", null],
      ["meeting-order", "Chris Chair", null, "mini", null],
    ]);
  });

  it("logs the machine review settings that change, which way review was turned, and its end when the site goes private", async () => {
    await must("/api/admin/review-settings", { model: "m1", hourlyLimit: 10 });
    await must("/api/admin/review-settings", { model: "m1", hourlyLimit: 10 });
    await must("/api/admin/settings", { visibility: "public", confirmOpen: true });
    const reviewer = withPolicy({ review: { baseUrl: "https://llm.example.com/v1", key: "a-key" } });
    const consent = { confirmThirdParty: true, confirmHost: "llm.example.com", confirmVisibility: "public" };
    expect((await post("/api/admin/review-settings", { enabled: true, mode: "button", ...consent }, ROOT, reviewer)).status).toBe(201);
    expect((await post("/api/admin/review-settings", { enabled: false }, ROOT, reviewer)).status).toBe(201);
    expect((await post("/api/admin/review-settings", { enabled: true, ...consent }, ROOT, reviewer)).status).toBe(201); // the same host again
    await must("/api/admin/settings", { visibility: "private" });
    expect(await lines()).toEqual([
      ["review-settings", "Ruth Root", null, null, "model, hourlyLimit"],
      ["settings", "Ruth Root", null, null, "visibility private to public"],
      ["review-settings", "Ruth Root", null, null, "enabled on, third-party consent"],
      ["review-settings", "Ruth Root", null, null, "enabled off"],
      ["review-settings", "Ruth Root", null, null, "enabled on, third-party consent"],
      ["settings", "Ruth Root", null, null, "visibility public to private, machine review off"],
    ]);
  });

  it("logs an import of a set or of an adopted text, naming the documents whose text changed", async () => {
    await importSet("other");
    await must("/api/admin/import-set", { config: config("other"), files: {} });
    await importSet("other", { "bylaws.md": "# Bylaws\n\nTwo.\n" });
    const renamed = config("other").replace("name: other committee", "name: Renamed committee");
    await must("/api/admin/import-set", { config: renamed, files: { "bylaws.md": "# Bylaws\n\nTwo and a half.\n" } });
    const sha = (await t.db.prepare("SELECT sha FROM documents WHERE set_id = 'mini'").first<{ sha: string }>())!.sha;
    const body = { set: "mini", doc: "bylaws", expectedSha: sha, text: "# Bylaws\n\nThree.\n" };
    await must("/api/admin/import-document", body);
    expect((await post("/api/admin/import-document", body)).status).toBe(409);
    await addMember(t.db, { fingerprint: await fp(FOUNDER), name: "Fay Founder", founding: "" });
    await importSet("founded", undefined, FOUNDER);
    expect(await lines()).toEqual([
      ["import-set", "Ruth Root", null, "other", "bylaws"],
      ["import-set", "Ruth Root", null, "other", "no change"],
      ["import-set", "Ruth Root", null, "other", "bylaws"],
      ["import-set", "Ruth Root", null, "other", "bylaws, the configuration"],
      ["import-document", "Ruth Root", null, "mini", "bylaws"],
      ["import-set", "Fay Founder", null, "founded", "founding chair, bylaws"],
    ]);
  });

  it("refuses an import that would put back a text replaced while it was checked, which the log would not say", async () => {
    const sha = (await t.db.prepare("SELECT sha FROM documents WHERE set_id = 'mini'").first<{ sha: string }>())!.sha;
    const newer = { set: "mini", doc: "bylaws", expectedSha: sha, text: "# Bylaws\n\nNewer.\n" };
    const body = { config: config("mini").replace("name: mini committee", "name: Renamed"), files: { "bylaws.md": TEXT } };
    const res = await post(
      "/api/admin/import-set",
      body,
      ROOT,
      withPolicy({ db: afterBatch(t.db, 2, () => must("/api/admin/import-document", newer)) }),
    );
    expect(res.status).toBe(409);
    expect((await lines()).map(([a]) => a)).toEqual(["import-document"]);
  });

  it.each([
    [
      "a value it sends back unchanged",
      { easterEggs: true, organization: { name: "Org" } },
      "UPDATE instance_settings SET easter_eggs = 0",
    ],
    ["the visibility it sends back unchanged", { visibility: "private" }, "UPDATE instance_settings SET visibility = 'public'"],
  ])("refuses a save without `shown` that would undo %s, changed while it was read", async (_, body, other) => {
    const db = afterBatch(t.db, 2, () => t.db.prepare(other).run());
    expect((await post("/api/admin/settings", body, ROOT, withPolicy({ db }))).status).toBe(409);
    expect(await lines()).toEqual([]);
  });

  it("refuses to go private when machine review was turned on after it was read as off, which the log would not say", async () => {
    await must("/api/admin/settings", { visibility: "public", confirmOpen: true });
    const on = () => t.db.prepare("UPDATE review_settings SET enabled = 1, model = 'm1', confirmed_host = 'llm.example.com'").run();
    const res = await post(
      "/api/admin/settings",
      { visibility: "private" },
      ROOT,
      withPolicy({ db: afterRead((sql) => sql.startsWith("SELECT 1 FROM review_settings"), on) }),
    );
    expect(res.status).toBe(409);
    expect((await lines()).map(([, , , , d]) => d)).toEqual(["visibility private to public"]);
  });

  it("ends a founder's right on an admin's change to the set, not on a save that changes nothing", async () => {
    const chair = await fp(CHAIR);
    await t.db.prepare("UPDATE members SET founding = 'mini' WHERE fingerprint = ?").bind(chair).run();
    const founding = async () =>
      (await t.db.prepare("SELECT founding FROM members WHERE fingerprint = ?").bind(chair).first())!["founding"];
    await must("/api/admin/committee-settings", { set: "mini", expected: { cycle: "2027" }, cycle: "2027" });
    expect([await founding(), await lines()]).toEqual(["mini", []]);
    await must("/api/admin/committee-settings", { set: "mini", expected: { cycle: "2027" }, cycle: "2029" });
    expect(await founding()).toBeNull();
  });

  /** New term on an empty set: nothing is left open, so no event of it names anyone. */
  const newTerm = async (cycle: string) =>
    post("/api/admin/new-term", { set: "mini", expectedDataVersion: await version(), expected: { cycle: "2027" }, cycle, rows: [] });

  it("logs a new term, with who ran it even when nothing was left open, and nothing for one refused", async () => {
    const res = await newTerm("2029");
    expect(res.status, await res.clone().text()).toBe(201);
    expect((await newTerm("2031")).status).toBe(409); // drawn against the year already closed
    expect(await lines()).toEqual([["new-term", "Ruth Root", null, "mini", "2027 to 2029"]]);
  });

  it("names what else a new term changes, and the new year alone when both years do not fit", async () => {
    const close = async (expected: Record<string, unknown>, cycle: string, convention: unknown) => {
      const body = { set: "mini", expectedDataVersion: await version(), expected, cycle, convention, rows: [] };
      const res = await post("/api/admin/new-term", body);
      expect(res.status, await res.clone().text()).toBe(201);
      await act({ action: "clear-set", set: "mini", expectedDataVersion: await version() }); // a new term waits for this
    };
    const convention = { name: "Convention", date: "2029-05-01" };
    const [long, longer] = ["y".repeat(200), "z".repeat(200)];
    await close({ cycle: "2027" }, "2029", convention);
    await close({ cycle: "2029", convention }, long, convention);
    await close({ cycle: long, convention }, longer, null); // both years are too long, and what else changed does not fit beside one
    expect((await lines()).filter(([a]) => a === "new-term").map(([, , , , d]) => d)).toEqual([
      "2027 to 2029, convention",
      `2029 to ${long}`,
      `to ${longer}`,
    ]);
  });

  it("keeps a new term's row to one line, so it still goes through a backup and a restore", async () => {
    expect((await newTerm("2029\u2028to come")).status).toBe(201);
    expect((await lines())[0]![4]).toBe("2027 to 2029 to come");
    const res = await restore(await archive(ROOT, withPolicy()), ROOT, withPolicy());
    expect(res.status, await res.clone().text()).toBe(201);
  });

  it("logs a deleted set, and the log of it stays", async () => {
    await act({ action: "clear-set", set: "mini", expectedDataVersion: await version() });
    await must("/api/admin/delete-set", { set: "mini", expectedDataVersion: await version() });
    expect(await lines()).toEqual([
      ["clear-set", "Ruth Root", null, "mini", "2 roles"],
      ["delete-set", "Ruth Root", null, "mini", null],
    ]);
  });
});

const read = (query = "", as = ROOT, over: Partial<WriteDeps> = {}, method = "GET") =>
  handleRead(new Request(`${ORIGIN}/api/admin/log${query}`, { method, headers: { "x-email": as } }), deps(over)) as Promise<Response>;
type Page = { rows: Array<Record<string, string>>; more: boolean };
const page = async (query = "") => (await (await read(query)).json()) as Page;
/** Rows as a restore would bring them: straight into the table, `n` of them at one moment, numbered in the order written. */
const many = (n: number) =>
  t.db.batch(
    Array.from({ length: n }, (_, i) =>
      t.db
        .prepare("INSERT INTO audit_log (uid, at, actor_id, actor_name, action, detail) VALUES (?, ?, 1, 'Ruth Root', 'reveal', ?)")
        .bind(crypto.randomUUID(), NOW, String(i)),
    ),
  );

describe("GET /api/admin/log", () => {
  it("gives an admin the rows newest first, names only, uncached", async () => {
    await act({ action: "set-role", email: PAT, set: "mini", role: "alternate" }, CHAIR);
    await act({ action: "rename", id: await idOf(PAT), name: "Pat Renamed" });
    const res = await read();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const body = (await res.json()) as Page;
    expect(body.more).toBe(false);
    expect(body.rows).toEqual([
      { uid: expect.any(String), at: NOW, actor: "Ruth Root", action: "rename", target: "Pat Member", detail: "to Pat Renamed" },
      {
        uid: expect.any(String),
        at: NOW,
        actor: "Chris Chair",
        action: "set-role",
        target: "Pat Member",
        set: "mini",
        detail: "member to alternate",
      },
    ]);
  });

  it("gives 100 rows at a time, and the next ones before a row it names", async () => {
    await many(150);
    const first = await page();
    expect([first.rows.length, first.more, first.rows[0]!["detail"], first.rows.at(-1)!["detail"]]).toEqual([100, true, "149", "50"]);
    const rest = await page(`?before=${first.rows.at(-1)!["uid"]}`);
    expect([rest.rows.length, rest.more, rest.rows[0]!["detail"], rest.rows.at(-1)!["detail"]]).toEqual([50, false, "49", "0"]);
  });

  it("is refused to a chair, a member, a stranger and a caller signed out", async () => {
    for (const as of [CHAIR, PAT, NEW]) expect((await read("", as)).status).toBe(403);
    expect((await read("", ROOT, { verify: async () => new Response(null, { status: 401 }) })).status).toBe(401);
  });

  it("gives no rows to an admin demoted between the two checks", async () => {
    await many(1);
    const root = await fp(ROOT);
    const demote = () => t.db.prepare("UPDATE members SET admin = 0 WHERE fingerprint = ?").bind(root).run();
    expect((await read("", ROOT, { db: afterBatch(t.db, 1, demote) })).status).toBe(403);
  });

  it("refuses a `before` that is not a row's id, and any method but GET and HEAD", async () => {
    for (const before of ["", "nope", crypto.randomUUID()]) expect((await read(`?before=${before}`)).status).toBe(400);
    expect((await read("", ROOT, {}, "POST")).status).toBe(405);
  });
});

/** A row `days` old (less `ms`), written straight to the table. */
const aged = (detail: string, days: number, now: number, ms = 0) =>
  t.db
    .prepare("INSERT INTO audit_log (uid, at, actor_id, actor_name, action, detail) VALUES (?, ?, 1, 'Ruth Root', 'settings', ?)")
    .bind(crypto.randomUUID(), new Date(now - days * 86_400_000 + ms).toISOString(), detail)
    .run();
const kept = async () => (await lines()).map((l) => l[4]);
/** A restore upload left unfinished. */
const upload = async () => {
  const taken = await archive(ROOT, withPolicy());
  await restoreBackup(
    new File([JSON.stringify(taken)], "backup.json"),
    false,
    new AbortController().signal,
    async (input, init) =>
      String(input).endsWith("/finish")
        ? Response.json({ error: "stopped" }, { status: 409 })
        : call(String(input), JSON.parse(String(init?.body)), ROOT, withPolicy()),
    null,
    async () => true,
  );
};
const daily = (env: Record<string, unknown>) => {
  const worker = createWorker();
  return worker.scheduled({}, env as Parameters<typeof worker.scheduled>[1]);
};

describe("the daily sweep of the log", () => {
  const at = Date.parse(NOW);

  it("drops what is older than the period and keeps a row just on it", async () => {
    await aged("past", 180, at, -1);
    await aged("on", 180, at);
    await aged("new", 1, at);
    const before = await version();
    await pruneLog(t.db, at, 180);
    expect(await kept()).toEqual(["on", "new"]);
    expect(await version()).toBe(before); // the log is in no snapshot
  });

  it("keeps 180 days, or what the site's variable says", async () => {
    await aged("200", 200, Date.now());
    await aged("100", 100, Date.now());
    await aged("10", 10, Date.now());
    await daily({ DB: t.db });
    expect(await kept()).toEqual(["100", "10"]);
    await daily({ DB: t.db, AUDIT_LOG_DAYS: "30" });
    expect(await kept()).toEqual(["10"]);
  });

  it("runs though the sweep of restore uploads fails, and still reports the failure", async () => {
    await aged("200", 200, Date.now());
    await aged("10", 10, Date.now());
    const db = { prepare: (sql: string) => t.db.prepare(sql), batch: () => Promise.reject(new Error("uploads down")) };
    await expect(daily({ DB: db })).rejects.toThrow("uploads down");
    expect(await kept()).toEqual(["10"]);
  });

  it("says a value it cannot use, without the value, and says nothing of one it can", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    await daily({ DB: t.db });
    await daily({ DB: t.db, AUDIT_LOG_DAYS: 90 });
    expect(said).not.toHaveBeenCalled();
    await daily({ DB: t.db, AUDIT_LOG_DAYS: "10 years" });
    expect(said.mock.calls).toEqual([[expect.stringContaining("AUDIT_LOG_DAYS")]]);
    expect(String(said.mock.calls[0])).not.toContain("10 years");
    said.mockRestore();
  });

  it("drops restore uploads though the log's sweep fails", async () => {
    await upload();
    await t.db.prepare("UPDATE backup_restore_stage SET expires = 0").run();
    const db = {
      prepare: (sql: string) => {
        if (sql.startsWith("DELETE FROM audit_log")) throw new Error("log down");
        return t.db.prepare(sql);
      },
      batch: t.db.batch.bind(t.db),
    };
    await expect(daily({ DB: db })).rejects.toThrow("log down");
    expect(await t.db.prepare("SELECT count(*) AS n FROM backup_restore_stage").first()).toEqual({ n: 0 });
  });

  it("drops an old row a restore brought back", async () => {
    await aged("old", 400, at);
    await aged("new", 1, at);
    const taken = await archive(ROOT, withPolicy());
    await pruneLog(t.db, at, 180);
    expect((await restore(taken, ROOT, withPolicy())).status).toBe(201);
    expect(await kept()).toContain("old");
    await pruneLog(t.db, at, 180);
    expect((await lines()).map(([a]) => a)).toEqual(["settings", "restore"]);
    expect(await kept()).not.toContain("old");
  });
});

describe("a restore", () => {
  it("shows an admin an add, a change of role, a removal and the restore itself", async () => {
    await act({ action: "add", email: NEW, name: "Synthetic Person", set: "mini", role: "member" });
    await act({ action: "set-role", email: NEW, set: "mini", role: "alternate" });
    await act({ action: "remove", email: NEW, set: "mini" });
    const taken = await archive(ROOT, withPolicy());
    const res = await restore(taken, ROOT, withPolicy());
    expect(res.status, await res.clone().text()).toBe(201);
    const { rows } = await page();
    expect(rows.map((r) => [r["action"], r["actor"], r["target"], r["detail"]])).toEqual([
      ["restore", "Ruth Root", undefined, taken["exportedAt"]],
      ["remove", "Ruth Root", "Synthetic Person", "role alternate, whole instance"],
      ["set-role", "Ruth Root", "Synthetic Person", "member to alternate"],
      ["add", "Ruth Root", "Synthetic Person", "role member"],
    ]);
  });

  it("removes no row: an old backup does not erase what happened since, and adds back what is missing", async () => {
    await must("/api/admin/settings", { easterEggs: false });
    const old = await archive(ROOT, withPolicy());
    await must("/api/admin/settings", { easterEggs: true });
    expect((await restore(old, ROOT, withPolicy())).status).toBe(201);
    expect((await lines()).map(([a, , , , d]) => [a, d])).toEqual([
      ["settings", "easterEggs"],
      ["settings", "easterEggs"],
      ["restore", old["exportedAt"]],
    ]);
    await t.db.prepare("DELETE FROM audit_log").run(); // an instance that never held them
    expect((await restore(old, ROOT, withPolicy())).status).toBe(201);
    expect((await lines()).map(([a]) => a)).toEqual(["settings", "restore"]);
  });

  it("writes one restore row for a finish sent again after a lost answer", async () => {
    const taken = await archive(ROOT, withPolicy());
    const outcome = await restoreBackup(
      new File([JSON.stringify(taken)], "backup.json"),
      false,
      new AbortController().signal,
      async (input, init) => {
        const send = () => call(String(input), JSON.parse(String(init?.body)), ROOT, withPolicy());
        if (String(input).endsWith("/finish")) await send();
        return send();
      },
      null,
      async () => true,
    );
    expect(outcome.ok).toBe(true);
    expect((await lines()).map(([a]) => a)).toEqual(["restore"]);
  });

  it("keeps the row it holds when the archive's row of the same id says otherwise", async () => {
    await must("/api/admin/settings", { easterEggs: false });
    const taken = await archive(ROOT, withPolicy());
    const rows = taken["auditLog"] as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    rows[0]!["actor_name"] = "Someone Else";
    expect((await restore(taken, ROOT, withPolicy())).status).toBe(201);
    expect((await lines())[0]![1]).toBe("Ruth Root");
  });

  it.each([
    ["an id that is not a uuid", { uid: "1" }],
    ["a time that is not a moment", { at: "yesterday" }],
    ["an action the engine does not record", { action: "erase" }],
    ["a name of two lines", { actor_name: "Ruth\nRoot" }],
    ["a person with an id and no name", { target_id: 1 }],
    ["an actor id below one", { actor_id: 0 }],
    ["a set id the Worker would not read", { set_id: "No Such" }],
    ["a detail over two lines", { detail: "one\ntwo" }],
    ["a detail over 210 characters", { detail: "x".repeat(211) }],
    ["a set id longer than a set's can be", { set_id: "a".repeat(41) }],
    ["a time more than a day ahead", { at: "2026-11-19T00:00:00Z" }],
    ["a time without seconds", { at: "2026-11-17T09:00Z" }],
  ])("refuses %s", async (_, change) => {
    await must("/api/admin/settings", { easterEggs: false });
    const taken = await archive(ROOT, withPolicy());
    Object.assign((taken["auditLog"] as Array<Record<string, unknown>>)[0]!, change);
    const before = await lines();
    const res = await restore(taken, ROOT, withPolicy());
    expect(res.status).toBe(400);
    expect((await json(res))["error"]).toBe("invalid-archive");
    expect(await lines()).toEqual(before);
  });

  it("takes a name that is an address, which v0.11.0 let a person have", async () => {
    await must("/api/admin/settings", { easterEggs: false });
    const taken = await archive(ROOT, withPolicy());
    const row = (taken["auditLog"] as Array<Record<string, unknown>>)[0]!;
    Object.assign(row, { uid: "00000000-0000-4000-8000-000000000001", actor_name: "a@example.org" });
    expect((await restore(taken, ROOT, withPolicy())).status).toBe(201);
    expect((await lines()).map((line) => line[1])).toContain("a@example.org");
  });

  it("refuses an export time that is not a moment, which the log would otherwise repeat", async () => {
    const taken = await archive(ROOT, withPolicy());
    taken["exportedAt"] = "last week\nand more";
    const res = await restore(taken, ROOT, withPolicy());
    expect(res.status).toBe(400);
    expect(await lines()).toEqual([]);
  });
});
