// GET /api/snapshot and GET /api/version on a private instance (SPEC §7, §10): every refusal fails closed.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../core/hash";
import { fingerprint } from "../core/members";
import { CONFIG_FORMAT_V, ENGINE_VERSION, SNAPSHOT_FORMAT_V } from "../core/snapshot";
import type { D1, D1Statement } from "./d1";
import { editionDoc, gate, handleRead, type ReadDeps } from "./read";
import { addComment, addEdition, addMember, addProposal, addSet, addStatusEvent, frozenV2, setDocument } from "./seedD1";
import { openTestDb, type TestDb } from "./testdb";
import { fakeCache } from "./testkit";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
beforeEach(() => t.reset());

const KEY = "test-fingerprint-key";
const ME = "member@example.org";
const now = "2026-11-17T00:00:00Z";
const refused = () => new Response(JSON.stringify({ error: "missing-token" }), { status: 401 });

const deps = (over: Partial<ReadDeps> = {}): ReadDeps => ({
  db: t.db,
  verify: async (request) => {
    const email = request.headers.get("x-email");
    return email ? { email } : refused();
  },
  fingerprint: (email) => fingerprint(email, KEY),
  now: () => now,
  ...over,
});
const get = (path: string, email?: string, init: RequestInit = {}) =>
  new Request(`https://example.org${path}`, {
    ...init,
    headers: { ...(email ? { "x-email": email } : {}), ...((init.headers as Record<string, string> | undefined) ?? {}) },
  });
const join = async (email = ME) =>
  t.db
    .prepare("INSERT INTO members (fingerprint, name, created_at) VALUES (?, 'Pat Member', ?)")
    .bind(await fingerprint(email, KEY), now)
    .run();
const setVisibility = (v: string) => t.db.prepare("UPDATE instance_settings SET visibility = ?").bind(v).run();

/** A D1 that works until the named query, which throws with text that must never reach a client. */
const failing = (on: "visibility" | "members" | "batch"): D1 => ({
  prepare: (sql) => {
    if (on === "visibility" && sql.includes("visibility FROM instance_settings")) throw new Error("secret-sql visibility");
    if (on === "members" && sql.includes("FROM members")) throw new Error("secret-sql members");
    return t.db.prepare(sql);
  },
  batch: (s) => (on === "batch" ? Promise.reject(new Error("secret-sql batch")) : t.db.batch(s)),
});

/** An edge cache that gives back what it was given, its status with it. */
const keepingStatus = () => {
  const store = new Map<string, Response>();
  return {
    match: async (key: string) => store.get(key)?.clone(),
    put: async (key: string, res: Response) => void store.set(key, res),
  };
};

const statusOf = async (result: ReturnType<typeof gate>) => {
  const r = await result;
  return r instanceof Response ? r.status : null;
};
const body = async (res: Response) => JSON.parse(await res.text()) as Record<string, unknown>;
const expectPrivate = (res: Response) => {
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  expect(res.headers.get("content-type")).toContain("application/json");
};

it("checks a filing only for its author with a current role, even on a public instance", async () => {
  const key = "11111111-1111-4111-8111-111111111111";
  const bodyHash = await sha256Hex("draft");
  const print = await fingerprint(ME, KEY);
  const other = "other@example.org";
  const otherPrint = await fingerprint(other, KEY);
  await setVisibility("public");
  await addSet(t.db);
  await addMember(t.db, { fingerprint: print, name: "Author", roles: { "birthday-party": "member" } });
  await addMember(t.db, { fingerprint: otherPrint, name: "Other", roles: { "birthday-party": "chair" } });
  await addProposal(t.db, { id: "A", number: 1, changes: {} });
  await t.db
    .prepare("UPDATE proposals SET filing_key_hash = ?, filing_body_hash = ?, proposer_fingerprint = ?")
    .bind(await sha256Hex(key), bodyHash, print)
    .run();
  const read = async (email?: string, owner = print, filingKey = key) =>
    (await handleRead(
      get("/api/filing?set=birthday-party", email, {
        headers: { "x-librecanon-owner": await sha256Hex("activity:" + owner), "x-librecanon-filing-key": filingKey },
      }),
      deps(),
    ))!;
  const mine = await read(ME);
  expect(mine?.status).toBe(200);
  expectPrivate(mine);
  expect(await body(mine)).toEqual({ filing: { id: "A", number: 1, bodyHash } });
  expect(await body(await read(other, otherPrint))).toEqual({ filing: null });
  expect((await read(other)).status).toBe(409);
  expect((await read()).status).toBe(401);
  expect((await read(ME, print, "bad")).status).toBe(400);
  await t.db.prepare("DELETE FROM member_roles WHERE fingerprint = ?").bind(print).run();
  expect((await read(ME)).status).toBe(403);
});

describe("routing", () => {
  it("ignores paths it does not serve", async () => {
    expect(await handleRead(get("/api/comment", ME), deps())).toBeNull();
    expect(await handleRead(get("/api/snapshot/extra", ME), deps())).toBeNull();
  });
  it("answers anything but GET with 405 and the allowed method", async () => {
    for (const path of ["/api/snapshot", "/api/version"]) {
      const res = await handleRead(get(path, ME, { method: "POST" }), deps());
      expect(res?.status).toBe(405);
      expect(res?.headers.get("allow")).toBe("GET, HEAD");
      expectPrivate(res!);
    }
  });
});

describe("a private instance", () => {
  it("refuses a request that is not signed in, and passes the refusal on privately", async () => {
    await join();
    const res = (await handleRead(get("/api/snapshot"), deps()))!;
    expect(res.status).toBe(401);
    expectPrivate(res);
  });

  it("refuses someone signed in who is not on the member list (403)", async () => {
    await join("someone-else@example.org");
    const res = (await handleRead(get("/api/snapshot", ME), deps()))!;
    expect(res.status).toBe(403);
    expect(await body(res)).toEqual({ error: "not-on-list" });
    expectPrivate(res);
  });

  it("refuses a member the moment they are removed", async () => {
    await join();
    expect((await handleRead(get("/api/snapshot", ME), deps()))?.status).toBe(200);
    await t.db.prepare("DELETE FROM members").run();
    expect((await handleRead(get("/api/snapshot", ME), deps()))?.status).toBe(403);
  });

  it("serves a member the snapshot, never cached", async () => {
    await addSet(t.db);
    await setDocument(t.db, "birthday-party", "bylaws", "# Bylaws\n\nOne.\n");
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: "# Bylaws\n\nTwo.\n" } });
    await join();
    const res = (await handleRead(get("/api/snapshot", ME), deps()))!;
    expect(res.status).toBe(200);
    expectPrivate(res);
    const snap = JSON.parse(await res.text()) as {
      v: number;
      revision: number;
      generatedAt: string;
      visibility: string;
      sets: Array<{ proposals: Array<{ id: string }> }>;
    };
    expect(snap).toMatchObject({ v: SNAPSHOT_FORMAT_V, revision: 1, generatedAt: now, visibility: "private" });
    expect(snap.sets[0]?.proposals.map((p) => p.id)).toEqual(["A"]);
  });

  it("skips a private snapshot build only for the authorized current validator", async () => {
    await join();
    const first = (await handleRead(get("/api/snapshot", ME), deps()))!;
    const etag = first.headers.get("etag");
    expect(etag).toMatch(/^W\/"[^"]+"$/);
    const conditional = { headers: { "if-none-match": etag! } };
    const gatedOnly = deps({ db: failing("batch") });
    const same = (await handleRead(get("/api/snapshot", ME, conditional), gatedOnly))!;
    expect(same.status).toBe(304);
    expectPrivate(same);
    expect(same.headers.get("etag")).toBe(etag);
    expect(await same.text()).toBe("");

    expect((await handleRead(get("/api/snapshot", undefined, conditional), gatedOnly))?.status).toBe(401);
    await t.db.prepare("DELETE FROM members").run();
    expect((await handleRead(get("/api/snapshot", ME, conditional), gatedOnly))?.status).toBe(403);
    await join();

    await t.db.prepare("UPDATE instance_settings SET data_version = 2").run();
    const changed = (await handleRead(get("/api/snapshot", ME, conditional), deps()))!;
    expect(changed.status).toBe(200);
    expect(await body(changed)).toMatchObject({ revision: 2, visibility: "private" });
    expect(changed.headers.get("etag")).not.toBe(etag);
    await setVisibility("redacted");
    const redacted = (await handleRead(get("/api/snapshot", ME, { headers: { "if-none-match": changed.headers.get("etag")! } }), deps()))!;
    expect(redacted.status).toBe(200);
    expect(await body(redacted)).toMatchObject({ revision: 2, visibility: "redacted" });
  });

  it("serves the version, with the format versions, never cached", async () => {
    await join();
    const res = (await handleRead(get("/api/version", ME), deps()))!;
    expect(res.status).toBe(200);
    expectPrivate(res);
    expect(await body(res)).toEqual({
      engine: ENGINE_VERSION,
      formats: { snapshot: SNAPSHOT_FORMAT_V, config: CONFIG_FORMAT_V, backup: 2, edition: 2 },
    });
  });

  it("refuses the version to someone who may not read the snapshot", async () => {
    expect((await handleRead(get("/api/version", ME), deps()))?.status).toBe(403);
    expect((await handleRead(get("/api/version"), deps()))?.status).toBe(401);
  });

  it("never puts an email or fingerprint in a refusal", async () => {
    const res = (await handleRead(get("/api/snapshot", ME), deps()))!;
    const text = await res.text();
    expect(text).not.toContain(ME);
    expect(text).not.toContain(await fingerprint(ME, KEY));
  });
});

