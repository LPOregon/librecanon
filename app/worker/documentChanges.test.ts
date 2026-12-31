import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { fingerprint } from "../core/members";
import type { D1 } from "./d1";
import { handleRead } from "./read";
import { addMember, addSet, setDocument } from "./seedD1";
import { openTestDb, type TestDb } from "./testdb";
import { json, KEY, ORIGIN, writeKit } from "./testkit";

let t: TestDb;
const { call, deps } = writeKit(() => t.db);
const OLD = "# Bylaws\n\nThere are ten seats.\n";
const NEW = "# Bylaws\n\nThere are twelve seats.\n";
let [oldSha, newSha] = ["", ""];

const read = async (query = "set=birthday-party&doc=bylaws", as?: string, db: D1 = t.db) =>
  (await handleRead(new Request(`${ORIGIN}/api/document-changes?${query}`, { headers: as ? { "x-email": as } : {} }), {
    ...deps({ db }),
    verify: async (r) => (r.headers.has("x-email") ? { email: r.headers.get("x-email")! } : new Response(null, { status: 401 })),
  }))!;
const open = (visibility: string) => t.db.prepare("UPDATE instance_settings SET visibility = ?").bind(visibility).run();
const imported = () =>
  t.db.prepare("UPDATE documents SET previous_sha = ? WHERE set_id = 'birthday-party' AND id = 'bylaws'").bind(oldSha).run();

beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
beforeEach(async () => {
  await t.reset();
  await addSet(t.db, "birthday-party", { documents: [{ id: "bylaws", file: "bylaws.md", title: "Bylaws" }] });
  oldSha = await setDocument(t.db, "birthday-party", "bylaws", OLD);
  newSha = await setDocument(t.db, "birthday-party", "bylaws", NEW);
  await imported();
  await addMember(t.db, {
    fingerprint: await fingerprint("pat@example.org", KEY),
    name: "Pat",
    roles: { "birthday-party": "member" },
    admin: true,
  });
});

it("on a private site answers only a signed-in person on the list", async () => {
  expect((await read()).status).toBe(401);
  const stranger = await read(undefined, "stranger@example.org");
  expect([stranger.status, await json(stranger)]).toEqual([403, { error: "not-on-list" }]);
  const mine = await read(undefined, "pat@example.org");
  expect(mine.status).toBe(200);
  expect(mine.headers.get("cache-control")).toBe("private, no-store");
  expect(await json(mine)).toEqual({ sha: newSha, previousSha: oldSha, previous: OLD });
});

it.each(["public", "redacted"])("on a %s site answers anyone, with the two texts' own facts and nothing else", async (visibility) => {
  await open(visibility);
  const res = await read();
  expect(res.status).toBe(200);
  expect(await json(res)).toEqual({ sha: newSha, previousSha: oldSha, previous: OLD });
});

it("refuses an open reader when the site was closed after the gate looked", async () => {
  await open("public");
  const db: D1 = { prepare: (sql) => t.db.prepare(sql), batch: async (s) => (await open("private"), t.db.batch(s)) };
  expect((await read(undefined, undefined, db)).status).toBe(503);
});

it("answers 404 for an unknown set or document and for one no import has replaced, and 400 for a malformed name", async () => {
  await open("public");
  expect((await read("set=nowhere&doc=bylaws")).status).toBe(404);
  expect((await read("set=birthday-party&doc=nothing")).status).toBe(404);
  await t.db.prepare("UPDATE documents SET previous_sha = NULL").run();
  expect((await read()).status).toBe(404);
  expect((await read("set=birthday-party")).status).toBe(400);
  expect((await read("set=birthday-party&doc=../x")).status).toBe(400);
});

it("gives the text the latest import replaced", async () => {
  const text = '---\ntitle: "Bylaws"\nsource: "Office"\nadopted: "2027"\n---\n# Bylaws\n\nThere are twenty seats.\n';
  const res = await call("/api/admin/import-document", { set: "birthday-party", doc: "bylaws", expectedSha: newSha, text });
  expect(res.status, await res.clone().text()).toBe(201);
  expect(await json(await read(undefined, "pat@example.org"))).toMatchObject({ previousSha: newSha, previous: NEW });
});
