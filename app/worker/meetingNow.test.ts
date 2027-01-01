import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fingerprint } from "../core/members";
import { addMember, addProposal, addSet } from "./seedD1";
import { KEY, ORIGIN, writeKit } from "./testkit";
import { openTestDb, type TestDb } from "./testdb";
import { handleRead } from "./read";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
beforeEach(() => t.reset());
const { call, deps } = writeKit(() => t.db);

const PAT = "pat@example.org";
const SAM = "sam@example.org";
const CHAIR = "chair@example.org";
const OTHER_CHAIR = "other@example.org";
const ALT = "alt@example.org";
const ADMIN = "admin@example.org";
const STRANGER = "stranger@example.org";
const NOW = "2026-03-01T12:00:00.000Z";

const at = (now = NOW) => ({ ...deps(), now: () => now });
const put = (item: unknown, as = CHAIR, patch = {}, d = at()) => call("/api/meeting", { set: "mini", item, ...patch }, as, d);
const get = (as: string, path = "/api/meeting?set=mini", now = NOW) =>
  handleRead(new Request(ORIGIN + path, { headers: { "x-email": as } }), at(now)) as Promise<Response>;
const stored = async () => (await t.db.prepare("SELECT set_id, proposal_id FROM meeting_now ORDER BY set_id").all()).results;

const proposal = (set: string, id: string, number: number) => addProposal(t.db, { set, id, number, changes: {} });

beforeEach(async () => {
  await addSet(t.db, "mini", { statuses: [] });
  await addSet(t.db, "other", { statuses: [] });
  await proposal("mini", "A", 1);
  await proposal("mini", "B", 2);
  await proposal("other", "Z", 3);
  for (const [email, roles] of [
    [PAT, { mini: "member" }],
    [SAM, { mini: "nonvoting" }],
    [ALT, { mini: "alternate" }],
    [CHAIR, { mini: "chair" }],
    [OTHER_CHAIR, { other: "chair" }],
  ] as const)
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name: email.split("@")[0]!, roles });
  await addMember(t.db, { fingerprint: await fingerprint(ADMIN, KEY), name: "Admin", admin: true, roles: {} });
});

describe("the item before the committee", () => {
  it("is set and cleared by the chair, and read by everyone with a role and admins on every visibility", async () => {
    const version = () => t.db.prepare("SELECT data_version FROM instance_settings").first();
    const before = await version();
    expect((await put("A")).status).toBe(201);
    expect((await put("B")).status).toBe(201);
    for (const visibility of ["private", "redacted", "public"]) {
      await t.db.prepare("UPDATE instance_settings SET visibility = ?").bind(visibility).run();
      for (const as of [PAT, SAM, ALT, CHAIR, ADMIN]) {
        const response = await get(as);
        expect(response.headers.get("cache-control")).toBe("private, no-store");
        expect(await response.json()).toEqual({ item: "B", last: 0 });
      }
      for (const as of [STRANGER, OTHER_CHAIR, ""]) expect([401, 403]).toContain((await get(as)).status);
    }
    expect(await version()).toEqual(before);
    expect((await put(null)).status).toBe(201);
    expect(await (await get(PAT)).json()).toEqual({});
    expect(await stored()).toEqual([]);
  });
  it("names the set's own newest event, so a reader whose item stays the same knows the record moved", async () => {
    const event = (set: string, proposal: string) =>
      t.db
        .prepare(
          "INSERT INTO status_events (set_id, proposal_id, status_id, recorder_name, created_at) VALUES (?, ?, 'x', 'Pat', ?) RETURNING id",
        )
        .bind(set, proposal, NOW)
        .first<{ id: number }>();
    await put("A");
    const mine = await event("mini", "B");
    await event("other", "Z");
    expect(await (await get(PAT)).json()).toEqual({ item: "A", last: mine!.id });
    await put(null);
    expect(await (await get(PAT)).json()).toEqual({});
  });
  it("changes nothing in the snapshot", async () => {
    const snapshot = async () => (await get(PAT, "/api/snapshot")).text();
    const before = await snapshot();
    await put("A");
    expect(await snapshot()).toBe(before);
  });
  it("is not stored for a chair demoted while the write is on its way", async () => {
    const demote = () => t.db.prepare("UPDATE member_roles SET role = 'member' WHERE set_id = 'mini' AND role = 'chair'").run();
    // The sign-in lookup is the 1st batch; the 2nd is the write, so the demotion lands just before it.
    let batches = 0;
    const db: typeof t.db = {
      ...t.db,
      prepare: (sql) => t.db.prepare(sql),
      batch: async (statements) => {
        if (++batches === 2) await demote();
        return t.db.batch(statements);
      },
    };
    expect((await put("A", CHAIR, {}, { ...at(), db })).status).toBe(403);
    expect(batches).toBe(2);
    expect(await stored()).toEqual([]);
  });
  it("only the set's chair writes it", async () => {
    for (const as of [PAT, SAM, ALT, ADMIN, OTHER_CHAIR, STRANGER]) {
      expect((await put("A", as)).status).toBe(403);
      expect((await put(null, as)).status).toBe(403);
    }
    expect(await stored()).toEqual([]);
  });
  it("takes only a filed proposal of that set", async () => {
    for (const item of ["Z", "nope"]) expect((await put(item)).status).toBe(404);
    for (const item of [1, "", "../x", "~draft", undefined]) expect((await put(item)).status).toBe(400);
    expect((await put("A", CHAIR, { set: "!" })).status).toBe(400);
    expect(await stored()).toEqual([]);
  });
  it("stops showing 12 hours after it was last sent", async () => {
    await put("A");
    expect(await (await get(PAT, undefined, "2026-03-01T23:59:00.000Z")).json()).toEqual({ item: "A", last: 0 });
    expect(await (await get(PAT, undefined, "2026-03-02T00:00:01.000Z")).json()).toEqual({});
  });
  it("refuses a read for a set that does not exist, and a stray parameter", async () => {
    expect((await get(PAT, "/api/meeting?set=nope")).status).toBe(403);
    expect((await get(ADMIN, "/api/meeting?set=nope")).status).toBe(404);
    expect((await get(PAT, "/api/meeting?set=mini&x=1")).status).toBe(400);
  });
  it("is limited apart from the person's other writes", async () => {
    const keys: string[] = [];
    await put("A", CHAIR, {}, { ...at(), limit: async (key: string) => (keys.push(key), true) });
    expect(keys).toEqual([`${await fingerprint(CHAIR, KEY)}:meeting`]);
  });
});
