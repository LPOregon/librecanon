// The deployed Worker's read boundary, end to end: a real Access-style JWT, a real local D1 (SPEC §7, §10).
import { sha256Hex } from "../core/hash";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fingerprint } from "../core/members";
import { addMember, addProposal, addSet, setDocument } from "./seedD1";
import worker, { createWorker } from "./index";
import { ENGINE_VERSION } from "../core/snapshot";
import { openTestDb, type TestDb } from "./testdb";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const issuer = "https://index-test.cloudflareaccess.com";
const audience = "test-audience";
const key = "fingerprint-key";
const now = "2026-11-17T00:00:00Z";
const b64 = (s: string | Uint8Array) =>
  btoa(typeof s === "string" ? s : String.fromCharCode(...s))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

let t: TestDb;
let signing: CryptoKey;
let jwk: JsonWebKey;
const assets = vi.fn<(request: Request) => Promise<Response>>();
const certs = vi.fn<() => Promise<Response>>();

const env = (over: Record<string, unknown> = {}) => ({
  DB: t.db,
  TEAM_DOMAIN: issuer,
  POLICY_AUD: audience,
  FINGERPRINT_KEY: key,
  ASSETS: { fetch: assets },
  ...over,
});
const sign = async (claims: Record<string, unknown> = {}, privateKey = signing, kid = "test") => {
  const exp = Math.floor(Date.now() / 1000) + 600;
  const body = `${b64(JSON.stringify({ alg: "RS256", kid }))}.${b64(JSON.stringify({ iss: issuer, aud: [audience], exp, email: "member@example.org", sub: "member", ...claims }))}`;
  return `${body}.${b64(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(body))))}`;
};
const request = (path: string, token?: string, init: RequestInit = {}) =>
  new Request(`https://example.org${path}`, {
    ...init,
    headers: { ...(token ? { "cf-access-jwt-assertion": token } : {}), ...(init.headers ?? {}) },
  });
const join = async (email = "member@example.org") =>
  t.db
    .prepare("INSERT INTO members (fingerprint, name, created_at) VALUES (?, 'Pat Member', ?)")
    .bind(await fingerprint(email, key), now)
    .run();
const setVisibility = (v: string) => t.db.prepare("UPDATE instance_settings SET visibility = ?").bind(v).run();

beforeAll(async () => {
  t = await openTestDb();
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  signing = pair.privateKey;
  jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "test" } as JsonWebKey;
  vi.stubGlobal("fetch", certs);
});
afterAll(() => t.dispose());
beforeEach(async () => {
  await t.reset();
  certs.mockReset().mockImplementation(async () => Response.json({ keys: [jwk] }));
  assets.mockReset().mockImplementation(async (req) =>
    req.headers.has("if-none-match")
      ? new Response(null, { status: 304, headers: { etag: '"v1"', "cache-control": "public" } })
      : new Response(req.method === "HEAD" ? null : "record", {
          status: 200,
          headers: { etag: '"v1"', "content-type": "application/json", "cache-control": "public", "cdn-cache-control": "max-age=999" },
        }),
  );
});