describe("failing closed", () => {
  it("refuses with 500 when the fingerprint key is not configured", async () => {
    await join();
    const res = (await handleRead(get("/api/snapshot", ME), deps({ fingerprint: () => Promise.reject(new Error("no key")) })))!;
    expect(res.status).toBe(500);
    expect(await body(res)).toEqual({ error: "not-configured" });
    expectPrivate(res);
  });
  it("refuses with 503 when the settings row is missing, and treats the instance as private", async () => {
    await join();
    await t.db.prepare("DELETE FROM instance_settings").run();
    for (const email of [ME, undefined]) {
      const res = (await handleRead(get("/api/snapshot", email), deps()))!;
      expect(res.status).toBe(503);
      expectPrivate(res);
    }
  });
  it.each(["visibility", "members", "batch"] as const)("answers 503 without any SQL text when D1 fails reading %s", async (on) => {
    await join();
    const res = (await handleRead(get("/api/snapshot", ME), deps({ db: failing(on) })))!;
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("secret-sql");
    expectPrivate(res);
  });
  it("answers 503 before any sign-in work when the database is down", async () => {
    let verified = false;
    const res = (await handleRead(
      get("/api/snapshot", ME),
      deps({ db: failing("visibility"), verify: async () => ((verified = true), { email: ME }) }),
    ))!;
    expect(res.status).toBe(503);
    expect(verified).toBe(false);
  });
});

/** Counts how the database is used: snapshot assemblies and the one-row settings reads. */
const counting = () => {
  const n = { builds: 0, settings: 0 };
  const db: D1 = {
    prepare: (sql) => {
      if (sql.includes("config_json FROM sets ORDER BY")) n.builds++;
      if (sql.includes("visibility FROM instance_settings")) n.settings++;
      return t.db.prepare(sql);
    },
    batch: (s) => t.db.batch(s),
  };
  return { db, n };
};

const SENT = [
  "S-proposer",
  "S-commenter",
  "S-recorder",
  "S-voter",
  "S-signer",
  "S-declarer",
  "S-publisher",
  "S-editor",
  "S-member-name",
  "S-frozen-name",
];
const seedNames = async () => {
  await addSet(t.db);
  await setDocument(t.db, "birthday-party", "bylaws", "# Bylaws\n\nOne.\n");
  await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: "# Bylaws\n\nTwo.\n" }, author: "S-proposer", editor: "S-editor" });
  await addProposal(t.db, {
    id: "M",
    number: 2,
    changes: { bylaws: "# Bylaws\n\nThree.\n" },
    author: "S-proposer",
    minorityReport: {
      for: "A",
      declaredBy: "S-declarer",
      signers: [{ name: "S-declarer" }, { name: "S-signer", note: "Prose stays in a signer's note." }],
    },
  });
  await addComment(t.db, { proposal: "A", by: "S-commenter", body: "Prose stays in comments." });
  await addStatusEvent(t.db, {
    proposal: "A",
    status: "recommended",
    by: "S-recorder",
    tally: { yes: 2, no: 0, abstain: 0 },
    roll: [{ member: "S-voter", vote: "yes" }],
  });
  await addEdition(t.db, {
    by: "S-publisher",
    frozen: {
      ...frozenV2(),
      notes: "Prose stays",
      package: ["A"],
      composite: { included: false, reason: "Prose stays" },
      proposals: [
        {
          id: "A",
          title: "T",
          number: 1,
          author: "S-frozen-name",
          cycle: "2027",
          status: "recommended",
          revision: 1,
          body: [],
          edits: {},
          blanks: {},
          passages: [],
          statusHistory: [{ status: "recommended", by: "S-frozen-name", roll: [{ member: "S-frozen-name", vote: "yes" }] }],
          considerationHistory: [],
        },
      ],
    },
  });
  await t.db.prepare("INSERT INTO members (fingerprint, name, created_at) VALUES (?, 'S-member-name', ?)").bind("c".repeat(64), now).run();
};

