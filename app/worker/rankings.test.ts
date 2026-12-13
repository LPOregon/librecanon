import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fingerprint } from "../core/members";
import { addMember, addSet } from "./seedD1";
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
const ALT = "alt@example.org";
const ADMIN = "admin@example.org";
const STRANGER = "stranger@example.org";

const body = { set: "mini", order: ["A"], out: ["B"] };
const save = (as = PAT, patch = {}, d = deps()) => call("/api/rankings", { ...body, ...patch }, as, d);
const read = (as: string, path = "/api/rankings?set=mini") =>
  handleRead(new Request(ORIGIN + path, { headers: { "x-email": as } }), deps()) as Promise<Response>;
beforeEach(async () => {
  await addSet(t.db, "mini", { statuses: [] });
  for (const [email, role] of [
    [PAT, "member"],
    [SAM, "nonvoting"],
    [ALT, "alternate"],
    [CHAIR, "chair"],
  ] as const)
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name: role, roles: { mini: role } });
  await addMember(t.db, { fingerprint: await fingerprint(ADMIN, KEY), name: "Admin", admin: true, roles: {} });
});
describe("committee rankings", () => {
  it("replaces my ranking and keeps it out of the snapshot", async () => {
    const snapshot = async () => {
      const response = await read(PAT, "/api/snapshot");
      expect(response.status).toBe(200);
      const data = await response.json();
      expect(JSON.stringify(data)).not.toContain("rankings");
      return data.sets;
    };
    const sets = await snapshot();
    const before = await t.db.prepare("SELECT data_version FROM instance_settings").first();
    expect((await save()).status).toBe(201);
    expect((await save(PAT, { order: ["C"] })).status).toBe(201);
    expect((await save(CHAIR)).status).toBe(201);
    for (const as of [ALT, SAM, ADMIN, PAT]) {
      const response = await read(as);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(await response.json()).toEqual({
        rankings: [
          { name: "chair", order: ["A"], out: ["B"] },
          { name: "member", order: ["C"], out: ["B"] },
        ],
        mine: as === PAT ? { order: ["C"], out: ["B"] } : null,
      });
    }
    expect(await t.db.prepare("SELECT data_version FROM instance_settings").first()).toEqual(before);
    expect(await snapshot()).toEqual(sets);
    await t.db.prepare("DELETE FROM member_roles WHERE role='member'").run();
    expect((await read(PAT)).status).toBe(403);
    expect(await (await read(ALT)).json()).toMatchObject({ rankings: [{ name: "chair" }] });
  });
  it("refuses a read from outside the set and for a set that does not exist", async () => {
    expect((await read(STRANGER)).status).toBe(403);
    expect((await read(PAT, "/api/rankings?set=nope")).status).toBe(403); // no role there, so it does not say whether the set exists
    expect((await read(ADMIN, "/api/rankings?set=nope")).status).toBe(404);
    expect((await read(PAT, "/api/rankings?set=mini&x=1")).status).toBe(400);
  });
  it("rejects invalid input and nonvoters", async () => {
    for (const as of [ALT, SAM, STRANGER, ADMIN]) expect((await save(as)).status).toBe(403);
    for (const patch of [
      { order: ["A", "A"] },
      { out: ["A"] },
      { order: ["!"] },
      { extra: true },
      { out: null },
      { order: Array.from({ length: 500 }, (_, i) => String(i)) },
    ])
      expect((await save(PAT, patch)).status).toBe(400);
    expect(await t.db.prepare("SELECT * FROM rankings").first()).toBeNull();
  });
  it("requires sign-in and accepts 500 full-length IDs", async () => {
    const anonymous = deps({ verify: async () => new Response(null, { status: 401 }) });
    expect((await save(PAT, {}, anonymous)).status).toBe(401);
    expect((await save(PAT, { order: Array.from({ length: 500 }, (_, i) => String(i).padStart(40, "A")), out: [] })).status).toBe(201);
  });
  it("checks the role again at commit", async () => {
    const limit = async () => {
      await t.db.prepare("DELETE FROM member_roles").run();
      return true;
    };
    expect((await save(PAT, {}, deps({ limit }))).status).toBe(403);
    expect(await t.db.prepare("SELECT * FROM rankings").first()).toBeNull();
  });
});