describe("/api/snapshot behind the sign-in", () => {
  it("refuses missing, forged, expired and wrong-audience tokens, privately and without naming anyone", async () => {
    await join();
    const other = await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    );
    for (const token of [undefined, await sign({}, other.privateKey), await sign({ exp: 1 }), await sign({ aud: ["wrong"] })]) {
      const res = await worker.fetch(request("/api/snapshot", token), env());
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(await res.text()).not.toContain("member@example.org");
    }
    expect(assets).not.toHaveBeenCalled();
  });

  it("serves a member the snapshot and refuses a nonmember", async () => {
    await join();
    const ok = await worker.fetch(request("/api/snapshot", await sign()), env());
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("private, no-store");
    expect(JSON.parse(await ok.text())).toMatchObject({ visibility: "private", revision: 1, sets: [] });
    expect((await worker.fetch(request("/api/snapshot", await sign({ email: "other@example.org" })), env())).status).toBe(403);
    expect(assets).not.toHaveBeenCalled();
  });

  it("reads membership fresh on every request", async () => {
    await join();
    const token = await sign();
    expect((await worker.fetch(request("/api/version", token), env())).status).toBe(200);
    await t.db.prepare("DELETE FROM members").run();
    expect((await worker.fetch(request("/api/version", token), env())).status).toBe(403);
  });

  it.each([["TEAM_DOMAIN"], ["POLICY_AUD"], ["FINGERPRINT_KEY"]])("refuses everything when %s is not configured", async (name) => {
    await join();
    const res = await worker.fetch(request("/api/snapshot", await sign()), env({ [name]: undefined }));
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("refuses with 503 when the signing keys cannot be fetched", async () => {
    await join();
    certs.mockRejectedValue(new Error("network"));
    // A fresh isolate has no cached keys; use a team domain this test file has not used.
    const res = await worker.fetch(
      request("/api/snapshot", await sign({ iss: "https://other.cloudflareaccess.com" })),
      env({ TEAM_DOMAIN: "https://other.cloudflareaccess.com" }),
    );
    expect(res.status).toBe(503);
  });

  it("refuses with 503, and no SQL, when D1 is unavailable", async () => {
    await join();
    const broken = {
      prepare: () => {
        throw new Error("secret-sql");
      },
      batch: () => Promise.reject(new Error("secret-sql")),
    };
    const res = await worker.fetch(request("/api/snapshot", await sign()), env({ DB: broken }));
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("secret-sql");
  });
});

describe("static files", () => {
  it("never serve /data/*: a fixture left in dist/ is answered 404, signed in or not, and assets are never asked", async () => {
    for (const token of [undefined, await sign()]) {
      const res = await worker.fetch(request("/data/snapshot.json", token), env());
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "not-found" });
    }
    expect(assets).not.toHaveBeenCalled();
    expect((await worker.fetch(request("/index.html"), env())).status).toBe(200);
  });
});