describe("an open instance", () => {
  const anonymous = (path = "/api/snapshot", init: RequestInit = {}) => get(path, undefined, init);

  it.each(["public", "redacted"])("serves a %s instance's snapshot to anyone, without any sign-in work", async (v) => {
    await setVisibility(v);
    let verified = false;
    const res = (await handleRead(anonymous(), deps({ verify: async () => ((verified = true), { email: ME }) })))!;
    expect(res.status).toBe(200);
    expect(verified).toBe(false);
    expect(JSON.parse(await res.text())).toMatchObject({ visibility: v, revision: 1 });
  });

  it("tells browsers to revalidate and gives them an ETag; only the stored copy is long-lived", async () => {
    await setVisibility("public");
    const c = fakeCache();
    const res = (await handleRead(anonymous(), deps({ cache: c.cache })))!;
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(res.headers.get("etag")).toMatch(/^W\/".+"$/);
    expect(res.headers.get("content-type")).toContain("application/json");
    const [stored] = [...c.store.values()];
    expect(stored?.headers.get("cache-control")).toMatch(/^public, s-maxage=\d+$/);
  });

  it("builds the snapshot once per data_version, then serves repeats from the cache for one settings read", async () => {
    await setVisibility("public");
    const c = fakeCache();
    const { db, n } = counting();
    const first = await (await handleRead(anonymous(), deps({ db, cache: c.cache })))!.text();
    expect(n).toEqual({ builds: 1, settings: 1 });
    const second = await (await handleRead(anonymous(), deps({ db, cache: c.cache })))!.text();
    expect(n).toEqual({ builds: 1, settings: 2 });
    expect(second).toBe(first);
    expect(c.log.puts).toBe(1);
  });

  it("answers 304, without building or touching the cache, when the browser's copy is current", async () => {
    await setVisibility("public");
    const c = fakeCache();
    const etag = (await handleRead(anonymous(), deps({ cache: c.cache })))!.headers.get("etag")!;
    const before = { ...c.log };
    const { db, n } = counting();
    const res = (await handleRead(anonymous("/api/snapshot", { headers: { "if-none-match": etag } }), deps({ db, cache: c.cache })))!;
    expect(res.status).toBe(304);
    expect(await res.text()).toBe("");
    expect(res.headers.get("etag")).toBe(etag);
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(n.builds).toBe(0);
    expect(c.log).toEqual(before);
    expect(
      (await handleRead(anonymous("/api/snapshot", { headers: { "if-none-match": `W/"stale", ${etag}` } }), deps({ cache: c.cache })))
        ?.status,
    ).toBe(304);
    expect(
      (await handleRead(anonymous("/api/snapshot", { headers: { "if-none-match": 'W/"stale"' } }), deps({ cache: c.cache })))?.status,
    ).toBe(200);
  });

  it("serves the new data, under a new ETag, as soon as data_version rises", async () => {
    await setVisibility("public");
    await addSet(t.db);
    const c = fakeCache();
    const a = (await handleRead(anonymous(), deps({ cache: c.cache })))!;
    await setDocument(t.db, "birthday-party", "bylaws", "# New\n");
    await t.db.prepare("UPDATE instance_settings SET data_version = data_version + 1").run();
    const b = (await handleRead(
      anonymous("/api/snapshot", { headers: { "if-none-match": a.headers.get("etag")! } }),
      deps({ cache: c.cache }),
    ))!;
    expect(b.status).toBe(200);
    expect(b.headers.get("etag")).not.toBe(a.headers.get("etag"));
    expect(JSON.parse(await b.text())).toMatchObject({ revision: 2, sets: [{ documents: [{ id: "bylaws" }] }] });
  });

  it("does not reuse a copy built by another engine or format version", async () => {
    await setVisibility("public");
    const c = fakeCache();
    const { db, n } = counting();
    await handleRead(anonymous(), deps({ db, cache: c.cache, engine: "engine-a" }));
    await handleRead(anonymous(), deps({ db, cache: c.cache, engine: "engine-b" }));
    expect(n.builds).toBe(2);
    expect(new Set(c.store.keys()).size).toBe(2);
  });

  it("keys the cache on its own values, never on the request: query, cookies and credentials change nothing", async () => {
    await setVisibility("public");
    const c = fakeCache();
    const { db, n } = counting();
    const plain = await (await handleRead(anonymous(), deps({ db, cache: c.cache })))!.text();
    const noisy = await (await handleRead(
      anonymous("/api/snapshot?x=1&y=2", {
        headers: { cookie: "a=b", authorization: "Bearer x", "x-email": ME, "cf-access-jwt-assertion": "whatever" },
      }),
      deps({ db, cache: c.cache }),
    ))!.text();
    expect(noisy).toBe(plain);
    expect(n.builds).toBe(1);
    expect([...c.store.keys()].every((k) => !k.includes("x=1") && !k.includes(ME))).toBe(true);
  });

  it("still serves when the cache fails to read or to write", async () => {
    await setVisibility("public");
    const broken = { match: () => Promise.reject(new Error("cache down")), put: () => Promise.reject(new Error("cache down")) };
    const res = (await handleRead(anonymous(), deps({ cache: broken })))!;
    expect(res.status).toBe(200);
    expect(JSON.parse(await res.text())).toMatchObject({ visibility: "public" });
  });

  it("serves from D1 alone when there is no cache at all", async () => {
    await setVisibility("public");
    expect((await handleRead(anonymous(), deps()))?.status).toBe(200);
  });

  it("serves the same body with or without a sign-in", async () => {
    await setVisibility("public");
    await join();
    const without = await (await handleRead(anonymous(), deps()))!.text();
    const withJwt = await (await handleRead(get("/api/snapshot", ME), deps()))!.text();
    expect(withJwt).toBe(without);
  });

  it("refuses with 503, writing nothing to the cache, when the settings row is missing", async () => {
    await t.db.prepare("DELETE FROM instance_settings").run();
    const c = fakeCache();
    expect((await handleRead(anonymous(), deps({ cache: c.cache })))?.status).toBe(503);
    expect(c.log).toEqual({ matches: 0, puts: 0 });
  });

  it("is private the moment an instance is switched back, even with a public copy still in the cache", async () => {
    await setVisibility("public");
    const c = fakeCache();
    expect((await handleRead(anonymous(), deps({ cache: c.cache })))?.status).toBe(200);
    await setVisibility("private"); // deliberately without raising data_version
    const before = { ...c.log };
    const res = (await handleRead(anonymous(), deps({ cache: c.cache })))!;
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(c.log).toEqual(before);
  });

  it("never reads or fills the cache for a private instance", async () => {
    await join();
    const c = fakeCache();
    const res = (await handleRead(get("/api/snapshot", ME), deps({ cache: c.cache })))!;
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(c.log).toEqual({ matches: 0, puts: 0 });
  });

  it("never stores or revalidates anything while the engine version is the unset placeholder", async () => {
    // A deployed Worker without the version defined would otherwise keep serving an old body across a deploy.
    await setVisibility("public");
    const c = fakeCache();
    const res = (await handleRead(anonymous(), deps({ cache: c.cache, engine: "0.0.0-local" })))!;
    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).toBeNull();
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(c.log).toEqual({ matches: 0, puts: 0 });
    expect(
      (await handleRead(anonymous("/api/snapshot", { headers: { "if-none-match": "*" } }), deps({ cache: c.cache, engine: "0.0.0-local" })))
        ?.status,
    ).toBe(200);
  });

  it("keeps the entries of two hostnames apart, since one zone's cache is shared", async () => {
    await setVisibility("public");
    const c = fakeCache();
    const { db, n } = counting();
    for (const host of ["https://dev.example.org", "https://example.org"])
      await handleRead(new Request(`${host}/api/snapshot`), deps({ db, cache: c.cache }));
    expect(n.builds).toBe(1); // the second hostname's miss is served from the stored body
    expect(c.store.size).toBe(2);
  });

  it("answers HEAD like GET, without the body", async () => {
    await setVisibility("public");
    const head = (await handleRead(anonymous("/api/snapshot", { method: "HEAD" }), deps()))!;
    const getRes = (await handleRead(anonymous(), deps()))!;
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    expect(head.headers.get("cache-control")).toBe(getRes.headers.get("cache-control"));
    await setVisibility("private");
    expect((await handleRead(get("/api/snapshot", undefined, { method: "HEAD" }), deps()))?.status).toBe(401);
  });

  it("serves the version to anyone on an open instance, uncached", async () => {
    await setVisibility("public");
    const res = (await handleRead(anonymous("/api/version"), deps()))!;
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });
});