describe("framing", () => {
  it("every Worker response, refused, served, written or passed to assets, forbids framing and keeps its own headers", async () => {
    await join();
    const token = await sign();
    const etag = (await worker.fetch(request("/api/snapshot", token), env())).headers.get("etag")!;
    const unchanged = await worker.fetch(request("/api/snapshot", token, { headers: { "if-none-match": etag } }), env());
    expect(unchanged.status).toBe(304);
    expect(unchanged.body).toBeNull();
    const responses = [
      unchanged,
      await worker.fetch(request("/api/snapshot"), env()),
      await worker.fetch(request("/api/snapshot", token), env()),
      await worker.fetch(request("/api/nowhere", token), env()),
      await worker.fetch(request("/api/comment", token, { method: "POST", body: "{}" }), env()),
      await worker.fetch(request("/data/snapshot.json"), env()),
      await worker.fetch(request("/index.html"), env()),
    ];
    for (const res of responses) {
      expect(res.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
      expect(res.headers.get("x-frame-options")).toBe("DENY");
    }
    expect(responses[1]!.headers.get("cache-control")).toBe("private, no-store");
    expect(responses.at(-1)!.headers.get("etag")).toBe('"v1"');
    expect(await responses.at(-1)!.text()).toBe("record");
  });

  it("answers of the API say they are for this site only; static files say nothing of it", async () => {
    await join();
    const policy = async (path: string, token?: string) =>
      (await worker.fetch(request(path, token), env())).headers.get("cross-origin-resource-policy");
    const token = await sign();
    for (const path of ["/api/snapshot", "/api/version", "/api/health", "/api/nowhere"]) {
      expect(await policy(path, token), path).toBe("same-origin");
      expect(await policy(path), path).toBe("same-origin");
    }
    expect(await policy("/index.html")).toBeNull();
  });

  it("the page's own policy names where forms may go and allows no base address", () => {
    const csp = /Content-Security-Policy" content="([^"]*)"/.exec(readFileSync(resolve(import.meta.dirname, "../index.html"), "utf8"))![1];
    expect(csp).toBe(
      "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; base-uri 'none'; form-action 'self'",
    );
  });

  it("static files, which never reach the Worker, get the same from public/_headers", () => {
    const rules = readFileSync(resolve(import.meta.dirname, "../public/_headers"), "utf8");
    expect(rules).toMatch(/^\/\*\r?$/m);
    expect(rules).toMatch(/^ {2}Content-Security-Policy: frame-ancestors 'none'\r?$/m);
    expect(rules).toMatch(/^ {2}X-Frame-Options: DENY\r?$/m);
  });

  it("the worker that reads a PDF may load and reach nothing", () => {
    const rules = readFileSync(resolve(import.meta.dirname, "../public/_headers"), "utf8");
    expect(rules).toMatch(/^\/assets\/pdfWorker-\*\r?\n {2}Content-Security-Policy: default-src 'none'\r?$/m);
  });
});

describe("a removed person", () => {
  it("is refused everywhere a member is let in, on every visibility and every host", async () => {
    await addSet(t.db);
    await setDocument(t.db, "birthday-party", "bylaws", "# Bylaws\n\nOne.\n");
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: "# Bylaws\n\nTwo.\n" } });
    await addMember(t.db, {
      fingerprint: await fingerprint("member@example.org", key),
      name: "Pat Member",
      roles: { "birthday-party": "member" },
    });
    await t.db
      .prepare("DELETE FROM members WHERE fingerprint = ?")
      .bind(await fingerprint("member@example.org", key))
      .run(); // removed through the tables
    const token = await sign();
    const committee = [
      "/api/session",
      "/api/members?set=birthday-party",
      "/api/passage-ideas?set=birthday-party&doc=bylaws",
      "/api/passage-ideas/activity?set=birthday-party&numbers=1",
      "/api/report-rationales?set=birthday-party&number=1",
      "/api/review?set=birthday-party&number=1",
      "/api/admin/review",
    ];
    for (const host of ["https://librecanon-x.workers.dev", "https://bylaws.example.org"]) {
      for (const visibility of ["private", "public", "redacted"]) {
        await setVisibility(visibility);
        const at = (path: string, init: RequestInit = {}, withToken = true) =>
          worker.fetch(
            new Request(`${host}${path}`, {
              ...init,
              headers: { ...(withToken ? { "cf-access-jwt-assertion": token } : {}), ...(init.headers ?? {}) },
            }),
            env(),
          );
        for (const path of committee) expect([visibility, host, path, (await at(path)).status]).toEqual([visibility, host, path, 403]);
        const write = await at("/api/comment", {
          method: "POST",
          headers: { "content-type": "application/json", origin: host },
          body: JSON.stringify({ set: "birthday-party", number: 1, body: "hi" }),
        });
        expect([visibility, host, "write", write.status]).toEqual([visibility, host, "write", 403]);
        const snapshot = await at("/api/snapshot");
        if (visibility === "private") expect([host, snapshot.status]).toEqual([host, 403]);
        else {
          const body = async (r: Response) => ({ ...((await r.json()) as Record<string, unknown>), generatedAt: "" }); // the build time differs
          expect([visibility, host, snapshot.status, await body(snapshot)]).toEqual([
            visibility,
            host,
            200,
            await body(await at("/api/snapshot", {}, false)),
          ]);
        }
      }
    }
  });
});

describe("open instances", () => {
  it("serve anonymous reads, without touching the sign-in keys, through the platform edge cache", async () => {
    await setVisibility("public");
    const store = new Map<string, string>();
    const cache = {
      match: vi.fn(async (k: string) => (store.has(k) ? new Response(store.get(k)) : undefined)),
      put: vi.fn(async (k: string, r: Response) => void store.set(k, await r.text())),
    };
    vi.stubGlobal("caches", { default: cache });
    try {
      const a = await worker.fetch(request("/api/snapshot"), env());
      const b = await worker.fetch(request("/api/snapshot"), env());
      expect(a.status).toBe(200);
      expect(a.headers.get("cache-control")).toBe("no-cache");
      expect(await b.text()).toBe(await a.text());
      expect(cache.put).toHaveBeenCalledTimes(1);
      expect(cache.match).toHaveBeenCalledTimes(2);
      expect(certs).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(globalThis, "caches");
    }
  });

  it("route editions to the read path, not a removed route", async () => {
    await setVisibility("public");
    const res = await worker.fetch(request("/api/editions/birthday-party/nope"), env());
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not-found" });
    await setVisibility("private");
    expect((await worker.fetch(request("/api/editions/birthday-party/nope"), env())).status).toBe(401);
  });
});

describe("writes behind the sign-in", () => {
  const seed = async () => {
    await addSet(t.db);
    await setDocument(t.db, "birthday-party", "bylaws", "# Bylaws\n\nOne.\n");
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: "# Bylaws\n\nTwo.\n" } });
    await addMember(t.db, { fingerprint: await fingerprint("member@example.org", key), roles: { "birthday-party": "member" } });
  };
  const comment = async (token?: string, init: { origin?: string } = {}) =>
    worker.fetch(
      request("/api/comment", token, {
        method: "POST",
        headers: { "content-type": "application/json", origin: init.origin ?? "https://example.org" },
        body: JSON.stringify({ set: "birthday-party", number: 1, body: "Hello" }),
      }),
      env(),
    );

  it("records a comment from a member, in D1, under their roster name", async () => {
    await seed();
    const res = await comment(await sign());
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ ok: true, dataVersion: 2 });
    expect(await t.db.prepare("SELECT author_name, body FROM comments").first()).toEqual({ author_name: "Pat Member", body: "Hello" });
  });

  it("refuses without a valid token, from another origin, and from someone not on the list, writing nothing", async () => {
    await seed();
    expect((await comment()).status).toBe(401);
    expect((await comment(await sign({ aud: ["wrong"] }))).status).toBe(401);
    expect((await comment(await sign(), { origin: "https://evil.example" })).status).toBe(403);
    expect((await comment(await sign({ email: "other@example.org" }))).status).toBe(403);
    expect(await t.db.prepare("SELECT count(*) AS n FROM comments").first()).toEqual({ n: 0 });
  });

  it("applies the write limit binding when the instance has one", async () => {
    await seed();
    const limit = vi.fn(async () => ({ success: false }));
    const res = await worker.fetch(
      request("/api/comment", await sign(), {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://example.org" },
        body: JSON.stringify({ set: "birthday-party", number: 1, body: "Hello" }),
      }),
      env({ WRITE_LIMIT: { limit } }),
    );
    expect(res.status).toBe(429);
    expect(limit).toHaveBeenCalledWith({ key: await fingerprint("member@example.org", key) });
  });
});

describe("sign-in routes", () => {
  it("answer from D1 through the real Access check, never from GitHub", async () => {
    await join();
    const token = await sign();
    expect((await worker.fetch(request("/api/whoami", token), env())).status).toBe(200);
    const session = await worker.fetch(request("/api/session", token), env());
    expect(await session.json()).toEqual({
      name: "Pat Member",
      admin: false,
      roles: {},
      activityOwner: await sha256Hex("activity:" + (await fingerprint("member@example.org", key))),
    });
    const login = await worker.fetch(request("/api/login", token), env());
    expect(login.status).toBe(303);
    expect(login.headers.get("location")).toBe("/");
    expect((await worker.fetch(request("/api/session"), env())).status).toBe(401);
  });

  it("refuse a missing or forged token with the validator's own code, privately, on all three", async () => {
    for (const path of ["/api/whoami", "/api/session", "/api/login"]) {
      for (const token of [undefined, "x.y.z"]) {
        const res = await worker.fetch(request(path, token), env());
        expect(res.status, `${path} ${token}`).toBe(401);
        expect(res.headers.get("cache-control")).toBe("private, no-store");
        expect(await res.json()).toEqual({ error: token ? "malformed" : "missing" });
      }
    }
  });

  it("refuse a write route's bad token the same way, privately", async () => {
    const res = await worker.fetch(
      request("/api/comment", "x.y.z", {
        method: "POST",
        headers: { origin: "https://example.org", "content-type": "application/json" },
        body: "{}",
      }),
      env(),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("content-type")).toContain("application/json");
  });
});

describe("unknown api paths", () => {
  it("are a plain 404, with nothing left of the GitHub broker behind them", async () => {
    const res = await worker.fetch(request("/api/proposal/1", await sign()), env());
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not-found" });
  });
});