describe("a redacted instance", () => {
  it("shows an anonymous reader no name from any column, and keeps the prose", async () => {
    await seedNames();
    await setVisibility("redacted");
    const text = await (await handleRead(get("/api/snapshot"), deps()))!.text();
    for (const name of SENT) expect(text, name).not.toContain(name);
    expect(text).toContain("Committee member");
    expect(text).toContain("Prose stays in comments.");
    expect(text).toContain("Prose stays in a signer's note.");
    expect(JSON.parse(text).sets[0].proposals[0].statusHistory[0]).toMatchObject({ tally: { yes: 2, no: 0, abstain: 0 } });
  });

  it("shows a top-level proposal in conflict in its last filed wording, and nothing from before it was filed", async () => {
    await addSet(t.db, "tbp");
    await setDocument(t.db, "tbp", "bylaws", "# Bylaws\n\nOne.\n");
    await addProposal(t.db, { set: "tbp", id: "A", number: 1, changes: { bylaws: "# Bylaws\n\nDraft words.\n" } });
    await addProposal(t.db, { set: "tbp", id: "A", number: 1, rev: 2, changes: { bylaws: "# Bylaws\n\nFiled words.\n" } });
    await t.db.prepare("UPDATE proposals SET filed_rev = 2 WHERE id = 'A'").run();
    await setDocument(t.db, "tbp", "bylaws", "# Bylaws\n\nChanged since.\n");
    await setVisibility("redacted");
    const text = JSON.stringify(await body((await handleRead(get("/api/snapshot"), deps()))!));
    expect(text).toContain('"written":{"bylaws":{"base":"# Bylaws\\n\\nOne.\\n","edits":[[2,3,["Filed words."]]]}}');
    expect(text).not.toContain("Draft words");
  });

  it("stores only the redacted copy in the cache", async () => {
    await seedNames();
    await setVisibility("redacted");
    const c = fakeCache();
    await handleRead(get("/api/snapshot"), deps({ cache: c.cache }));
    expect(c.store.size).toBe(1);
    for (const { body } of c.store.values()) for (const name of SENT) expect(body, name).not.toContain(name);
  });

  it("never serves a public copy after the instance becomes redacted at the same data_version", async () => {
    await seedNames();
    await setVisibility("public");
    const c = fakeCache();
    expect(await (await handleRead(get("/api/snapshot"), deps({ cache: c.cache })))!.text()).toContain("S-proposer");
    await setVisibility("redacted");
    const text = await (await handleRead(get("/api/snapshot"), deps({ cache: c.cache })))!.text();
    expect(text).not.toContain("S-proposer");
  });

  it("shows a signed-in member the same redacted body: redaction is a property of the instance, not the reader", async () => {
    await seedNames();
    await setVisibility("redacted");
    await join();
    const text = await (await handleRead(get("/api/snapshot", ME), deps()))!.text();
    expect(text).not.toContain("S-proposer");
  });

  /** A D1 whose settings read (the sign-in gate's) is followed at once by a write that changes the visibility. */
  const flippedAfterGate = (to: string): D1 => {
    const wrap = (st: D1Statement, flip: boolean): D1Statement => ({
      bind: (...v) => wrap(st.bind(...v), flip),
      first: async () => {
        const r = await st.first();
        if (flip) await t.db.prepare("UPDATE instance_settings SET visibility = ?, data_version = data_version + 1").bind(to).run();
        return r as never;
      },
      all: () => st.all(),
      run: () => st.run(),
    });
    // Only the gate's own query is wrapped: batch() needs the platform's real statements.
    return {
      prepare: (sql) => (sql.includes("visibility FROM instance_settings") ? wrap(t.db.prepare(sql), true) : t.db.prepare(sql)),
      batch: (s) => t.db.batch(s),
    };
  };

  it("redacts by what it actually builds when a write makes the instance redacted just after the gate read it", async () => {
    await seedNames();
    await setVisibility("public");
    const c = fakeCache();
    const res = (await handleRead(get("/api/snapshot"), deps({ db: flippedAfterGate("redacted"), cache: c.cache })))!;
    const text = await res.text();
    expect(res.status).toBe(200);
    for (const name of SENT) expect(text, name).not.toContain(name);
    for (const [key, { body }] of c.store) {
      expect(key).toContain("redacted");
      for (const name of SENT) expect(body, name).not.toContain(name);
    }
  });

  it("refuses, and stores nothing, when a write makes the instance private just after the gate read it", async () => {
    await seedNames();
    await setVisibility("public");
    const c = fakeCache();
    const res = (await handleRead(get("/api/snapshot"), deps({ db: flippedAfterGate("private"), cache: c.cache })))!;
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("S-proposer");
    expect(c.log.puts).toBe(0);
  });

  it("does the same for an edition", async () => {
    await seedNames();
    await setVisibility("public");
    const a = (await handleRead(get("/api/editions/birthday-party/draft-1"), deps({ db: flippedAfterGate("redacted") })))!;
    const text = await a.text();
    expect(a.status).toBe(200);
    for (const name of SENT) expect(text, name).not.toContain(name);
    await setVisibility("public");
    const b = (await handleRead(get("/api/editions/birthday-party/draft-1"), deps({ db: flippedAfterGate("private") })))!;
    expect(b.status).toBe(503);
    expect(await b.text()).not.toContain("S-publisher");
  });

  it("strips placement and correction recorders and rolls from a redacted instance's served snapshot", async () => {
    await seedNames();
    const rec = (await t.db.prepare("SELECT MAX(id) AS id FROM status_events").first<{ id: number }>())!.id;
    await addStatusEvent(t.db, {
      proposal: "A",
      status: "recommended",
      kind: "placement",
      boundRev: 1,
      target: rec,
      placement: "reserve",
      carried: true,
      question: "Prose stays: move it?",
      by: "S-placer",
      roll: [{ member: "S-placer-voter", vote: "yes" }],
      tally: { yes: 1, no: 0, abstain: 0 },
    });
    await addStatusEvent(t.db, {
      proposal: "A",
      status: "recommended",
      kind: "correction",
      target: rec,
      by: "S-corrector",
      note: "Prose stays: miscopied",
      ballot: "Minutes",
      roll: [{ member: "S-corrector-voter", vote: "no" }],
      tally: { yes: 0, no: 1, abstain: 0 },
    });
    await setVisibility("redacted");
    const res = (await handleRead(get("/api/snapshot"), deps()))!;
    expect(res.status).toBe(200);
    const text = await res.text();
    for (const name of ["S-placer", "S-placer-voter", "S-corrector", "S-corrector-voter"]) expect(text, name).not.toContain(name);
    expect(text).toContain("Prose stays: move it?");
    expect(text).toContain("Prose stays: miscopied");
  });

  it("answers 503, not a partly redacted body, when redaction cannot run", async () => {
    await seedNames();
    await setVisibility("redacted");
    await t.db.prepare("UPDATE proposal_revisions SET alternatives_json = 'null'").run();
    const res = (await handleRead(get("/api/snapshot"), deps()))!;
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("S-proposer");
  });
});