describe("GET /api/health (the updater's check, SPEC §15 Engine updates)", () => {
  const ids = ["base-test", "0001-first"];
  const checked = createWorker(undefined, ids);
  const stepsDone = (...done: string[]) =>
    t.db.batch(done.map((id) => t.db.prepare("INSERT INTO schema_steps (id, applied_at) VALUES (?, ?)").bind(id, now)));
  const unhealthy = (failed: string) => ({ error: "unhealthy", failed, engine: ENGINE_VERSION });

  it("answers a private instance without a sign-in, with the engine and nothing else", async () => {
    await setVisibility("private");
    await stepsDone(...ids);
    const res = await checked.fetch(request("/api/health"), env());
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(await res.json()).toEqual({ engine: ENGINE_VERSION });
    expect(certs).not.toHaveBeenCalled();
    expect((await checked.fetch(request("/api/health", undefined, { method: "HEAD" }), env())).status).toBe(200);
  });

  it("stays healthy when the database holds a step this build does not know (the updater is rolling back to this build)", async () => {
    await stepsDone(...ids, "0002-later");
    const res = await checked.fetch(request("/api/health"), env());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ engine: ENGINE_VERSION });
  });

  it("is healthy for a build that carries no step list", async () => {
    const res = await worker.fetch(request("/api/health"), env());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ engine: ENGINE_VERSION });
  });

  it("names the failing part, never a record: a missing step, a database that throws, a site that does not answer", async () => {
    await stepsDone("base-test");
    const missing = await checked.fetch(request("/api/health"), env());
    expect(missing.status).toBe(503);
    expect(missing.headers.get("cache-control")).toBe("no-store");
    expect(await missing.json()).toEqual(unhealthy("steps"));

    await stepsDone("0001-first");
    const broken = {
      prepare: () => {
        throw new Error("secret-detail 0001-first");
      },
      batch: async () => [],
    };
    const down = await checked.fetch(request("/api/health"), env({ DB: broken }));
    expect(down.status).toBe(503);
    expect(await down.json()).toEqual(unhealthy("database"));

    assets.mockImplementation(async () => new Response("gone", { status: 404 }));
    const noSite = await checked.fetch(request("/api/health"), env());
    expect(noSite.status).toBe(503);
    expect(await noSite.json()).toEqual(unhealthy("site"));
    assets.mockImplementation(async () => {
      throw new Error("secret-detail");
    });
    const thrown = await checked.fetch(request("/api/health"), env());
    expect(await thrown.text()).toBe(JSON.stringify(unhealthy("site")));
  });

  it("answers GET and HEAD only", async () => {
    for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
      const res = await checked.fetch(request("/api/health", undefined, { method, body: "{}" }), env());
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("GET, HEAD");
    }
  });
});

describe("everything else", () => {
  it("is static: other paths go straight to assets", async () => {
    const res = await worker.fetch(request("/index.html"), env());
    expect(res.status).toBe(200);
    expect(assets).toHaveBeenCalledTimes(1);
  });
});