describe("GET /api/editions/<set>/<slug>", () => {
  const edition = (set = "birthday-party", slug = "draft-1", email?: string, init: RequestInit = {}) =>
    get(`/api/editions/${set}/${slug}`, email, init);

  it("serves the frozen edition to a member of a private instance, never cached, and refuses everyone else", async () => {
    await seedNames();
    const refusedAnon = (await handleRead(edition(), deps()))!;
    expect(refusedAnon.status).toBe(401);
    expect((await handleRead(edition("birthday-party", "draft-1", ME), deps()))?.status).toBe(403);
    await join();
    const c = fakeCache();
    const res = (await handleRead(edition("birthday-party", "draft-1", ME), deps({ cache: c.cache })))!;
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(JSON.parse(await res.text())).toMatchObject({
      v: 2,
      set: "birthday-party",
      slug: "draft-1",
      name: "Draft 1",
      designation: "draft",
      date: "2026-11-15",
      publishedBy: "S-publisher",
      notes: "Prose stays",
      package: ["A"],
      composite: { included: false },
    });
    expect(c.log).toEqual({ matches: 0, puts: 0 });
  });

  it("serves a public instance's edition to anyone, from the edge cache, with the same headers as the snapshot", async () => {
    await seedNames();
    await setVisibility("public");
    const c = fakeCache();
    const { db, n } = counting();
    const a = (await handleRead(edition(), deps({ db, cache: c.cache })))!;
    const b = (await handleRead(edition(), deps({ db, cache: c.cache })))!;
    expect(a.status).toBe(200);
    expect(a.headers.get("cache-control")).toBe("no-cache");
    expect(await b.text()).toBe(await a.text());
    expect(c.log.puts).toBe(1);
    expect(n.settings).toBe(2);
    const etag = a.headers.get("etag")!;
    expect(
      (await handleRead(edition("birthday-party", "draft-1", undefined, { headers: { "if-none-match": etag } }), deps({ cache: c.cache })))
        ?.status,
    ).toBe(304);
  });

  it("answers for an edition that does not exist from the edge cache too, until the record changes", async () => {
    await seedNames();
    await setVisibility("public");
    const c = keepingStatus();
    let reads = 0;
    const db: D1 = { prepare: (sql) => (sql.includes("FROM editions") && reads++, t.db.prepare(sql)), batch: (s) => t.db.batch(s) };
    const ask = (slug = "nope") => handleRead(edition("birthday-party", slug), deps({ db, cache: c }));
    for (const _ of [1, 2, 3]) {
      const res = (await ask())!;
      expect([res.status, await body(res)]).toEqual([404, { error: "not-found" }]);
      expectPrivate(res);
    }
    expect(reads).toBe(1);
    await addEdition(t.db, { slug: "nope" });
    await t.db.prepare("UPDATE instance_settings SET data_version = data_version + 1").run();
    expect((await ask())!.status).toBe(200);
    await setVisibility("private");
    expect((await ask("gone"))!.status).toBe(401);
    expect(reads).toBe(2);
  });

  it("keeps editions and the snapshot, and one edition and another, in separate cache entries", async () => {
    await seedNames();
    await addEdition(t.db, { slug: "final", designation: "final" });
    await setVisibility("public");
    const c = fakeCache();
    await handleRead(get("/api/snapshot"), deps({ cache: c.cache }));
    await handleRead(edition(), deps({ cache: c.cache }));
    await handleRead(edition("birthday-party", "final"), deps({ cache: c.cache }));
    expect(c.store.size).toBe(3);
  });

  it("strips every name from a redacted instance's edition, frozen copies and publisher included", async () => {
    await seedNames();
    await setVisibility("redacted");
    const c = fakeCache();
    const res = (await handleRead(edition(), deps({ cache: c.cache })))!;
    const text = await res.text();
    expect(res.status).toBe(200);
    for (const name of SENT) expect(text, name).not.toContain(name);
    expect(text).toContain("Committee member");
    expect(text).toContain("Prose stays");
    for (const { body } of c.store.values()) for (const name of SENT) expect(body, name).not.toContain(name);
  });

  it("serves frozen placement votes and corrections: names and rolls stripped when redacted, kept when public", async () => {
    await addSet(t.db);
    const fix = {
      id: "9",
      tally: { yes: 8, no: 3, abstain: 1 },
      roll: [{ member: "S-voter", vote: "yes" }],
      reason: "Michigan miscopied",
      source: "Ballot 11 minutes",
      by: "S-recorder",
      date: "2026-11-14",
      recordedAt: "2026-11-15T00:00:00Z",
    };
    await addEdition(t.db, {
      frozen: {
        ...frozenV2(),
        package: ["C"],
        composite: { included: false, reason: "None" },
        proposals: [
          {
            id: "C",
            title: "T",
            number: 3,
            author: "A",
            cycle: "2027",
            status: "recommended",
            revision: 1,
            body: [],
            edits: {},
            blanks: {},
            passages: [],
            placement: "reserve",
            statusHistory: [{ id: "5", status: "recommended", by: "S-recorder", tally: { yes: 9, no: 2, abstain: 1 }, corrections: [fix] }],
            considerationHistory: [],
            placementHistory: [
              {
                id: "8",
                decision: "5",
                question: "Move #C to the reserve list",
                placement: "reserve",
                carried: true,
                boundRev: 1,
                by: "S-recorder",
                tally: { yes: 7, no: 2, abstain: 0 },
                roll: [{ member: "S-voter", vote: "yes" }],
              },
            ],
          },
        ],
      },
    });
    await setVisibility("redacted");
    const redacted = (await handleRead(edition(), deps()))!;
    expect(redacted.status).toBe(200);
    const text = await redacted.text();
    expect(text).not.toContain("S-recorder");
    expect(text).not.toContain("S-voter");
    const doc = JSON.parse(text);
    expect(doc.proposals[0].placementHistory[0].question).toBe("Move #C to the reserve list");
    expect(doc.proposals[0].placement).toBe("reserve");
    expect(doc.proposals[0].statusHistory[0].corrections[0]).toMatchObject({
      reason: "Michigan miscopied",
      tally: { yes: 8, no: 3, abstain: 1 },
    });
    await setVisibility("public");
    const open = JSON.parse(await (await handleRead(edition(), deps()))!.text());
    expect(open.proposals[0].statusHistory[0].corrections[0].by).toBe("S-recorder");
    expect(open.proposals[0].placementHistory[0].roll).toEqual([{ member: "S-voter", vote: "yes" }]);
  });

  it("refuses a frozen placement it cannot read", async () => {
    await addSet(t.db);
    const frozen = (over: Record<string, unknown>) => ({
      ...frozenV2(),
      package: ["C"],
      composite: { included: false, reason: "None" },
      proposals: [
        {
          id: "C",
          title: "T",
          number: 3,
          author: "A",
          cycle: "2027",
          status: "recommended",
          revision: 1,
          body: [],
          edits: {},
          blanks: {},
          passages: [],
          statusHistory: [],
          considerationHistory: [],
          ...over,
        },
      ],
    });
    await setVisibility("public");
    await addEdition(t.db, { slug: "bad-1", frozen: frozen({ placement: "cut" }) });
    await addEdition(t.db, { slug: "bad-2", frozen: frozen({ placementHistory: {} }) });
    await addEdition(t.db, {
      slug: "bad-3",
      frozen: frozen({
        statusHistory: [
          { id: "1", status: "recommended", corrections: [{ id: "2", reason: "r", source: "s", by: "b", date: "d", recordedAt: "t" }] },
        ],
      }),
    });
    await addEdition(t.db, {
      slug: "bad-4",
      frozen: frozen({
        placementHistory: [
          {
            id: "1",
            decision: "0",
            question: "Q",
            placement: "cut",
            carried: true,
            boundRev: 1,
            by: "b",
            corrections: [{ id: "2", tally: { yes: "x" } }],
          },
        ],
      }),
    });
    for (const slug of ["bad-1", "bad-2", "bad-3", "bad-4"])
      expect((await handleRead(edition("birthday-party", slug), deps()))!.status).not.toBe(200);
  });

  it("projects stored frozen fields for anonymous readers and validates the same keys on restore", async () => {
    await addSet(t.db);
    await setVisibility("public");
    const proposal = {
      id: "C",
      title: "T",
      number: 3,
      author: "A",
      cycle: "2027",
      status: "recommended",
      revision: 1,
      edits: {},
      body: [{ heading: "H", text: "T", extra: 1 }],
      passages: [{ doc: "bylaws", current: [], proposed: [], statement: "s", extra: 1 }],
      blanks: { b: { label: "L", candidates: [], extra: 1 } },
      statusHistory: [{ id: "1", status: "recommended", by: "Recorder", extra: 1 }],
      considerationHistory: [],
      rationales: [{ id: "1", heading: "H", text: "Reason", decision: "1", revision: 1, acceptedBy: "Chair", acceptedAt: "now", extra: 1 }],
    };
    const frozen = { ...frozenV2(), package: ["C"], composite: { included: false, reason: "None" }, proposals: [proposal] };
    await addEdition(t.db, { slug: "stored-fields", frozen });
    const response = (await handleRead(edition("birthday-party", "stored-fields"), deps()))!;
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain('"extra"');
    expect(JSON.parse(text).proposals[0]).toMatchObject({
      author: "A",
      rationales: [{ acceptedBy: "Chair" }],
      statusHistory: [{ by: "Recorder" }],
    });
    expect(() => editionDoc({ snapshot_json: JSON.stringify(frozen) }, "birthday-party", "stored-fields", true)).toThrow(
      "unsupported nested fields",
    );
  });

  it("reads frozen historical bases and masthead after the live document and organization change", async () => {
    await addSet(t.db);
    const old = "Thirty days.";
    const current = "Twenty days.";
    const [oldSha, currentSha] = await Promise.all([sha256Hex(old), sha256Hex(current)]);
    await addEdition(t.db, {
      by: "S-publisher",
      frozen: {
        v: 2,
        date: "2026-11-14",
        organization: "Original organization",
        committee: "Bylaws Committee",
        cycle: "2027",
        baseTexts: { [oldSha]: old, [currentSha]: current },
        package: ["2"],
        composite: { included: false, reason: "Published prose" },
        documents: [{ id: "bylaws", sha: currentSha, title: "Bylaws" }],
        proposals: [
          {
            id: "2",
            title: "Test",
            number: 2,
            author: "S-author",
            cycle: "2027",
            status: "recommended",
            revision: 2,
            body: [],
            edits: {},
            blanks: {},
            passages: [],
            considerationHistory: [],
            statusHistory: [
              {
                id: "1",
                status: "recommended",
                by: "S-voter",
                boundRev: 1,
                wording: {
                  boundRev: 1,
                  baseShas: { bylaws: oldSha },
                  blanks: {},
                  edits: { bylaws: { baseSha: oldSha, edits: [[0, 1, ["Forty days."]]] } },
                },
              },
            ],
          },
        ],
      },
    });
    await setDocument(t.db, "birthday-party", "bylaws", "Unrelated live text");
    await t.db
      .prepare("UPDATE instance_settings SET organization_json = ?")
      .bind(JSON.stringify({ name: "Renamed organization" }))
      .run();
    await setVisibility("redacted");
    const res = (await handleRead(edition(), deps()))!;
    expect(res.status).toBe(200);
    const raw = await res.text();
    expect(JSON.parse(raw)).toMatchObject({
      v: 2,
      organization: "Original organization",
      committee: "Bylaws Committee",
      date: "2026-11-14",
      package: ["2"],
      documents: [{ title: "Bylaws" }],
      baseTexts: { [oldSha]: old, [currentSha]: current },
    });
    expect(Object.keys(JSON.parse(raw).baseTexts)).toHaveLength(2);
    expect(raw).toContain("Published prose");
    for (const name of ["S-publisher", "S-author", "S-voter", "Unrelated live text", "Renamed organization"])
      expect(raw).not.toContain(name);
  });

  it("answers 404 for an edition or set that does not exist, and for a malformed name, privately", async () => {
    await seedNames();
    await setVisibility("public");
    for (const path of [
      "/api/editions/birthday-party/nope",
      "/api/editions/nope/draft-1",
      "/api/editions/birthday-party/..%2Fx",
      "/api/editions/BIRTHDAY-PARTY/draft-1",
      "/api/editions/birthday-party",
      "/api/editions/birthday-party/draft-1/extra",
      "/api/editions/",
    ]) {
      const res = (await handleRead(get(path), deps()))!;
      expect(res.status, path).toBe(404);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
  });

  it("answers 503, without the stored text, when the frozen record cannot be read", async () => {
    await seedNames();
    await setVisibility("public");
    const wellFormed = (v: number) =>
      JSON.stringify({ ...frozenV2({ v }), package: [], composite: { included: false, reason: "None" }, proposals: [] });
    // Text that is not JSON never reaches the column: `json_valid(snapshot_json)` refuses it (schema.test.ts).
    for (const raw of [JSON.stringify({ v: 1, S: "S-frozen-name" }), wellFormed(1), wellFormed(3)]) {
      await t.db.prepare("UPDATE editions SET snapshot_json = ?").bind(raw).run();
      const res = (await handleRead(edition(), deps()))!;
      expect(res.status).toBe(503);
      expect(await res.text()).not.toContain("S-frozen-name");
    }
  });

  it("is refused to anyone but a member, and 405 for other methods", async () => {
    await seedNames();
    expect((await handleRead(edition("birthday-party", "draft-1", ME, { method: "POST" }), deps()))?.status).toBe(405);
  });
});

describe("GET /api/proposal-wording (SPEC §5)", () => {
  const url = (q: string) => `/api/proposal-wording?${q}`;
  const twoRevisions = async () => {
    await addSet(t.db);
    await setDocument(t.db, "birthday-party", "bylaws", "# Bylaws\n\nOne.\n");
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: "# Bylaws\n\nTwo.\n" } });
    await addProposal(t.db, { id: "A", number: 1, rev: 2, changes: { bylaws: "# Bylaws\n\nThree.\n" } });
  };
  it("returns the two filed revisions' changes and blanks in order", async () => {
    await twoRevisions();
    await setVisibility("public");
    const res = (await handleRead(get(url("set=birthday-party&number=1&from=1&to=2")), deps()))!;
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-cache");
    const body = (await res.json()) as Array<{ revision: number; changes: Array<{ docId: string; text: string }>; blanks: unknown }>;
    expect(body.map((r) => r.revision)).toEqual([1, 2]);
    expect(body[0]!.changes[0]).toMatchObject({ docId: "bylaws", text: "# Bylaws\n\nTwo.\n" });
    expect(body[1]!.changes[0]).toMatchObject({ docId: "bylaws", text: "# Bylaws\n\nThree.\n" });
    expect(body[0]!.blanks).toEqual({});
  });
  it("carries the adopted text a revision was written on once another has replaced it, and not today's", async () => {
    await twoRevisions();
    await setVisibility("public");
    const read = async () =>
      (await (await handleRead(get(url("set=birthday-party&number=1&from=1&to=2")), deps()))!.json()) as Array<{
        changes: Array<{ baseSha: string; base?: string }>;
      }>;
    expect((await read()).flatMap((x) => x.changes).some((c) => "base" in c)).toBe(false);
    const first = (await read())[0]!.changes[0]!.baseSha;
    await setDocument(t.db, "birthday-party", "bylaws", "# Bylaws\n\nOne, newly adopted.\n");
    const after = await read();
    expect(after).toHaveLength(2);
    expect(after.map((x) => x.changes[0])).toEqual([
      expect.objectContaining({ baseSha: first, base: "# Bylaws\n\nOne.\n" }),
      expect.objectContaining({ baseSha: first, base: "# Bylaws\n\nOne.\n" }),
    ]);
  });
  it("answers an open instance's repeats, an absent revision included, from the edge cache until the record changes", async () => {
    await twoRevisions();
    await setVisibility("public");
    const c = keepingStatus();
    let reads = 0;
    const db: D1 = { prepare: (sql) => (sql.includes("proposal_revisions") && reads++, t.db.prepare(sql)), batch: (s) => t.db.batch(s) };
    const ask = async (q: string) => {
      const res = (await handleRead(get(url(q)), deps({ db, cache: c })))!;
      return [res.status, await res.text()];
    };
    for (const q of [
      "set=birthday-party&number=1&from=1&to=2",
      "set=birthday-party&number=1&from=1&to=3",
      "revisions=1&set=birthday-party&number=1",
      "revisions=1&set=birthday-party&number=9",
    ]) {
      reads = 0;
      const first = await ask(q);
      expect([await ask(q), await ask(`${q}&x=1`), reads], q).toEqual([first, first, 1]);
    }
    reads = 0;
    await t.db.prepare("UPDATE instance_settings SET data_version = data_version + 1").run();
    await ask("set=birthday-party&number=1&from=1&to=2");
    expect(reads).toBe(1);
  });
  it("stores nothing of a private instance, and no name of a redacted one", async () => {
    await twoRevisions();
    await t.db.prepare("UPDATE proposal_revisions SET editor_name = 'Edie Editor'").run();
    await join();
    const c = fakeCache();
    const both = ["set=birthday-party&number=1&from=1&to=2", "revisions=1&set=birthday-party&number=1"];
    await setVisibility("private");
    for (const q of both) expectPrivate((await handleRead(get(url(q), ME), deps({ cache: c.cache })))!);
    expect(c.log).toEqual({ matches: 0, puts: 0 });
    await setVisibility("redacted");
    for (const q of both) await handleRead(get(url(q), ME), deps({ cache: c.cache }));
    expect(c.store.size).toBe(2);
    for (const { body } of c.store.values()) expect(body).not.toContain("Edie Editor");
  });
  it("refuses a malformed question with 400 and a revision the proposal never had with 404", async () => {
    await twoRevisions();
    await setVisibility("public");
    for (const q of [
      "set=birthday-party&number=1&from=2&to=1",
      "set=birthday-party&number=1&from=1&to=1",
      "set=birthday-party&number=0&from=1&to=2",
      "set=birthday-party&number=x&from=1&to=2",
      "set=birthday-party&number=1&from=1.5&to=2",
      "set=BIRTHDAY-PARTY!&number=1&from=1&to=2",
      "number=1&from=1&to=2",
    ]) {
      expect((await handleRead(get(url(q)), deps()))!.status, q).toBe(400);
    }
    for (const q of [
      "set=birthday-party&number=1&from=1&to=3",
      "set=birthday-party&number=9&from=1&to=2",
      "set=nope&number=1&from=1&to=2",
    ]) {
      expect((await handleRead(get(url(q)), deps()))!.status, q).toBe(404);
    }
  });
  it("is open on a redacted instance, and needs a listed member on a private one", async () => {
    await twoRevisions();
    const q = url("set=birthday-party&number=1&from=1&to=2");
    await setVisibility("redacted");
    expect((await handleRead(get(q), deps()))!.status).toBe(200);
    await setVisibility("private");
    expect((await handleRead(get(q), deps()))!.status).toBe(401);
    expect((await handleRead(get(q, ME), deps()))!.status).toBe(403);
    await join();
    expect((await handleRead(get(q, ME), deps()))!.status).toBe(200);
  });
  it("answers 503, without the SQL, when the record cannot be read", async () => {
    await twoRevisions();
    await setVisibility("public");
    const broken: D1 = {
      prepare: (sql) => {
        if (sql.includes("proposal_revisions")) throw new Error("secret-sql wording");
        return t.db.prepare(sql);
      },
      batch: (s) => t.db.batch(s),
    };
    const res = (await handleRead(get(url("set=birthday-party&number=1&from=1&to=2")), deps({ db: broken })))!;
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("secret-sql");
  });
});

describe("GET /api/proposal-wording?revisions=1 (SPEC §5)", () => {
  const q = "/api/proposal-wording?revisions=1&set=birthday-party&number=1";
  const seed = async () => {
    await addSet(t.db);
    await setDocument(t.db, "birthday-party", "bylaws", "# Bylaws\n\nOne.\n");
    await addProposal(t.db, { id: "A", number: 1, editor: "Draft Dana", changes: { bylaws: "# Bylaws\n\nTwo.\n" } });
    await addProposal(t.db, { id: "A", number: 1, rev: 2, editor: "Edie Editor", changes: { bylaws: "# Bylaws\n\nThree.\n" } });
    await addProposal(t.db, { id: "A", number: 1, rev: 3, editor: "Edie Editor", changes: { bylaws: "# Bylaws\n\nThree.\n" } }); // explanation only
    await addProposal(t.db, { id: "A", number: 1, rev: 4, editor: "Edie Editor", changes: { bylaws: "# Bylaws\n\nFour.\n" } });
    await t.db.prepare("UPDATE proposals SET filed_rev = 2 WHERE id = 'A'").run();
  };
  it("lists every revision from filing on, never the draft ones", async () => {
    await seed();
    await setVisibility("public");
    const res = (await handleRead(get(q), deps()))!;
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-cache");
    const body = (await res.json()) as Array<{ rev: number; by: string }>;
    expect(body.map((r) => r.rev)).toEqual([2, 3, 4]);
    expect(body.map((r) => (r as { same?: true }).same)).toEqual([undefined, true, undefined]);
    expect(JSON.stringify(body)).not.toContain("Draft Dana");
    // A revision above the current one is not part of what readers see.
    await t.db.prepare("UPDATE proposals SET current_rev = 3 WHERE id = 'A'").run();
    expect(((await (await handleRead(get(q), deps()))!.json()) as Array<{ rev: number }>).map((r) => r.rev)).toEqual([2, 3]);
  });
  it("lists an Update from filing on as its own row, and none from before filing", async () => {
    await seed();
    await setVisibility("public");
    await addProposal(t.db, { id: "A", number: 1, rev: 5, changes: { bylaws: "# Bylaws\n\nFour.\n" }, baseShas: { bylaws: "newer" } });
    await t.db.prepare("UPDATE proposal_revisions SET reason = 'rebase' WHERE rev IN (1, 5)").run();
    const body = (await (await handleRead(get(q), deps()))!.json()) as Array<{ rev: number; reason: string }>;
    expect(body.map((r) => [r.rev, r.reason])).toEqual([
      [2, "edit"],
      [3, "edit"],
      [4, "edit"],
      [5, "rebase"],
    ]);
  });
  it("gives the title before a new one, and none from before filing", async () => {
    await seed();
    await setVisibility("public");
    await t.db.prepare("UPDATE proposal_revisions SET title = 'Draft title' WHERE rev = 1").run();
    await t.db.prepare("UPDATE proposal_revisions SET title = 'Newer' WHERE rev = 4").run();
    const text = await (await handleRead(get(q), deps()))!.text();
    const filed = (await t.db.prepare("SELECT title FROM proposal_revisions WHERE rev = 3").first<{ title: string }>())!.title;
    expect((JSON.parse(text) as Array<{ was?: string }>).map((r) => r.was)).toEqual([undefined, undefined, filed]);
    expect(text).not.toContain("Draft title");
  });
  it("names no one to an anonymous reader of a redacted instance, and needs a listed member on a private one", async () => {
    await seed();
    await setVisibility("redacted");
    const anon = (await (await handleRead(get(q), deps()))!.json()) as Array<{ by: string }>;
    expect(new Set(anon.map((r) => r.by))).toEqual(new Set(["Committee member"]));
    await setVisibility("private");
    expect((await handleRead(get(q), deps()))!.status).toBe(401);
    await join();
    const member = (await (await handleRead(get(q, ME), deps()))!.json()) as Array<{ by: string }>;
    expect(new Set(member.map((r) => r.by))).toEqual(new Set(["Edie Editor"]));
  });
  it("refuses a malformed question with 400 and an unknown proposal with 404", async () => {
    await seed();
    await setVisibility("public");
    for (const bad of ["set=birthday-party&number=0", "set=birthday-party&number=x", "number=1"])
      expect((await handleRead(get(`/api/proposal-wording?revisions=1&${bad}`), deps()))!.status, bad).toBe(400);
    expect((await handleRead(get("/api/proposal-wording?revisions=1&set=birthday-party&number=9"), deps()))!.status).toBe(404);
  });
});