describe("refreshing the Access signing keys", () => {
  // The key cache is per isolate and per team domain, so each test names a domain no other test has used.
  const keyPair = () =>
    crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    );
  const slow = (body: () => Response) => async () => {
    await new Promise((resolve) => setTimeout(resolve, 20)); // long enough for every concurrent request to reach the fetch
    return body();
  };
  const asMember = async (domain: string, privateKey = signing, kid = "test") =>
    worker.fetch(request("/api/version", await sign({ iss: domain }, privateKey, kid)), env({ TEAM_DOMAIN: domain }));

  it("fetches the keys once for requests that arrive together on a cold isolate", async () => {
    await join();
    certs.mockImplementation(slow(() => Response.json({ keys: [jwk] })));
    const results = await Promise.all(Array.from({ length: 6 }, () => asMember("https://cold.cloudflareaccess.com")));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(certs).toHaveBeenCalledTimes(1);
  });

  it("fetches the keys once for requests that all carry a key id it has not seen (a rotation)", async () => {
    await join();
    const domain = "https://rotation.cloudflareaccess.com";
    expect((await asMember(domain)).status).toBe(200); // warms the cache with the old key
    const rotated = await keyPair();
    const rotatedJwk = { ...(await crypto.subtle.exportKey("jwk", rotated.publicKey)), kid: "rot" } as JsonWebKey;
    certs.mockClear().mockImplementation(slow(() => Response.json({ keys: [jwk, rotatedJwk] })));
    const results = await Promise.all(Array.from({ length: 6 }, () => asMember(domain, rotated.privateKey, "rot")));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(certs).toHaveBeenCalledTimes(1);
  });

  it("asks for the keys again at most once in a while for ids it does not know, and what it fetched then serves a member", async () => {
    await join();
    const domain = "https://unknown.cloudflareaccess.com";
    expect((await asMember(domain)).status).toBe(200);
    const rotated = await keyPair();
    const rotatedJwk = { ...(await crypto.subtle.exportKey("jwk", rotated.publicKey)), kid: "rot" } as JsonWebKey;
    certs.mockClear().mockImplementation(async () => Response.json({ keys: [jwk, rotatedJwk] }));
    for (const kid of ["a", "b", "c"]) expect((await asMember(domain, signing, kid)).status).toBe(401);
    expect(certs).toHaveBeenCalledTimes(1);
    // The keys that request brought are kept: a member signed in under the new one is let in without another fetch.
    expect((await asMember(domain, rotated.privateKey, "rot")).status).toBe(200);
    expect(certs).toHaveBeenCalledTimes(1);
    // Later an unknown id may ask again.
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31_000);
    try {
      expect((await asMember(domain, signing, "d")).status).toBe(401);
      expect((await asMember(domain, signing, "e")).status).toBe(401);
      expect(certs).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it("keeps the keys it has when asking again fails, and does not ask on every request", async () => {
    await join();
    const domain = "https://unanswered.cloudflareaccess.com";
    expect((await asMember(domain)).status).toBe(200);
    certs.mockClear().mockRejectedValue(new Error("network"));
    expect((await asMember(domain, signing, "a")).status).toBe(503);
    expect((await asMember(domain, signing, "b")).status).toBe(401);
    expect((await asMember(domain)).status).toBe(200);
    expect(certs).toHaveBeenCalledTimes(1);
  });

  it("asks again a few seconds after a fetch that failed, not half a minute", async () => {
    await join();
    const domain = "https://back-soon.cloudflareaccess.com";
    expect((await asMember(domain)).status).toBe(200);
    certs.mockClear().mockRejectedValueOnce(new Error("network"));
    expect((await asMember(domain, signing, "a")).status).toBe(503);
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 4_000);
    try {
      expect((await asMember(domain, signing, "a")).status).toBe(401);
      expect(certs).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it("lets a waiting request fetch for itself when the fetch it joined never finishes (its own request was cancelled)", async () => {
    await join();
    const domain = "https://stuck.cloudflareaccess.com";
    const real = globalThis.setTimeout;
    // The wait is five seconds in production; here it is thirty milliseconds.
    const timer = vi
      .spyOn(globalThis, "setTimeout")
      .mockImplementation(((fn: () => void, ms?: number, ...rest: unknown[]) =>
        real(fn, ms === 5_000 ? 30 : ms, ...rest)) as typeof setTimeout);
    try {
      certs.mockImplementationOnce(() => new Promise<Response>(() => undefined)); // the first request's fetch: never answered
      void asMember(domain); // owns the fetch, and is never answered either
      await vi.waitFor(() => expect(certs).toHaveBeenCalledTimes(1));
      expect((await asMember(domain)).status).toBe(200);
      expect(certs).toHaveBeenCalledTimes(2);
    } finally {
      timer.mockRestore();
    }
  });

  it("does not remember a failed fetch: every waiting request is refused with 503, and the next one tries again", async () => {
    await join();
    const domain = "https://flaky.cloudflareaccess.com";
    certs.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      throw new Error("network");
    });
    const failed = await Promise.all(Array.from({ length: 4 }, () => asMember(domain)));
    expect(failed.map((r) => r.status)).toEqual([503, 503, 503, 503]);
    expect(certs).toHaveBeenCalledTimes(1);
    certs.mockClear().mockImplementation(async () => Response.json({ keys: [jwk] }));
    expect((await asMember(domain)).status).toBe(200);
    expect(certs).toHaveBeenCalledTimes(1);
  });
});