describe("gate", () => {
  it("lets anyone through where the instance is open for that path", async () => {
    await setVisibility("public");
    expect(await gate(get("/api/snapshot"), deps(), ["public"])).toMatchObject({ open: true, visibility: "public", dataVersion: 1 });
  });
  it("does not open a redacted instance when only public is listed as open", async () => {
    await setVisibility("redacted");
    expect(await statusOf(gate(get("/api/snapshot"), deps(), ["public"]))).toBe(401);
  });
  it("requires membership everywhere else", async () => {
    expect(await statusOf(gate(get("/api/snapshot"), deps(), ["public"]))).toBe(401);
    expect(await statusOf(gate(get("/api/snapshot", ME), deps(), ["public"]))).toBe(403);
    await join();
    expect(await gate(get("/api/snapshot", ME), deps(), ["public"])).toMatchObject({ open: false, visibility: "private" });
  });
});

describe("GET /api/whoami, /api/session and /api/login (SPEC §8, §10)", () => {
  it("whoami names the verified caller, even one who is not on the list, and only privately", async () => {
    const res = await handleRead(get("/api/whoami", ME), deps());
    expect(res?.status).toBe(200);
    expect(await body(res!)).toEqual({ email: ME });
    expectPrivate(res!);
  });

  it("whoami, session and login refuse an unverified caller with the sign-in's own refusal, privately", async () => {
    for (const path of ["/api/whoami", "/api/session", "/api/login"]) {
      const res = await handleRead(get(path), deps());
      expect(res?.status, path).toBe(401);
      expectPrivate(res!);
    }
  });

  it("whoami, session and login work on every visibility, because the sign-in is what they are for", async () => {
    await join();
    for (const v of ["private", "redacted", "public"]) {
      await setVisibility(v);
      for (const path of ["/api/whoami", "/api/session"])
        expect((await handleRead(get(path, ME), deps()))?.status, `${v} ${path}`).toBe(200);
      expect((await handleRead(get("/api/login", ME), deps()))?.status, `${v} login`).toBe(303);
    }
  });

  it("session returns the member's name, admin flag and roles by fingerprint", async () => {
    await addSet(t.db, "birthday-party");
    await addSet(t.db, "other");
    await addMember(t.db, {
      fingerprint: await fingerprint(ME, KEY),
      name: "Pat Chair",
      admin: true,
      roles: { "birthday-party": "chair", other: "alternate" },
    });
    const res = await handleRead(get("/api/session", ME), deps());
    expect(res?.status).toBe(200);
    expect(await body(res!)).toEqual({
      name: "Pat Chair",
      admin: true,
      roles: { "birthday-party": "chair", other: "alternate" },
      activityOwner: await sha256Hex("activity:" + (await fingerprint(ME, KEY))),
    });
    const other = "other@example.org";
    await addMember(t.db, { fingerprint: await fingerprint(other, KEY), name: "Pat Chair" });
    const sameName = (await handleRead(get("/api/session", other), deps()))!;
    expect((await body(sameName))["activityOwner"]).toBe(await sha256Hex("activity:" + (await fingerprint(other, KEY))));
    expectPrivate(res!);
  });

  it("session says admin false and no roles for a plain member", async () => {
    await join();
    expect(await body((await handleRead(get("/api/session", ME), deps()))!)).toEqual({
      name: "Pat Member",
      admin: false,
      roles: {},
      activityOwner: await sha256Hex("activity:" + (await fingerprint(ME, KEY))),
    });
  });

  it("session refuses a caller who is not on the list, and reads the list fresh each time", async () => {
    const before = await handleRead(get("/api/session", ME), deps());
    expect(before?.status).toBe(403);
    // Their own storage key, so this browser can show them their unsent wording, and nothing else.
    expect(await body(before!)).toEqual({
      error: "not-on-list",
      activityOwner: await sha256Hex("activity:" + (await fingerprint(ME, KEY))),
    });
    expectPrivate(before!);
    await join();
    expect((await handleRead(get("/api/session", ME), deps()))?.status).toBe(200);
    await t.db.prepare("DELETE FROM members").run();
    expect((await handleRead(get("/api/session", ME), deps()))?.status).toBe(403);
  });

  it("session never hands out a stored name that could break rendering", async () => {
    await t.db
      .prepare("INSERT INTO members (fingerprint, name, created_at) VALUES (?, ?, ?)")
      .bind(await fingerprint(ME, KEY), "<b>Pat</b>", now)
      .run();
    const res = await handleRead(get("/api/session", ME), deps());
    expect(res?.status).toBe(500);
    expect(await body(res!)).toEqual({ error: "bad-member-name" });
  });

  it("session answers 500 not-configured without a fingerprint key, and 503 with no SQL when D1 fails", async () => {
    const noKey = await handleRead(get("/api/session", ME), deps({ fingerprint: () => Promise.reject(new Error("no key")) }));
    expect(noKey?.status).toBe(500);
    expect(await body(noKey!)).toEqual({ error: "not-configured" });
    const down = await handleRead(get("/api/session", ME), deps({ db: failing("batch") }));
    expect(down?.status).toBe(503);
    expectPrivate(down!);
    const text = await down!.text();
    expect(text).not.toContain("secret-sql");
    expect(text).toBe(JSON.stringify({ error: "unavailable" }));
  });

  it("login sends a verified caller back to the app with a 303, privately, whether or not they are on the list, for GET and HEAD", async () => {
    for (const listed of [false, true]) {
      if (listed) await join();
      for (const method of ["GET", "HEAD"]) {
        const res = await handleRead(get("/api/login", ME, { method }), deps());
        expect(res?.status, `${method} listed=${listed}`).toBe(303);
        expect(res?.headers.get("location")).toBe("/");
        expect(res?.headers.get("cache-control")).toBe("private, no-store");
      }
    }
  });

  it("verifies the caller before it looks at anything else: an unverified caller with no fingerprint key is refused 401, not 500", async () => {
    const res = await handleRead(get("/api/session"), deps({ fingerprint: () => Promise.reject(new Error("no key")) }));
    expect(res?.status).toBe(401);
  });

  it("answers GET and HEAD only, naming what it allows", async () => {
    for (const path of ["/api/whoami", "/api/session", "/api/login"]) {
      const res = await handleRead(get(path, ME, { method: "POST" }), deps());
      expect(res?.status, path).toBe(405);
      expect(res?.headers.get("allow")).toBe("GET, HEAD");
    }
    const head = (await handleRead(get("/api/whoami", ME, { method: "HEAD" }), deps()))!;
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    expectPrivate(head);
  });

  it("never lets a stored copy of the answer be replayed to someone else: no ETag, no public caching", async () => {
    await join();
    for (const path of ["/api/whoami", "/api/session", "/api/login"]) {
      const res = (await handleRead(get(path, ME), deps()))!;
      expect(res.headers.get("etag"), path).toBeNull();
      expect(res.headers.get("cache-control"), path).toBe("private, no-store");
    }
  });
});
