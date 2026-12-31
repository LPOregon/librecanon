import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { D1 } from "../worker/d1";
import { api, ApiError } from "./cloudflare";
import type { Release, SchemaStep } from "./policy";
import { answerStep, callStep, MAX_BUCKET_JOBS, run, runStep, type Deps, type Env, type Job, type Last } from "./run";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 10, 3, 0, 0);
const TOKEN = "cf-token-SECRET-0123456789";
const FEED = "https://feed.test/download/";
const CF = "https://api.cloudflare.com/client/v4/accounts/acct/workers";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

afterEach(() => vi.restoreAllMocks());

// ---- the feed: what release.mjs writes, with flat file names ----

type FeedOpts = { version?: string; base?: string; steps?: SchemaStep[]; security?: boolean; reinstall?: boolean; files?: number };

function feed(o: FeedOpts = {}) {
  const files = new Map<string, string>();
  const site: Release["site"] = {};
  for (let i = 0; i < (o.files ?? 3); i++) {
    const body = `base64-of-file-${i}`;
    const hash = sha(body + "html").slice(0, 32);
    files.set(`site-${hash}.b64`, body);
    site[`/page${i}.html`] = { hash, size: 100 + i, type: "text/html", file: `site-${hash}.b64`, sha256: sha(body) };
  }
  files.set("worker.js", "export default {app:1}");
  files.set("updater.js", "export default {updater:1}");
  const compat = { compatibility_date: "2026-11-01", compatibility_flags: [] as string[] };
  const release: Release = {
    v: 1,
    version: o.version ?? "v1.2.4",
    security: o.security ?? false,
    reinstall: o.reinstall ?? false,
    base: o.base ?? "base-1",
    steps: o.steps ?? [],
    site,
    app: {
      file: "worker.js",
      sha256: sha(files.get("worker.js")!),
      module: "index.js",
      metadata: {
        main_module: "index.js",
        ...compat,
        bindings: [{ type: "assets", name: "ASSETS" }],
        assets: { config: { run_worker_first: ["/api/*"], _headers: "/*\n  X-Test: 1\n" } },
      },
    },
    updater: {
      file: "updater.js",
      sha256: sha(files.get("updater.js")!),
      module: "index.js",
      metadata: { main_module: "index.js", ...compat, bindings: [] },
    },
  };
  files.set("release.json", JSON.stringify(release));
  return { files, release };
}

// ---- the world: a fake Cloudflare, a fake feed, a Map for KV, a fake D1 ----

type Call = {
  method: string;
  path: string;
  auth: string | null;
  json?: Record<string, any>;
  metadata?: Record<string, any>;
  module?: string;
  parts?: string[];
  types?: Record<string, string>;
};
type Dep = { id: string; engine: string };
type Health = { status: number; body: unknown };

class Db {
  applied: string[] | Error = ["base-1"];
  failBatch = false;
  failNotice = false;
  batches: { sql: string; args: unknown[] }[][] = [];
  statements: string[] = [];
  row: { notice: string | null; version: string | null } | null = null;
  writes = 0;
  /** Times an error run refreshed on a row with no notice. */
  touched: string[] = [];
  constructor(
    private events: string[],
    private tick: () => void,
  ) {}
  prepare(sql: string) {
    this.statements.push(sql);
    return this.stmt(sql, []);
  }
  private stmt(sql: string, args: unknown[]): any {
    return {
      sql,
      args,
      bind: (...a: unknown[]) => this.stmt(sql, a),
      all: async () => {
        this.tick();
        if (!sql.startsWith("SELECT id FROM schema_steps")) throw new Error("unexpected query " + sql);
        if (this.applied instanceof Error) throw this.applied;
        return { results: this.applied.map((id) => ({ id })) };
      },
      first: async () => {
        throw new Error("unexpected first() " + sql);
      },
      run: async () => {
        this.tick();
        if (this.failNotice) throw new Error("D1_ERROR: notice write failed");
        if (sql.startsWith("UPDATE update_status SET at = ? WHERE id = 1 AND notice IS NULL")) {
          if (this.row && this.row.notice === null) this.touched.push(args[0] as string);
          return {};
        }
        if (!sql.startsWith("INSERT OR REPLACE INTO update_status")) throw new Error("unexpected run() " + sql);
        this.writes++;
        this.row = { notice: args[0] as string | null, version: args[1] as string | null };
        return {};
      },
    };
  }
  async batch(stmts: { sql: string; args: unknown[] }[]) {
    if (this.failBatch) throw new Error("D1_ERROR: boom");
    this.batches.push(stmts.map((s) => ({ sql: s.sql, args: s.args })));
    this.events.push("batch:" + stmts.at(-1)!.args[0]);
    return [];
  }
}

type World = {
  files: Map<string, string>;
  feedDown: boolean;
  health: (d: Dep) => Health;
  cf?: (c: Call) => Response | null; // an override for one Cloudflare request
  buckets?: string[][];
  noCompletion: boolean;
};

type Opts = { feed?: FeedOpts; running?: string; self?: string; token?: boolean };

function harness(o: Opts = {}) {
  const f = feed(o.feed);
  const events: string[] = [];
  const calls: Call[] = [];
  const logs: string[] = [];
  const sleeps: number[] = [];
  const jobs: Job[] = [];
  // The subrequests of the parent run (what counts against its 50): everything it does outside a Step, a feed fetch as the 3 that
  // GitHub's two redirects make of it. A Step is its own invocation, so what happens inside one is not counted.
  let subs = 0;
  let inStep = false;
  const tick = (n = 1) => void (inStep || (subs += n));
  const kv = new Map<string, string>();
  const ttls = new Map<string, number | undefined>();
  vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void logs.push(a.join(" ")));

  const versions = new Map<string, Dep>([
    ["app-old", { id: "app-old", engine: o.running ?? "v1.2.3" }],
    ["upd-old", { id: "upd-old", engine: "v1.2.3" }],
  ]);
  const live = { app: versions.get("app-old")!, upd: versions.get("upd-old")! };
  const w: World = {
    files: f.files,
    feedDown: false,
    health: (d) => ({ status: 200, body: { engine: d.engine } }),
    noCompletion: false,
  };
  const hashes = () => Object.values(f.release.site).map((s) => s.hash);
  const uploaded = new Set<string>();
  let n = 0;

  const ok = (result: unknown) => Response.json({ success: true, errors: [], messages: [], result });
  const bindings = {
    app: [
      { name: "ASSETS", type: "assets" },
      { name: "DB", type: "d1" },
      { name: "WRITE_LIMIT", type: "ratelimit" },
      { name: "FINGERPRINT_KEY", type: "secret_text" },
    ],
    upd: ["STATE:kv_namespace", "APP:service", "DB:d1", "CF_ACCOUNT_ID:plain_text", "CF_DEPLOY_TOKEN:secret_text"].map((s) => {
      const [name, type] = s.split(":");
      return { name, type };
    }),
  };

  function answer(c: Call): Response {
    const m = /^\/scripts\/(app|upd)\/(.*)$/.exec(c.path);
    const script = m?.[1] as "app" | "upd" | undefined;
    const rest = m?.[2] ?? "";
    if (c.method === "GET" && script && rest === "deployments")
      return ok({
        deployments: [
          // oldest first: the newest is found by created_on, not by position
          { id: "d-old", created_on: "2026-11-01T00:00:00Z", versions: [{ version_id: "ancient-" + script, percentage: 100 }] },
          { id: "d-new", created_on: "2026-12-01T00:00:00Z", versions: [{ version_id: live[script].id, percentage: 100 }] },
        ],
      });
    if (c.method === "GET" && script && rest.startsWith("versions/"))
      return ok({ id: rest.slice(9), resources: { bindings: bindings[script] } });
    if (c.method === "POST" && script && rest === "assets-upload-session") {
      return ok({ jwt: "session-jwt", buckets: w.buckets ?? [hashes()] });
    }
    if (c.method === "POST" && c.path === "/assets/upload?base64=true") {
      if (c.auth !== "Bearer session-jwt") return Response.json({ success: false, errors: [{ code: 10000 }] }, { status: 401 });
      for (const h of c.parts ?? []) uploaded.add(h);
      const need = (w.buckets ?? [hashes()]).flat();
      return ok(need.every((h) => uploaded.has(h)) && !w.noCompletion ? { jwt: "completion-jwt" } : {});
    }
    if (c.method === "POST" && script && rest === "versions?bindings_inherit=strict") {
      const id = `ver-${++n}`;
      versions.set(id, { id, engine: c.metadata!.annotations["workers/tag"] });
      return ok({ id });
    }
    if (c.method === "POST" && script && rest === "deployments") {
      live[script] = versions.get(c.json!.versions[0].version_id)!;
      return ok({ id: "dep" });
    }
    return new Response("unexpected " + c.method + " " + c.path, { status: 404 });
  }

  const fetchFake: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith(FEED)) {
      const name = url.slice(FEED.length);
      events.push("feed:" + name);
      tick(3);
      const body = w.files.get(name);
      if (w.feedDown) return new Response("down", { status: 503 });
      return body === undefined ? new Response("none", { status: 404 }) : new Response(body);
    }
    if (!url.startsWith(CF)) throw new Error("unexpected address " + url);
    tick();
    const call: Call = { method: init?.method ?? "GET", path: url.slice(CF.length), auth: new Headers(init?.headers).get("authorization") };
    const body = init?.body;
    if (typeof body === "string") call.json = JSON.parse(body);
    if (body instanceof FormData) {
      call.parts = [...body.keys()];
      call.types = {};
      for (const [k, v] of body.entries()) if (typeof v !== "string") call.types[k] = v.type;
      const meta = body.get("metadata");
      if (meta && typeof meta !== "string") call.metadata = JSON.parse(await meta.text());
      const mod = body.get("index.js");
      if (mod && typeof mod !== "string") call.module = await mod.text();
    }
    calls.push(call);
    events.push(`${call.method} ${call.path}`);
    return w.cf?.(call) ?? answer(call);
  };

  const db = new Db(events, tick);
  const env: Env = {
    CF_ACCOUNT_ID: "acct",
    ...(o.token === false ? {} : { CF_DEPLOY_TOKEN: TOKEN }),
    APP_SCRIPT: "app",
    UPDATER_SCRIPT: "upd",
    RELEASE_URL: FEED,
    DB: db as unknown as D1,
    STATE: {
      get: async (k) => (tick(), kv.get(k) ?? null),
      put: async (k, v, opts) => void (tick(), kv.set(k, v), ttls.set(k, opts?.expirationTtl)),
      delete: async (k) => void (tick(), kv.delete(k)),
    },
    APP: {
      fetch: (async () => {
        events.push("health");
        tick();
        const h = w.health(live.app);
        return new Response(typeof h.body === "string" ? h.body : JSON.stringify(h.body), { status: h.status });
      }) as typeof fetch,
    },
  };
  const deps: Deps = { fetch: fetchFake, now: () => T0, sleep: async (ms) => void sleeps.push(ms), self: o.self ?? "v1.2.3" };
  const step = async (job: Job) => {
    jobs.push(job);
    tick();
    inStep = true;
    try {
      return await runStep(env, job, deps);
    } finally {
      inStep = false;
    }
  };

  return {
    w,
    f,
    env,
    deps,
    db,
    kv,
    ttls,
    live,
    versions,
    events,
    calls,
    logs,
    sleeps,
    jobs,
    step,
    run: () => run(env, step, deps),
    last: () => JSON.parse(kv.get("last")!) as Last,
    posts: () => calls.filter((c) => c.method === "POST"),
    cf: () => events.filter((e) => /^(GET|POST) /.test(e)),
    healthCalls: () => events.filter((e) => e === "health").length,
    subrequests: () => subs,
    keys: (prefix: string) => [...kv.keys()].filter((k) => k.startsWith(prefix)),
    seen: (days: number) => kv.set("seen:" + sha(w.files.get("release.json")!), new Date(T0 - days * DAY).toISOString()),
    // the new version answers 500; every other version answers 200 with its own engine
    badAfter: () =>
      (w.health = (d) =>
        d.id.startsWith("ver-")
          ? { status: 500, body: { error: "unhealthy", failed: "site", engine: d.engine } }
          : { status: 200, body: { engine: d.engine } }),
    // the site is down before and after
    alwaysDown: () => (w.health = (d) => ({ status: 503, body: { error: "unhealthy", failed: "database", engine: d.engine } })),
  };
}

type H = ReturnType<typeof harness>;
const step1 = { id: "0001-add-a", sql: ["CREATE TABLE a (x TEXT) STRICT"] };
const step2 = { id: "0002-fill-a", sql: ["ALTER TABLE a ADD COLUMN y TEXT", "UPDATE a SET y = 'z'"] };
const app = (h: H) => h.posts().filter((c) => c.path.startsWith("/scripts/app/"));

// ---- the decision, as the run applies it ----

describe("a run that decides nothing", () => {
  it("first sight only remembers", async () => {
    const h = harness();
    expect(await h.run()).toMatchObject({ outcome: "remembered", failures: 0, healthy: true, version: "v1.2.4" });
    expect(h.keys("seen:")).toEqual(["seen:" + sha(h.w.files.get("release.json")!)]);
    expect(h.posts()).toEqual([]);
  });

  it("waits", async () => {
    const h = harness();
    h.seen(3);
    const last = await h.run();
    expect(last.outcome).toBe("none");
    expect(last.reason).toMatch(/^waiting until /);
    expect(h.posts()).toEqual([]);
  });

  it("a changed list waits again", async () => {
    const h = harness();
    h.seen(8);
    h.w.files.set("release.json", JSON.stringify({ ...h.f.release, note: "edited after first sight" }));
    expect((await h.run()).outcome).toBe("remembered");
    expect(h.keys("seen:")).toHaveLength(2);
    expect(h.posts()).toEqual([]);
  });

  it("a run with nothing to do records healthy", async () => {
    const h = harness({ feed: { version: "v1.2.3" } });
    expect(await h.run()).toMatchObject({ outcome: "none", reason: "up to date", healthy: true, failures: 0 });
    expect(h.posts()).toEqual([]);
    expect(h.db.row).toEqual({ notice: null, version: "v1.2.3" });
  });

  it("a commit build is left alone", async () => {
    const h = harness({ running: "abc123" });
    const last = await h.run();
    expect(last).toMatchObject({ outcome: "none", healthy: true });
    expect(last.reason).toMatch(/not a release/);
    expect(h.posts()).toEqual([]);
    expect(h.keys("seen:")).toEqual([]);
  });

  it("records each run as one JSON line, and in KV", async () => {
    const h = harness();
    const last = await h.run();
    expect(h.logs).toEqual([JSON.stringify(last)]);
    expect(h.kv.get("last")).toBe(JSON.stringify(last));
    expect(last).toEqual({
      at: new Date(T0).toISOString(),
      outcome: "remembered",
      failures: 0,
      healthy: true,
      version: "v1.2.4",
      reason: "first seen",
    });
  });
});

// ---- the deploy ----

describe("a release that is due", () => {
  it("adds a variable the release declares, and keeps the instance's own value of one it already has", async () => {
    const h = harness();
    const plain = (name: string) => ({ type: "plain_text", name, text: "from the release" });
    h.f.release.app.metadata.bindings.push(plain("NEW_VAR"), plain("WRITE_LIMIT"));
    h.w.files.set("release.json", JSON.stringify(h.f.release));
    h.seen(8);
    expect(await h.run()).toMatchObject({ outcome: "deployed" });
    expect(app(h).find((c) => c.path.includes("/versions?"))!.metadata!.bindings).toEqual([
      { type: "assets", name: "ASSETS" },
      plain("NEW_VAR"),
      { type: "inherit", name: "DB" },
      { type: "inherit", name: "WRITE_LIMIT" },
      { type: "inherit", name: "FINGERPRINT_KEY" },
    ]);
  });

  it("declares a rolled-back release's variable again in the next one, since the live version lacks it", async () => {
    const h = harness();
    const added = { type: "plain_text", name: "NEW_VAR", text: "from the release" };
    h.f.release.app.metadata.bindings.push(added);
    h.w.files.set("release.json", JSON.stringify(h.f.release));
    h.seen(8);
    h.badAfter();
    expect(await h.run()).toMatchObject({ outcome: "rolled back" });
    h.w.health = (d) => ({ status: 200, body: { engine: d.engine } });
    h.w.files.set("release.json", JSON.stringify({ ...h.f.release, version: "v1.2.5" }));
    h.seen(8);
    expect(await h.run()).toMatchObject({ outcome: "deployed" });
    const uploads = app(h).filter((c) => c.path.includes("/versions?"));
    expect(uploads).toHaveLength(2);
    expect(uploads[1]!.metadata!.bindings).toContainEqual(added);
  });

  it("deploys in order", async () => {
    const h = harness();
    h.seen(8);
    expect(await h.run()).toMatchObject({ outcome: "deployed", failures: 0, healthy: true, version: "v1.2.4" });
    expect(h.cf()).toEqual([
      "GET /scripts/app/deployments",
      "GET /scripts/app/versions/app-old",
      "POST /scripts/app/assets-upload-session",
      "POST /assets/upload?base64=true",
      "POST /scripts/app/versions?bindings_inherit=strict",
      "POST /scripts/app/deployments",
      "GET /scripts/upd/deployments",
      "GET /scripts/upd/versions/upd-old",
      "POST /scripts/upd/versions?bindings_inherit=strict",
      "POST /scripts/upd/deployments",
    ]);
    const [session, bucket, version, deployment, updVersion, updDeployment] = h.posts() as [Call, Call, Call, Call, Call, Call];
    expect(session.auth).toBe(`Bearer ${TOKEN}`);
    expect(session.json).toEqual({
      manifest: Object.fromEntries(Object.entries(h.f.release.site).map(([p, s]) => [p, { hash: s.hash, size: s.size }])),
    });
    expect(bucket.auth).toBe("Bearer session-jwt");
    expect(bucket.parts).toEqual(Object.values(h.f.release.site).map((s) => s.hash));
    expect(Object.values(bucket.types!)).toEqual(["text/html", "text/html", "text/html"]);
    expect(version.auth).toBe(`Bearer ${TOKEN}`);
    expect(version.metadata).toEqual({
      main_module: "index.js",
      compatibility_date: "2026-11-01",
      compatibility_flags: [],
      annotations: { "workers/tag": "v1.2.4" },
      bindings: [
        { type: "assets", name: "ASSETS" },
        { type: "inherit", name: "DB" },
        { type: "inherit", name: "WRITE_LIMIT" },
        { type: "inherit", name: "FINGERPRINT_KEY" },
      ],
      assets: { config: { run_worker_first: ["/api/*"], _headers: "/*\n  X-Test: 1\n" }, jwt: "completion-jwt" },
    });
    expect(version.module).toBe("export default {app:1}");
    expect(deployment.json).toMatchObject({ strategy: "percentage", versions: [{ version_id: "ver-1", percentage: 100 }] });
    expect(updVersion.metadata!.bindings).toEqual(
      ["STATE", "APP", "DB", "CF_ACCOUNT_ID", "CF_DEPLOY_TOKEN"].map((name) => ({ type: "inherit", name })),
    );
    expect(updVersion.metadata!.assets).toBeUndefined();
    expect(updVersion.metadata!.annotations).toEqual({ "workers/tag": "v1.2.4" });
    expect(updVersion.module).toBe("export default {updater:1}");
    expect(updDeployment.json).toMatchObject({ versions: [{ version_id: "ver-2", percentage: 100 }] });
    expect(h.live.app.engine).toBe("v1.2.4");
    expect(h.kv.has("pending")).toBe(false);
    expect(h.db.row).toEqual({ notice: null, version: "v1.2.4" });
  });

  it("uses the session token when nothing needs uploading", async () => {
    const h = harness();
    h.seen(8);
    h.w.buckets = [];
    expect((await h.run()).outcome).toBe("deployed");
    expect(h.cf()).not.toContain("POST /assets/upload?base64=true");
    expect(app(h)[1]!.metadata!.assets.jwt).toBe("session-jwt");
  });

  it("an upload that never completes is an error", async () => {
    const h = harness();
    h.seen(8);
    h.w.noCompletion = true;
    const last = await h.run();
    expect(last.outcome).toBe("error");
    expect(last.reason).toMatch(/completion/);
    expect(h.cf()).not.toContain("POST /scripts/app/versions?bindings_inherit=strict");
  });

  it.each([[[25]], [[12, 13]]])("a site with 25 files is sent in jobs of at most 10 files (Cloudflare buckets %j)", async (sizes) => {
    const h = harness({ feed: { files: 25 } });
    h.seen(8);
    const all = Object.values(h.f.release.site).map((s) => s.hash);
    let at = 0;
    h.w.buckets = sizes.map((k) => all.slice(at, (at += k)));
    expect((await h.run()).outcome).toBe("deployed");
    const bucketJobs = h.jobs.filter((j) => j.kind === "bucket");
    expect(Math.max(...bucketJobs.map((j) => j.files.length))).toBeLessThanOrEqual(10);
    expect(bucketJobs.flatMap((j) => j.files.map((f) => f.hash)).sort()).toEqual([...all].sort());
    expect(bucketJobs.every((j) => j.jwt === "session-jwt")).toBe(true);
    expect(h.posts().filter((c) => c.path === "/assets/upload?base64=true")).toHaveLength(bucketJobs.length);
    expect(app(h)[1]!.metadata!.assets.jwt).toBe("completion-jwt");
  });

  it("an up-to-date app still brings the updater along", async () => {
    const h = harness({ running: "v1.2.4" });
    h.seen(8);
    const last = await h.run();
    expect(last.outcome).toBe("deployed");
    expect(last.reason).toMatch(/updater/);
    expect(h.cf()).toEqual([
      "GET /scripts/upd/deployments",
      "GET /scripts/upd/versions/upd-old",
      "POST /scripts/upd/versions?bindings_inherit=strict",
      "POST /scripts/upd/deployments",
    ]);
    expect(h.live.upd.engine).toBe("v1.2.4");
  });

  it("an up-to-date app that is unhealthy does not bring the updater along", async () => {
    const h = harness({ running: "v1.2.4" });
    h.alwaysDown();
    expect((await h.run()).outcome).toBe("none");
    expect(h.posts()).toEqual([]);
  });

  it("an updater that is already at the release is left alone", async () => {
    const h = harness({ running: "v1.2.4", self: "v1.2.4" });
    expect((await h.run()).outcome).toBe("none");
    expect(h.posts()).toEqual([]);
    expect(h.keys("seen:")).toEqual([]);
  });

  it("a list never seen does not replace the updater: it is remembered and waits", async () => {
    const h = harness({ running: "v1.2.4" });
    expect(await h.run()).toMatchObject({ outcome: "remembered", reason: "first seen" });
    const key = "seen:" + sha(h.w.files.get("release.json")!);
    expect(h.kv.get(key)).toBe(new Date(T0).toISOString());
    expect(h.ttls.get(key)).toBe(90 * 24 * 3600);
    expect(h.posts()).toEqual([]);
  });

  it.each([
    [false, 6, 1],
    [true, 1, 1],
  ])("the updater waits for the list (security %s, seen %i days ago)", async (security, days, left) => {
    const h = harness({ running: "v1.2.4", feed: { security } });
    h.seen(days);
    const reason = "waiting until " + new Date(T0 + left * DAY).toISOString();
    expect(await h.run()).toMatchObject({ outcome: "none", reason });
    expect(h.posts()).toEqual([]);
  });

  it("a security list replaces the updater after 48 hours", async () => {
    const h = harness({ running: "v1.2.4", feed: { security: true } });
    h.seen(2);
    expect((await h.run()).outcome).toBe("deployed");
    expect(h.live.upd.engine).toBe("v1.2.4");
  });

  it("an updater that is a commit build counts as older than a release", async () => {
    const h = harness({ running: "v1.2.4", self: "abc123" });
    h.seen(8);
    expect((await h.run()).outcome).toBe("deployed");
    expect(h.live.upd.engine).toBe("v1.2.4");
  });

  it("an updater higher than the list is not taken backwards, and nothing is recorded", async () => {
    const h = harness({ running: "v1.2.4", self: "v1.10.0" });
    expect(await h.run()).toMatchObject({ outcome: "none", reason: "up to date" });
    expect(h.posts()).toEqual([]);
    expect(h.keys("seen:")).toEqual([]);
  });

  it("an app deploy does not take a higher updater backwards", async () => {
    const h = harness({ self: "v1.10.0" });
    h.seen(8);
    expect((await h.run()).outcome).toBe("deployed");
    expect(h.posts().some((c) => c.path.startsWith("/scripts/upd/"))).toBe(false);
  });

  it("after a failed self-update, a different list of that version waits; the one that waited is retried", async () => {
    const h = harness();
    h.seen(8);
    h.w.cf = (c) => (c.method === "POST" && c.path.startsWith("/scripts/upd/versions") ? new Response("no", { status: 500 }) : null);
    expect((await h.run()).outcome).toBe("deployed");
    h.w.cf = undefined;
    h.calls.length = 0;
    const waited = h.w.files.get("release.json")!;
    h.w.files.set("release.json", JSON.stringify({ ...h.f.release, note: "another list" }));
    expect((await h.run()).outcome).toBe("remembered");
    expect(h.posts()).toEqual([]);
    h.w.files.set("release.json", waited);
    expect((await h.run()).outcome).toBe("deployed");
    expect(h.live.upd.engine).toBe("v1.2.4");
  });

  it("a failed updater upload after a good app deploy is recorded as deployed", async () => {
    const h = harness();
    h.seen(8);
    h.w.cf = (c) => (c.method === "POST" && c.path.startsWith("/scripts/upd/versions") ? new Response("no", { status: 500 }) : null);
    const last = await h.run();
    expect(last).toMatchObject({ outcome: "deployed", failures: 0, healthy: true });
    expect(last.reason).toMatch(/updater.*500/);
    expect(h.live.app.engine).toBe("v1.2.4");
    expect(h.kv.has("pending")).toBe(false);
    expect(h.db.row?.notice).toBeNull();
  });
});

describe("database steps", () => {
  it("the steps go in one Step job, each in its own batch with its schema_steps row, before any file is uploaded", async () => {
    const h = harness({ feed: { steps: [step1, step2] } });
    h.seen(8);
    expect((await h.run()).outcome).toBe("deployed");
    const insert = "INSERT INTO schema_steps (id, applied_at) VALUES (?, ?)";
    const at = new Date(T0).toISOString();
    expect(h.db.batches).toEqual([
      [
        { sql: step1.sql[0], args: [] },
        { sql: insert, args: [step1.id, at] },
      ],
      [
        { sql: step2.sql[0], args: [] },
        { sql: step2.sql[1], args: [] },
        { sql: insert, args: [step2.id, at] },
      ],
    ]);
    expect(h.jobs.filter((j) => j.kind === "steps")).toEqual([{ kind: "steps", steps: [step1, step2] }]);
    // the session is asked for first, to know whether the upload fits in one run; it changes nothing on the site
    const order = h.events.filter(
      (e) => e.startsWith("batch:") || /^POST (\/scripts\/app\/(assets-upload-session|versions)|\/assets\/upload)/.test(e),
    );
    expect(order).toEqual([
      "POST /scripts/app/assets-upload-session",
      "batch:0001-add-a",
      "batch:0002-fill-a",
      "POST /assets/upload?base64=true",
      "POST /scripts/app/versions?bindings_inherit=strict",
    ]);
  });

  it("a failing step stops the job: nothing after it is applied", async () => {
    const h = harness({ feed: { steps: [step1, step2] } });
    h.seen(8);
    let batches = 0;
    const real = h.db.batch.bind(h.db);
    h.db.batch = async (stmts) => {
      if (++batches === 1) throw new Error("D1_ERROR: first step failed");
      return real(stmts);
    };
    expect((await h.run()).reason).toBe("step 0001-add-a failed (database error)");
    expect(batches).toBe(1);
    expect(h.db.batches).toEqual([]);
  });

  it.each([
    ["SQLITE_CONSTRAINT", ": SQLITE_CONSTRAINT"],
    ["SQLITE_TOOBIG", " 'SQLITE_X': SQLITE_TOOBIG"], // a code-like word in a quoted value comes before D1's own
    ["database error", ""],
  ])("a failing step records and logs its id and %s, never D1's text, which can quote a row", async (cls, code) => {
    const h = harness({ feed: { steps: [step1] } });
    h.seen(8);
    const hex = sha("someone@example.org");
    h.db.batch = async () => {
      throw new Error(`D1_ERROR: UNIQUE constraint failed: members.fingerprint '${hex}'${code}`);
    };
    const returned: string[] = [];
    const entry = {
      fetch: (async (url: string, init: RequestInit) => {
        const res = await answerStep(h.env, new Request(url, init), h.deps);
        returned.push(await res.clone().text());
        return res;
      }) as unknown as typeof fetch,
    };
    const last = await run(h.env, (job) => callStep(entry, job), h.deps);
    const reason = `step ${step1.id} failed (${cls})`;
    expect(last).toMatchObject({ outcome: "error", reason });
    expect(returned[0]).toBe(reason);
    for (const text of [returned.join(), JSON.stringify(last), h.kv.get("last")!, ...h.logs]) expect(text).not.toContain(hex);
    expect(h.logs.some((l) => l.includes(reason))).toBe(true);
  });

  it("a Step job with a statement that is not additive applies nothing", async () => {
    const h = harness();
    const bad = { id: "0001-drop", sql: ["CREATE TABLE b (x TEXT) STRICT", "DROP TABLE members"] };
    await expect(h.step({ kind: "steps", steps: [bad] })).rejects.toThrow(/not additive/);
    expect(h.db.batches).toEqual([]);
  });
  it("runs only the steps the site lacks, and a release with steps waits 7 days", async () => {
    const h = harness({ feed: { steps: [step1, step2] } });
    h.db.applied = ["base-1", step1.id];
    h.seen(6);
    expect((await h.run()).outcome).toBe("none");
    h.seen(8);
    expect((await h.run()).outcome).toBe("deployed");
    expect(h.db.batches).toHaveLength(1);
    expect(h.db.batches[0]!.at(-1)!.args[0]).toBe(step2.id);
  });

  it("a failing step deploys nothing and is not given up", async () => {
    const h = harness({ feed: { steps: [step1] } });
    h.seen(8);
    h.db.failBatch = true;
    const last = await h.run();
    expect(last.outcome).toBe("error");
    expect(last.reason).toBe("step 0001-add-a failed (database error)");
    expect(h.cf()).toEqual([
      "GET /scripts/app/deployments",
      "GET /scripts/app/versions/app-old",
      "POST /scripts/app/assets-upload-session",
    ]); // nothing uploaded, nothing deployed
    expect(h.keys("skip:")).toEqual([]);
    expect(h.kv.has("pending")).toBe(false);
  });

  it("a step that is not additive is an error and touches nothing", async () => {
    const h = harness({ feed: { steps: [{ id: "0001-drop", sql: ["DROP TABLE members"] }] } });
    h.seen(8);
    const last = await h.run();
    expect(last).toMatchObject({ outcome: "error", failures: 1, reason: "step 0001-drop is not additive" });
    expect(h.db.batches).toEqual([]);
    expect(h.posts()).toEqual([]);
    expect(h.keys("skip:")).toEqual([]);
  });

  it("a rolled-back release keeps its steps and writes the notice", async () => {
    const h = harness({ feed: { steps: [step1] } });
    h.seen(8);
    h.badAfter();
    expect(await h.run()).toMatchObject({ outcome: "rolled back", failures: 1 });
    expect(h.db.batches).toHaveLength(1);
    expect(h.db.statements.filter((s) => /DELETE|DROP/i.test(s))).toEqual([]);
    expect(h.db.row).toEqual({ notice: "rolled back", version: "v1.2.4" });
  });

  it("a different base asks for a reinstall and uploads nothing", async () => {
    const h = harness({ feed: { base: "base-2" } });
    h.seen(8);
    const last = await h.run();
    expect(last.outcome).toBe("reinstall");
    expect(last.reason).toMatch(/cannot be applied/);
    expect(h.posts()).toEqual([]);
    expect(h.db.row).toEqual({ notice: "reinstall", version: "v1.2.4" });
  });

  it("a reinstall notice waits the full period first", async () => {
    const h = harness({ feed: { base: "base-2" } });
    h.seen(6);
    expect((await h.run()).outcome).toBe("none");
    expect(h.db.row?.notice).toBeNull();
  });

  // One daily run at `day`, with `o` as the latest release.
  const daily = async (h: H, day: number, o: FeedOpts) => {
    h.w.files = feed(o).files;
    h.deps.now = () => T0 + day * DAY;
    return h.run();
  };
  const NEW = { base: "base-2" };
  const clock = (h: H) => h.kv.get("setup-again");

  it("releases in quick succession do not hold the notice back, and it names none until one has waited", async () => {
    const h = harness();
    for (let day = 0; day < 7; day++) {
      await daily(h, day, { ...NEW, version: `v1.3.${Math.floor(day / 3)}` });
      expect(h.db.row, `day ${day}`).toEqual({ notice: null, version: `v1.3.${Math.floor(day / 3)}` });
    }
    for (let day = 7; day < 16; day++) {
      expect((await daily(h, day, { ...NEW, version: `v1.3.${Math.floor(day / 3)}` })).outcome).toBe("reinstall");
      expect(h.db.row, `day ${day}`).toEqual({ notice: "reinstall", version: null });
    }
    expect(h.posts()).toEqual([]);
    expect(h.ttls.get("setup-again")).toBe(90 * 24 * 3600);
  });

  it("the notice stays up while a newer release waits, and names it once it has waited", async () => {
    const h = harness();
    await daily(h, 0, { ...NEW, version: "v1.3.0" });
    await daily(h, 7, { ...NEW, version: "v1.3.0" });
    expect(h.db.row).toEqual({ notice: "reinstall", version: "v1.3.0" });
    for (const day of [8, 14]) {
      expect((await daily(h, day, { ...NEW, version: "v1.4.0" })).reason).toMatch(/must be set up again/); // `check` prints it: not "waiting"
      expect(h.db.row).toEqual({ notice: "reinstall", version: "v1.3.0" });
    }
    await daily(h, 15, { ...NEW, version: "v1.4.0" });
    expect(h.db.row).toEqual({ notice: "reinstall", version: "v1.4.0" });
  });

  it("a notice put up early by a security release stays up when a routine one follows", async () => {
    const h = harness();
    await daily(h, 0, { ...NEW, version: "v1.3.0", security: true });
    await daily(h, 2, { ...NEW, version: "v1.3.0", security: true });
    await daily(h, 3, { ...NEW, version: "v1.3.1" });
    expect(h.db.row).toEqual({ notice: "reinstall", version: "v1.3.0" });
  });

  it("a security release raises the notice at once when the clock has run 48 hours", async () => {
    const h = harness();
    await daily(h, 0, { ...NEW, version: "v1.3.0" });
    await daily(h, 3, { ...NEW, version: "v1.3.1", security: true });
    expect(h.db.row).toEqual({ notice: "reinstall", version: null });
  });

  it("a named version published again with other content is not named until that has waited", async () => {
    const h = harness();
    await daily(h, 0, { ...NEW, version: "v1.3.0" });
    await daily(h, 7, { ...NEW, version: "v1.3.0" });
    await daily(h, 8, { ...NEW, version: "v1.3.0", files: 4 });
    expect(h.db.row).toEqual({ notice: "reinstall", version: null });
    await daily(h, 15, { ...NEW, version: "v1.3.0", files: 4 });
    expect(h.db.row).toEqual({ notice: "reinstall", version: "v1.3.0" });
  });

  it("a given-up release that needs a fresh setup keeps its own notice and leaves the clock", async () => {
    const h = harness();
    await daily(h, 0, { ...NEW, version: "v1.3.0" });
    const before = clock(h);
    h.kv.set("skip:v1.3.0", new Date(T0).toISOString());
    await daily(h, 1, { ...NEW, version: "v1.3.0" });
    expect(h.db.row?.notice).toBe("rolled back");
    expect(clock(h)).toBe(before);
  });

  it("a clock that cannot be written or deleted is logged, and the run goes on", async () => {
    const h = harness({ feed: NEW });
    h.seen(8);
    const { put } = h.env.STATE;
    h.env.STATE.put = async (k, v, o) => (k === "setup-again" ? Promise.reject(new Error("KV")) : put(k, v, o));
    h.env.STATE.delete = async () => Promise.reject(new Error("KV"));
    expect((await h.run()).outcome).toBe("reinstall");
    expect(h.db.row).toEqual({ notice: "reinstall", version: "v1.2.4" });
    expect((await daily(h, 1, { version: "v1.2.3" })).outcome).toBe("none");
    expect(h.logs).toEqual(expect.arrayContaining(["setup-again not written", "setup-again not deleted"]));
  });

  it("a fresh site whose database lacks the release's base says so at once, and names the release", async () => {
    const h = harness({ feed: NEW, running: "none" });
    expect((await h.run()).outcome).toBe("reinstall");
    expect(h.db.row).toEqual({ notice: "reinstall", version: "v1.2.4" });
    expect(clock(h)).toBeUndefined();
  });

  it("a named version that is withdrawn is no longer named", async () => {
    const h = harness();
    await daily(h, 0, { ...NEW, version: "v1.4.0", security: true });
    await daily(h, 2, { ...NEW, version: "v1.4.0", security: true });
    await daily(h, 3, { ...NEW, version: "v1.3.0" });
    expect(h.db.row).toEqual({ notice: "reinstall", version: null });
  });

  it.each([
    ["the release was withdrawn and the site is up to date", { ...NEW, version: "v1.2.3" }],
    ["the latest release can be installed in place", { version: "v1.4.0" }],
  ])("the notice and its clock clear when %s", async (_n, next) => {
    const h = harness();
    await daily(h, 0, { ...NEW, version: "v1.3.0" });
    await daily(h, 7, { ...NEW, version: "v1.3.0" });
    expect(h.db.row?.notice).toBe("reinstall");
    await daily(h, 8, next);
    expect(h.db.row?.notice).toBeNull();
    expect(clock(h)).toBeUndefined();
  });

  it("a clock kept from before the site was set up again, or one that cannot be read, starts again", async () => {
    for (const old of [JSON.stringify({ running: "v1.0.0", since: T0 - 30 * DAY, up: true, version: "v1.1.0" }), "{", '{"since":"x"}']) {
      const h = harness({ feed: NEW });
      h.kv.set("setup-again", old);
      await h.run();
      expect(h.db.row?.notice).toBeNull();
      expect(JSON.parse(clock(h)!)).toEqual({ running: "v1.2.3", since: T0, up: false, version: null });
    }
  });

  it("the notice comes back after a failing one, since its clock is kept", async () => {
    const h = harness();
    await daily(h, 0, { ...NEW, version: "v1.3.0" });
    await daily(h, 7, { ...NEW, version: "v1.3.0" });
    h.w.feedDown = true;
    for (const day of [8, 9, 10]) await daily(h, day, { ...NEW, version: "v1.4.0" });
    expect(h.db.row?.notice).toBe("failing");
    h.w.feedDown = false;
    await daily(h, 11, { ...NEW, version: "v1.4.0" });
    expect(h.db.row).toEqual({ notice: "reinstall", version: "v1.3.0" });
  });

  it("a D1 error reading schema_steps is an error, not a reinstall", async () => {
    const h = harness();
    h.seen(8);
    h.db.applied = new Error("D1_ERROR: network");
    const last = await h.run();
    expect(last.outcome).toBe("error");
    expect(last.reason).toMatch(/network/);
    expect(h.posts()).toEqual([]);
    expect(h.db.writes).toBe(0);
  });

  it("a missing schema_steps table gives a reinstall", async () => {
    const h = harness();
    h.seen(8);
    h.db.applied = new Error("D1_ERROR: no such table: schema_steps: SQLITE_ERROR");
    expect((await h.run()).outcome).toBe("reinstall");
    expect(h.posts()).toEqual([]);
  });
});

// ---- the verdict ----

describe("after the deployment", () => {
  it("an unhealthy version is rolled back", async () => {
    const h = harness();
    h.seen(8);
    h.badAfter();
    expect(await h.run()).toMatchObject({ outcome: "rolled back", failures: 1, healthy: true });
    const back = h.posts().at(-1)!;
    expect(back.path).toBe("/scripts/app/deployments");
    expect(back.json!.versions).toEqual([{ version_id: "app-old", percentage: 100 }]);
    expect(back.json!.annotations).toEqual({ "workers/message": "rollback from v1.2.4" });
    expect(h.live.app.id).toBe("app-old");
    expect(h.kv.get("skip:v1.2.4")).toBe(new Date(T0).toISOString());
    expect(h.keys("tries:")).toEqual([]);
    expect(h.kv.has("pending")).toBe(false);
    expect(h.posts().some((c) => c.path.startsWith("/scripts/upd/"))).toBe(false);
    expect(h.sleeps).toEqual([5000, 5000, 5000, 5000, 5000]); // 6 tries, 5 s apart
    expect(h.healthCalls()).toBe(1 + 6 + 1); // before, the six tries, and one after the rollback
    expect(h.db.row).toEqual({ notice: "rolled back", version: "v1.2.4" });
  });

  it("healthy is measured after a rollback, not assumed", async () => {
    const h = harness();
    h.seen(8);
    let rolledBack = false;
    h.w.health = (d) =>
      d.id.startsWith("ver-")
        ? { status: 500, body: { engine: d.engine } }
        : { status: rolledBack ? 503 : 200, body: { engine: d.engine } };
    h.w.cf = (c) => ((rolledBack ||= c.method === "POST" && c.json?.versions?.[0]?.version_id === "app-old"), null);
    expect(await h.run()).toMatchObject({ outcome: "rolled back", healthy: false });
    expect(h.db.writes).toBe(0); // the site is not answering: "rolled back" (it runs the earlier version) would be a false notice
  });

  it("the old version's engine is unhealthy", async () => {
    const h = harness();
    h.seen(8);
    h.w.health = () => ({ status: 200, body: { engine: "v1.2.3" } });
    expect((await h.run()).outcome).toBe("rolled back");
    expect(h.posts().at(-1)!.json!.versions[0].version_id).toBe("app-old");
    expect(h.kv.get("skip:v1.2.4")).toBeTruthy();
  });

  it("a version that answers within the tries is kept", async () => {
    const h = harness();
    h.seen(8);
    let asked = 0;
    h.w.health = (d) =>
      d.id.startsWith("ver-") && ++asked < 3 ? { status: 503, body: { engine: d.engine } } : { status: 200, body: { engine: d.engine } };
    expect((await h.run()).outcome).toBe("deployed");
    expect(h.sleeps).toEqual([5000, 5000]);
  });

  it("a health check that throws counts as a failed try", async () => {
    const h = harness();
    h.seen(8);
    let asked = 0;
    h.w.health = (d) => {
      if (d.id.startsWith("ver-") && ++asked < 3) throw new Error("service binding unavailable");
      return { status: 200, body: { engine: d.engine } };
    };
    expect((await h.run()).outcome).toBe("deployed");
    expect(h.sleeps).toEqual([5000, 5000]);
  });

  it("unhealthy before and after rolls back without giving the release up", async () => {
    const h = harness();
    h.seen(8);
    h.alwaysDown();
    expect(await h.run()).toMatchObject({ outcome: "rolled back", failures: 1, healthy: false });
    expect(h.keys("skip:")).toEqual([]);
    expect(h.kv.get("tries:v1.2.4")).toBe("1");
    expect(h.posts().at(-1)!.json!.versions[0].version_id).toBe("app-old");
    expect(h.db.writes).toBe(0); // the site is not running the earlier version: the "rolled back" notice would be false
  });

  it("unhealthy before, the third rollback in a row gives the release up", async () => {
    const h = harness();
    h.seen(8);
    h.alwaysDown();
    await h.run();
    await h.run();
    expect(h.keys("skip:")).toEqual([]);
    expect(h.kv.get("tries:v1.2.4")).toBe("2");
    expect(await h.run()).toMatchObject({ outcome: "rolled back", failures: 3 });
    expect(h.keys("tries:")).toEqual([]);
    expect(h.kv.get("skip:v1.2.4")).toBeTruthy();
    expect(h.db.row?.notice).toBe("failing");
    h.calls.length = 0;
    const next = await h.run();
    expect(next.outcome).toBe("none");
    expect(next.reason).toMatch(/^given up: /);
    expect(h.posts()).toEqual([]);
    expect(h.db.row).toEqual({ notice: "failing", version: "v1.2.4" }); // the site is still down: no false "rolled back"
  });

  it("two errors then a rollback does not give the release up", async () => {
    const h = harness();
    h.w.feedDown = true;
    await h.run();
    await h.run();
    h.w.feedDown = false;
    h.seen(8);
    h.alwaysDown();
    expect(await h.run()).toMatchObject({ outcome: "rolled back", failures: 3 });
    expect(h.kv.get("tries:v1.2.4")).toBe("1");
    expect(h.keys("skip:")).toEqual([]);
    expect(h.db.row?.notice).toBe("failing");
  });

  it("a given-up release keeps the rolled-back notice on the next run", async () => {
    const h = harness();
    h.seen(8);
    h.badAfter();
    await h.run();
    expect(h.db.row?.notice).toBe("rolled back");
    h.db.row = null; // prove the next run writes it again
    const next = await h.run();
    expect(next.outcome).toBe("none");
    expect(next.reason).toMatch(/^given up: /);
    expect(h.db.row).toEqual({ notice: "rolled back", version: "v1.2.4" });
  });

  it.each([
    ["security", true, 2],
    ["routine", false, 7],
  ])("a given-up %s release is tried again after its time, and one that works clears the notice", async (_n, security, days) => {
    const h = harness({ feed: { security } });
    h.seen(8);
    h.badAfter();
    await h.run();
    h.w.health = (d) => ({ status: 200, body: { engine: d.engine } });
    h.deps.now = () => T0 + days * DAY - 1;
    expect((await h.run()).reason).toMatch(/^given up: /);
    expect(h.db.row?.notice).toBe("rolled back");
    h.deps.now = () => T0 + days * DAY;
    expect(await h.run()).toMatchObject({ outcome: "deployed", version: "v1.2.4" });
    expect(h.db.row).toEqual({ notice: null, version: "v1.2.4" });
  });

  it("a list first shown while its version is given up starts its wait then, not when the give-up lapses", async () => {
    const h = harness();
    h.seen(8);
    h.badAfter();
    await h.run();
    h.w.health = (d) => ({ status: 200, body: { engine: d.engine } });
    h.w.files.set("release.json", h.w.files.get("release.json")! + "\n"); // other bytes, the same release
    h.deps.now = () => T0 + DAY;
    expect((await h.run()).reason).toMatch(/^given up: /);
    h.deps.now = () => T0 + 8 * DAY;
    expect(await h.run()).toMatchObject({ outcome: "deployed", version: "v1.2.4" });
  });

  it("a lapsed release that fails again on a site that answered is given up again at once, from the new time", async () => {
    const h = harness();
    h.seen(8);
    h.badAfter();
    await h.run();
    expect(await h.run()).toMatchObject({ outcome: "none", failures: 0 }); // the runs in between end the count of failures in a row
    const again = T0 + 7 * DAY;
    h.deps.now = () => again;
    expect(await h.run()).toMatchObject({ outcome: "rolled back", failures: 1 });
    expect(h.live.app.id).toBe("app-old");
    expect(h.kv.get("skip:v1.2.4")).toBe(new Date(again).toISOString());
    expect(h.db.row).toEqual({ notice: "rolled back", version: "v1.2.4" });
    h.deps.now = () => again + 7 * DAY - 1;
    expect(await h.run()).toMatchObject({ outcome: "none", failures: 0 });
  });

  it("a lapsed release on a site that is down has its three rollbacks again", async () => {
    const h = harness();
    h.seen(8);
    h.alwaysDown();
    for (let i = 0; i < 3; i++) await h.run();
    const first = h.kv.get("skip:v1.2.4");
    expect(first).toBeTruthy();
    h.deps.now = () => T0 + 7 * DAY;
    for (const tries of ["1", "2"]) {
      expect((await h.run()).outcome).toBe("rolled back");
      expect(h.kv.get("tries:v1.2.4")).toBe(tries);
      expect(h.kv.get("skip:v1.2.4")).toBe(first);
    }
    expect((await h.run()).outcome).toBe("rolled back");
    expect(h.keys("tries:")).toEqual([]);
    expect(h.kv.get("skip:v1.2.4")).toBe(new Date(T0 + 7 * DAY).toISOString());
    expect((await h.run()).reason).toMatch(/^given up: /);
  });

  it("a give-up that could not be written does not lose the count of rollbacks", async () => {
    const h = harness();
    h.seen(8);
    h.alwaysDown();
    await h.run();
    await h.run();
    const put = h.env.STATE.put;
    h.env.STATE.put = async (k, v, o) => {
      if (k.startsWith("skip:")) throw new Error("KV put failed");
      return put(k, v, o);
    };
    expect((await h.run()).outcome).toBe("error");
    expect(h.kv.get("tries:v1.2.4")).toBe("2");
    h.env.STATE.put = put;
    expect((await h.run()).outcome).toBe("rolled back"); // the pending record finishes it
    expect(h.kv.get("skip:v1.2.4")).toBeTruthy();
  });

  it("a newer release replaces a given-up one and clears its notice", async () => {
    const h = harness();
    h.seen(8);
    h.badAfter();
    await h.run();
    h.w.files.set("release.json", JSON.stringify({ ...h.f.release, version: "v1.2.5" }));
    expect((await h.run()).outcome).toBe("remembered");
    expect(h.db.row).toEqual({ notice: null, version: "v1.2.5" });
  });
});

describe("a run that does not finish", () => {
  it("a failed rollback is finished on the next run", async () => {
    const h = harness();
    h.seen(8);
    h.badAfter();
    h.w.cf = (c) =>
      c.method === "POST" && c.path === "/scripts/app/deployments" && c.json!.versions[0].version_id === "app-old"
        ? new Response("no", { status: 500 })
        : null;
    const first = await h.run();
    expect(first.outcome).toBe("error");
    expect(first.reason).toMatch(/POST \/scripts\/app\/deployments answered 500/);
    expect(JSON.parse(h.kv.get("pending")!)).toEqual({
      version: "v1.2.4",
      id: "ver-1",
      previous: "app-old",
      before: true,
      rollingBack: true,
    });
    expect(h.keys("skip:")).toEqual([]);
    expect(h.live.app.id).toBe("ver-1");

    h.w.cf = undefined;
    h.events.length = 0;
    expect((await h.run()).outcome).toBe("rolled back");
    expect(h.live.app.id).toBe("app-old");
    expect(h.kv.has("pending")).toBe(false);
    expect(h.keys("tries:")).toEqual([]);
    expect(h.kv.get("skip:v1.2.4")).toBeTruthy(); // the site answered before the release: given up at once
    expect(h.events).not.toContain("feed:release.json"); // the run ended with the verdict
  });

  it("a run killed after the deployment is judged on the next run", async () => {
    const h = harness();
    h.live.app = { id: "ver-9", engine: "v1.2.4" };
    h.kv.set("pending", JSON.stringify({ version: "v1.2.4", id: "ver-9", previous: "app-old", before: true }));
    expect(await h.run()).toMatchObject({ outcome: "deployed", failures: 0, healthy: true, version: "v1.2.4" });
    expect(h.kv.has("pending")).toBe(false);
    expect(h.posts()).toEqual([]);
    expect(h.events).not.toContain("feed:release.json");
  });

  const pend = (h: H, p: Partial<{ id: string; previous: string; before: boolean; rollingBack: boolean }> = {}) =>
    h.kv.set("pending", JSON.stringify({ version: "v1.2.4", id: "ver-1", previous: "app-old", before: true, ...p }));

  it.each([
    ["Cloudflare refuses it", () => new Response("no", { status: 500 })],
    [
      "no answer comes",
      () => {
        throw new Error(`connect failed for ${TOKEN}`);
      },
    ],
  ])("a deployment call that did nothing (%s) is not a reason to give the release up", async (_n, answer) => {
    const h = harness();
    h.seen(8);
    h.w.cf = (c) => (c.method === "POST" && c.path === "/scripts/app/deployments" ? answer() : null);
    expect((await h.run()).outcome).toBe("error");
    expect(h.kv.get("last")).not.toContain(TOKEN);
    expect(h.kv.has("pending")).toBe(true); // what is live is not known until the next run looks
    h.w.cf = undefined;
    h.events.length = 0;
    h.calls.length = 0;
    expect(await h.run()).toMatchObject({ outcome: "error", reason: "the deployment of v1.2.4 did not take", failures: 2, healthy: true });
    expect(h.healthCalls()).toBe(1); // measured once: the record says what the site does
    expect(h.kv.has("pending")).toBe(false);
    expect(h.keys("skip:")).toEqual([]);
    expect(h.keys("tries:")).toEqual([]);
    expect(h.posts()).toEqual([]);
    expect(h.events).not.toContain("feed:release.json");
    expect((await h.run()).outcome).toBe("deployed"); // the release is tried again the run after
  });

  it("a 502 for a deployment that really happened: a broken version is rolled back on the next run", async () => {
    const h = harness();
    h.seen(8);
    h.badAfter();
    h.w.cf = (c) => {
      if (c.method !== "POST" || c.path !== "/scripts/app/deployments") return null;
      h.live.app = h.versions.get(c.json!.versions[0].version_id)!; // Cloudflare committed it, then the edge answered 502
      return new Response("bad gateway", { status: 502 });
    };
    const first = await h.run();
    expect(first).toMatchObject({ outcome: "error", reason: "POST /scripts/app/deployments answered 502" });
    expect(h.kv.has("pending")).toBe(true);
    h.w.cf = undefined;
    expect(await h.run()).toMatchObject({ outcome: "rolled back", failures: 2, version: "v1.2.4" });
    expect(h.live.app.id).toBe("app-old");
    expect(h.kv.get("skip:v1.2.4")).toBeTruthy();
    expect(h.kv.has("pending")).toBe(false);
  });

  it("a rollback that Cloudflare committed but did not answer is finished on the next run, not reported as not taken", async () => {
    const h = harness();
    h.seen(8);
    h.badAfter();
    h.w.cf = (c) => {
      if (c.method !== "POST" || c.path !== "/scripts/app/deployments" || c.json!.versions[0].version_id !== "app-old") return null;
      h.live.app = h.versions.get("app-old")!; // Cloudflare committed the rollback, then the edge answered 502
      return new Response("bad gateway", { status: 502 });
    };
    expect(await h.run()).toMatchObject({ outcome: "error", reason: "POST /scripts/app/deployments answered 502" });
    expect(JSON.parse(h.kv.get("pending")!)).toMatchObject({ rollingBack: true });
    h.w.cf = undefined;
    h.calls.length = 0;
    // the run that was answered 502 already counted this rollback as a failure: it is one failure, not two
    expect(await h.run()).toMatchObject({ outcome: "rolled back", failures: 1, version: "v1.2.4", healthy: true });
    expect(h.posts()).toEqual([]); // nothing is deployed again
    expect(h.keys("tries:")).toEqual([]);
    expect(h.kv.get("skip:v1.2.4")).toBeTruthy(); // the site answered before the release: given up at once
    expect(h.kv.has("pending")).toBe(false);
    expect(h.db.row).toEqual({ notice: "rolled back", version: "v1.2.4" });
  });

  it("a rollback in progress that someone redeployed over is left alone", async () => {
    const h = harness();
    pend(h, { rollingBack: true });
    h.live.app = { id: "by-hand", engine: "v1.2.5" };
    expect(await h.run()).toMatchObject({ outcome: "none", reason: "the site was redeployed by hand" });
    expect(h.keys("skip:")).toEqual([]);
    expect(h.keys("tries:")).toEqual([]);
  });

  it("a deployed() that fails while a record stands leaves the record for the next run", async () => {
    const h = harness();
    pend(h);
    h.live.app = { id: "ver-1", engine: "v1.2.4" };
    h.w.cf = (c) => (c.method === "GET" && c.path === "/scripts/app/deployments" ? new Response("no", { status: 500 }) : null);
    expect(await h.run()).toMatchObject({ outcome: "error", reason: "GET /scripts/app/deployments answered 500" });
    expect(h.kv.has("pending")).toBe(true);
    h.w.cf = undefined;
    expect(await h.run()).toMatchObject({ outcome: "deployed", version: "v1.2.4" });
    expect(h.kv.has("pending")).toBe(false);
  });

  it("a redeploy by hand while pending stands is left alone", async () => {
    const h = harness();
    pend(h);
    h.live.app = { id: "by-hand", engine: "v1.2.5" };
    const last = await h.run();
    expect(last).toMatchObject({ outcome: "none", reason: "the site was redeployed by hand", failures: 0, version: null, healthy: true });
    expect(h.healthCalls()).toBe(1);
    expect(h.db.row).toEqual({ notice: null, version: null }); // not the release's version: that is not what runs
    expect(h.kv.has("pending")).toBe(false);
    expect(h.posts()).toEqual([]);
    expect(h.keys("skip:")).toEqual([]);
    expect(h.keys("tries:")).toEqual([]);
  });

  it.each([["not JSON"], ["null"], ["{}"], [JSON.stringify({ version: "v1.2.4", id: "ver-1", previous: "app-old" })]])(
    "a pending record that cannot be read (%s) is removed, logged, and an error once",
    async (garbage) => {
      const h = harness();
      h.seen(8);
      h.kv.set("pending", garbage);
      const first = await h.run();
      expect(first).toMatchObject({ outcome: "error", reason: "the pending record could not be read and was removed" });
      expect(h.kv.has("pending")).toBe(false);
      expect(h.logs.some((l) => /pending record/.test(l))).toBe(true);
      expect(h.posts()).toEqual([]);
      expect((await h.run()).outcome).toBe("deployed"); // the next run carries on with the release
    },
  );
});

// ---- errors ----

describe("errors", () => {
  it("no token, no call", async () => {
    const h = harness({ token: false });
    const last = await h.run();
    expect(last).toMatchObject({ outcome: "error", reason: "no deploy token", failures: 1 });
    expect(h.events).toEqual([]);
    expect(h.db.writes).toBe(0);
  });

  it("three runs without a token write the failing notice, and still call nothing", async () => {
    const h = harness({ token: false });
    await h.run();
    await h.run();
    expect(h.db.writes).toBe(0);
    expect((await h.run()).failures).toBe(3);
    expect(h.db.row).toEqual({ notice: "failing", version: null });
    expect(h.events).toEqual([]);
  });

  it("a corrupt record of the last run counts as no failures", async () => {
    for (const bad of ["{not json", "null", '"x"', '{"failures":"many"}']) {
      const h = harness();
      h.kv.set("last", bad);
      expect(await h.run(), bad).toMatchObject({ outcome: "remembered", failures: 0 });
    }
  });

  it("a wrong hash uploads no version and gives nothing up", async () => {
    const h = harness();
    h.seen(8);
    h.w.files.set("worker.js", "export default {tampered:1}");
    const last = await h.run();
    expect(last.outcome).toBe("error");
    expect(last.reason).toMatch(/worker\.js/);
    expect(last.reason).not.toMatch(/tampered/);
    expect(app(h).map((c) => c.path)).toEqual(["/scripts/app/assets-upload-session"]); // the site files went up; the version never did
    expect(h.cf()).not.toContain("POST /scripts/app/versions?bindings_inherit=strict");
    expect(h.cf()).not.toContain("POST /scripts/app/deployments");
    expect(h.keys("skip:")).toEqual([]);
    expect(h.kv.has("pending")).toBe(false);
  });

  it("a site file cut short uploads nothing", async () => {
    const h = harness();
    h.seen(8);
    const name = Object.values(h.f.release.site)[1]!.file;
    h.w.files.set(name, "base64-of");
    const last = await h.run();
    expect(last.outcome).toBe("error");
    expect(last.reason).toContain(name);
    expect(h.cf()).not.toContain("POST /assets/upload?base64=true");
    expect(h.keys("skip:")).toEqual([]);
  });

  it("a file the host does not have is an error that names it", async () => {
    const h = harness();
    h.seen(8);
    h.w.files.delete("worker.js");
    const last = await h.run();
    expect(last).toMatchObject({ outcome: "error", reason: "worker.js answered 404" });
  });

  it.each([
    ["not JSON", { status: 500, body: "<html>boom</html>" }],
    ["JSON without an engine", { status: 200, body: {} }],
  ])("a health check that names no engine is an error (%s)", async (_n, answer) => {
    const h = harness();
    h.seen(8);
    h.w.health = () => answer;
    const last = await h.run();
    expect(last).toMatchObject({ outcome: "error", reason: "the site's health check did not answer", failures: 1, healthy: false });
    expect(h.posts()).toEqual([]);
    expect(h.keys("skip:")).toEqual([]);
  });

  it("a feed outage is an error and a list that does not parse is too", async () => {
    const h = harness();
    h.w.feedDown = true;
    expect(await h.run()).toMatchObject({ outcome: "error", reason: "release.json answered 503", version: null });
    h.w.feedDown = false;
    h.w.files.set("release.json", "{}");
    expect((await h.run()).reason).toMatch(/not a valid release list/);
  });

  it("three errors in a row write the failing notice", async () => {
    const h = harness();
    h.w.feedDown = true;
    expect((await h.run()).failures).toBe(1);
    expect((await h.run()).failures).toBe(2);
    expect(h.db.writes).toBe(0);
    expect((await h.run()).failures).toBe(3);
    expect(h.db.row).toEqual({ notice: "failing", version: null });
    h.w.feedDown = false;
    h.w.files.set("release.json", JSON.stringify({ ...h.f.release, version: "v1.2.3" }));
    expect(await h.run()).toMatchObject({ outcome: "none", failures: 0 });
    expect(h.db.row?.notice).toBeNull();
  });

  it("an error run leaves a standing notice", async () => {
    const h = harness();
    h.db.row = { notice: "rolled back", version: "v1.2.4" };
    h.w.feedDown = true;
    expect((await h.run()).outcome).toBe("error");
    expect(h.db.writes).toBe(0);
    expect(h.db.touched).toEqual([]);
    expect(h.db.row).toEqual({ notice: "rolled back", version: "v1.2.4" });
  });

  it("an error run keeps a row with no notice fresh, so the site does not read the updater as stopped (#142)", async () => {
    const h = harness();
    h.db.row = { notice: null, version: "v1.2.3" };
    h.w.feedDown = true;
    expect((await h.run()).outcome).toBe("error");
    expect(h.db.writes).toBe(0);
    expect(h.db.touched).toHaveLength(1);
  });

  it("a notice that cannot be written is logged and ignored", async () => {
    const h = harness();
    h.db.failNotice = true;
    expect((await h.run()).outcome).toBe("remembered");
    expect(h.logs.some((l) => /update_status/.test(l))).toBe(true);
  });

  it("an API error is recorded without the token", async () => {
    const h = harness();
    h.seen(8);
    const hostile = (status: number) =>
      Response.json({ success: false, errors: [{ code: 10000, message: `rejected ${TOKEN} and Bearer session-jwt` }] }, { status });
    h.w.cf = (c) => (c.method === "GET" && c.path === "/scripts/app/deployments" ? hostile(403) : null);
    const last = await h.run();
    expect(last).toMatchObject({ outcome: "error", reason: "GET /scripts/app/deployments answered 403 (Cloudflare error 10000)" });
    for (const text of [JSON.stringify(last), h.kv.get("last")!, ...h.logs]) expect(text).not.toContain(TOKEN);

    const j = harness();
    j.seen(8);
    j.w.cf = (c) => (c.path === "/assets/upload?base64=true" ? hostile(400) : null);
    const upload = await j.run();
    expect(upload.outcome).toBe("error");
    for (const text of [JSON.stringify(upload), j.kv.get("last")!, ...j.logs]) {
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain("session-jwt");
    }
  });
});

describe("what a Step will fetch and how much", () => {
  const bad = ["../x.js", "%2e%2e/x.js", "a/b.js", ".hidden"];

  it.each(bad)("a version job for %s fetches nothing", async (file) => {
    const h = harness();
    const upload = { ...h.f.release.app, file };
    await expect(h.step({ kind: "version", script: "app", upload, version: "v1.2.4", inherit: [] })).rejects.toThrow(
      "not a file of the feed",
    );
    expect(h.events).toEqual([]);
  });

  it.each(bad)("a bucket job for %s fetches nothing", async (file) => {
    const h = harness();
    const site = { hash: "a".repeat(32), size: 1, type: "text/html", file, sha256: sha("x") };
    await expect(h.step({ kind: "bucket", jwt: "j", files: [site] })).rejects.toThrow("not a file of the feed");
    expect(h.events).toEqual([]);
  });

  it("a file that says it is over 8 MiB is refused before it is read", async () => {
    const h = harness();
    const res = new Response("tiny", { headers: { "content-length": String(8 * 1024 * 1024 + 1) } });
    const read = vi.spyOn(res, "arrayBuffer");
    h.deps.fetch = async () => res;
    await expect(h.step({ kind: "version", script: "app", upload: h.f.release.app, version: "v1.2.4", inherit: [] })).rejects.toThrow(
      /worker\.js is larger than 8 MiB/,
    );
    expect(read).not.toHaveBeenCalled();
  });

  it("a file without a length that turns out over 8 MiB is refused after it is read", async () => {
    const h = harness();
    h.w.files.set("worker.js", "x".repeat(8 * 1024 * 1024 + 1));
    await expect(h.step({ kind: "version", script: "app", upload: h.f.release.app, version: "v1.2.4", inherit: [] })).rejects.toThrow(
      /worker\.js is larger than 8 MiB/,
    );
  });

  it("a Step error is cut to 200 characters by the caller", async () => {
    const long = "x".repeat(5000);
    const down = { fetch: (async () => new Response(long, { status: 500 })) as unknown as typeof fetch };
    const err = await callStep(down, { kind: "bucket", jwt: "j", files: [] }).catch((e: Error) => e);
    expect((err as Error).message).toBe("x".repeat(200));
  });
});

describe("limits of one run", () => {
  it("a refresh of the first sight that cannot be written does not fail the run", async () => {
    const h = harness();
    h.seen(8);
    const put = h.env.STATE.put;
    h.env.STATE.put = async (k, v, o) => {
      if (k.startsWith("seen:")) throw new Error(`KV PUT failed: ${v}`);
      return put(k, v, o);
    };
    expect((await h.run()).outcome).toBe("deployed");
    expect(h.logs.some((l) => l.includes(h.keys("seen:")[0]!) && !l.includes("KV PUT failed"))).toBe(true); // the key, not what the error says
  });

  it("the first sight of a list is remembered for 90 days only", async () => {
    const h = harness();
    await h.run();
    expect(h.ttls.get(h.keys("seen:")[0]!)).toBe(90 * 24 * 3600);
  });

  it.each([
    ["waiting", {}, 3],
    ["a reinstall", { base: "base-2" }, 8],
    ["a step that is not additive", { steps: [{ id: "0001-drop", sql: ["DROP TABLE members"] }] }, 8],
    ["a deployment", {}, 8],
  ])(
    "%s: the first sight is kept as it was and its 90 days start again, so a standing notice does not clear with it",
    async (_n, feed, days) => {
      const h = harness({ feed });
      h.seen(days);
      const key = h.keys("seen:")[0]!;
      const first = h.kv.get(key);
      await h.run();
      expect(h.kv.get(key)).toBe(first);
      expect(h.ttls.get(key)).toBe(90 * 24 * 3600);
    },
  );

  it("a release.json that says it is over 8 MiB is refused before it is read", async () => {
    const h = harness();
    h.seen(8);
    const res = new Response("{}", { headers: { "content-length": String(8 * 1024 * 1024 + 1) } });
    const read = vi.spyOn(res, "arrayBuffer");
    const real = h.deps.fetch;
    h.deps.fetch = async (i, init) => (String(i).endsWith("release.json") ? res : real(i, init));
    expect(await h.run()).toMatchObject({ outcome: "error", reason: "release.json is larger than 8 MiB" });
    expect(read).not.toHaveBeenCalled();
    expect(h.posts()).toEqual([]);
  });

  it("a release.json that is not UTF-8 is not a valid release list, not a list with a replacement character", async () => {
    const h = harness();
    h.seen(8);
    const bytes = new TextEncoder().encode(JSON.stringify(h.f.release).replace("base-1", "base-~"));
    bytes[bytes.indexOf(126)] = 0xff;
    const real = h.deps.fetch;
    h.deps.fetch = async (i, init) => (String(i).endsWith("release.json") ? new Response(bytes) : real(i, init));
    expect(await h.run()).toMatchObject({ outcome: "error", reason: "release.json is not a valid release list" });
  });

  // The arithmetic in the comment above MAX_BUCKET_JOBS, run: a feed fetch is 3 subrequests (GitHub redirects twice).
  it("a deploy that is rolled back, with MAX_BUCKET_JOBS bucket jobs, spends exactly the 50 subrequests of a run", async () => {
    const h = harness({ feed: { steps: [step1], files: 10 * MAX_BUCKET_JOBS } });
    h.seen(8);
    h.badAfter();
    expect(await h.run()).toMatchObject({ outcome: "rolled back" });
    expect(h.jobs.filter((j) => j.kind === "bucket")).toHaveLength(MAX_BUCKET_JOBS);
    expect(h.subrequests()).toBe(50);
  });

  it("a deploy that brings the updater along after five failed tries stays within the limit too", async () => {
    const h = harness({ feed: { steps: [step1], files: 10 * MAX_BUCKET_JOBS } });
    h.seen(8);
    let asked = 0;
    h.w.health = (d) => ({ status: d.id.startsWith("ver-") && ++asked < 6 ? 503 : 200, body: { engine: d.engine } });
    expect(await h.run()).toMatchObject({ outcome: "deployed" });
    expect(h.live.upd.engine).toBe("v1.2.4");
    expect(h.subrequests()).toBe(30 + MAX_BUCKET_JOBS);
  });

  it("a release that needs more bucket jobs than one run can do is refused before anything is written", async () => {
    const h = harness({ feed: { steps: [step1], files: 10 * (MAX_BUCKET_JOBS + 1) } });
    h.seen(8);
    const last = await h.run();
    expect(last).toMatchObject({ outcome: "error", reason: "this release needs more than one run can do" });
    expect(h.db.batches).toEqual([]);
    expect(h.jobs).toEqual([]);
    expect(h.posts().map((c) => c.path)).toEqual(["/scripts/app/assets-upload-session"]); // asking for the session changes nothing
    expect(h.kv.has("pending")).toBe(false);
    expect(h.keys("skip:")).toEqual([]);
  });

  it("a release with exactly MAX_BUCKET_JOBS bucket jobs is deployed", async () => {
    const h = harness({ feed: { files: 10 * MAX_BUCKET_JOBS } });
    h.seen(8);
    expect((await h.run()).outcome).toBe("deployed");
    expect(h.jobs.filter((j) => j.kind === "bucket")).toHaveLength(MAX_BUCKET_JOBS);
  });

  it("Cloudflare asking for a file the list lacks is an error that uploads nothing", async () => {
    const h = harness();
    h.seen(8);
    h.w.buckets = [["f".repeat(32)]];
    const last = await h.run();
    expect(last).toMatchObject({ outcome: "error", reason: "Cloudflare asked for a file the list lacks" });
    expect(h.jobs).toEqual([]);
    expect(h.cf()).not.toContain("POST /scripts/app/versions?bindings_inherit=strict");
  });
});

describe("the Cloudflare API", () => {
  it("a 200 that says success: false is an error", async () => {
    const f = (async () => Response.json({ success: false, errors: [{ code: 9109 }], result: { id: "x" } })) as unknown as typeof fetch;
    await expect(api("acct", TOKEN, f)("GET", "/scripts/x")).rejects.toThrow("GET /scripts/x answered 200 (Cloudflare error 9109)");
  });

  it("sends the token, JSON bodies and form bodies as they are, and unwraps result", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const f = (async (url: string, init: RequestInit) => (
      seen.push({ url, init }),
      Response.json({ success: true, result: { id: "x" } })
    )) as unknown as typeof fetch;
    const call = api("acct", TOKEN, f);
    expect(await call("POST", "/scripts/a/deployments", { a: 1 })).toEqual({ id: "x" });
    await call("POST", "/assets/upload", new FormData(), "other-jwt");
    expect(seen[0]!.url).toBe(`${CF}/scripts/a/deployments`);
    expect(seen[0]!.init).toMatchObject({ method: "POST", body: '{"a":1}' });
    expect(new Headers(seen[0]!.init.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(new Headers(seen[0]!.init.headers).get("content-type")).toBe("application/json");
    expect(new Headers(seen[1]!.init.headers).get("authorization")).toBe("Bearer other-jwt");
    expect(new Headers(seen[1]!.init.headers).get("content-type")).toBeNull(); // fetch sets the multipart boundary
  });

  it("an error names method, path, status and codes, never the token or the answer", async () => {
    const answers = [
      async () => Response.json({ success: false, errors: [{ code: 10057, message: TOKEN }, { code: 7003 }] }, { status: 400 }),
      async () => new Response(`<html>${TOKEN}</html>`, { status: 502 }),
      async () => {
        throw new Error(`connect failed for ${TOKEN}`);
      },
    ];
    const seen: unknown[] = [];
    for (const a of answers) {
      const err = await api(
        "acct",
        TOKEN,
        a as unknown as typeof fetch,
      )("GET", "/scripts/x")
        .then(() => null)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).message).not.toContain(TOKEN);
      seen.push((err as ApiError).message);
    }
    expect(seen).toEqual([
      "GET /scripts/x answered 400 (Cloudflare error 10057, 7003)",
      "GET /scripts/x answered 502",
      "GET /scripts/x got no answer",
    ]);
  });
});

// ---- the heavy pieces ----

describe("runStep and callStep", () => {
  it("a step answering 500 rejects with its message", async () => {
    const job: Job = { kind: "bucket", jwt: "j", files: [] };
    const down = {
      fetch: (async () => new Response("site-x.b64 does not match its listed SHA-256", { status: 500 })) as unknown as typeof fetch,
    };
    await expect(callStep(down, job)).rejects.toThrow("site-x.b64 does not match its listed SHA-256");
    const up = { fetch: (async (_u: string, init: RequestInit) => new Response(`got ${init.body}`)) as unknown as typeof fetch };
    expect(await callStep(up, job)).toBe(`got ${JSON.stringify(job)}`);
  });

  it("a step refuses a script that is not this instance's", async () => {
    const h = harness();
    const upload = h.f.release.app;
    await expect(h.step({ kind: "version", script: "someone-elses", upload, version: "v1.2.4", inherit: [] })).rejects.toThrow(
      /not a script of this instance/,
    );
    expect(h.events).toEqual([]);
  });

  it("a step without the token refuses, whatever the job", async () => {
    const h = harness({ token: false });
    const jobs: Job[] = [
      { kind: "bucket", jwt: "j", files: [] },
      { kind: "steps", steps: [step1] },
      { kind: "version", script: "app", upload: h.f.release.app, version: "v1.2.4", inherit: [] },
    ];
    for (const job of jobs) await expect(h.step(job), job.kind).rejects.toThrow("no deploy token");
    expect(h.db.batches).toEqual([]);
    expect(h.events).toEqual([]);
  });
});

describe("answerStep", () => {
  const post = (body: string) => new Request("https://step/", { method: "POST", body });

  it("answers 200 with what the job returned", async () => {
    const h = harness();
    const res = await answerStep(h.env, post(JSON.stringify({ kind: "steps", steps: [step1] })), h.deps);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
    expect(h.db.batches).toHaveLength(1);
  });

  it("answers 500 with the message of what threw", async () => {
    const h = harness({ token: false });
    const res = await answerStep(h.env, post(JSON.stringify({ kind: "bucket", jwt: "j", files: [] })), h.deps);
    expect(res.status).toBe(500);
    expect(await res.text()).toBe("no deploy token");
  });

  it("answers 500 'unknown error' when what threw was not an Error, and never the thrown value", async () => {
    const h = harness();
    h.deps.fetch = async () => {
      throw `${TOKEN} is not an Error`;
    };
    const upload = h.f.release.app;
    const res = await answerStep(
      h.env,
      post(JSON.stringify({ kind: "version", script: "app", upload, version: "v1.2.4", inherit: [] })),
      h.deps,
    );
    expect(res.status).toBe(500);
    expect(await res.text()).toBe("unknown error");
  });

  it.each([["not json"], ["null"], ['"text"'], ['{"kind":"steps"}']])(
    "a body that is not a job (%s) answers 500, it does not throw",
    async (body) => {
      const h = harness();
      const res = await answerStep(h.env, post(body), h.deps);
      expect(res.status).toBe(500);
      expect(await res.text()).not.toContain(TOKEN);
      expect(h.events).toEqual([]);
      expect(h.db.batches).toEqual([]);
    },
  );
});

describe("a fresh site (the placeholder setup installs)", () => {
  // the placeholder answers 503; every deployed release answers 200 with its own engine
  const placeholder = (h: H) => (h.w.health = (d) => ({ status: d.engine === "none" ? 503 : 200, body: { engine: d.engine } }));

  it("deploys at once, with no wait, and records the list's first sight as already served", async () => {
    const h = harness({ running: "none", feed: { version: "v1.0.0" } });
    placeholder(h);
    expect(await h.run()).toMatchObject({ outcome: "deployed", failures: 0, healthy: true, version: "v1.0.0" });
    expect(h.kv.get("seen:" + sha(h.w.files.get("release.json")!))).toBe(new Date(T0 - 7 * DAY).toISOString());
    expect(h.live.app.engine).toBe("v1.0.0");
    expect(JSON.parse(h.kv.get("pending") ?? "null")).toBeNull(); // judged and cleared
  });

  it("a first self-update that fails is retried on the next run", async () => {
    const h = harness({ running: "none" });
    placeholder(h);
    h.w.cf = (c) => (c.method === "POST" && c.path.startsWith("/scripts/upd/versions") ? new Response("no", { status: 500 }) : null);
    expect((await h.run()).reason).toMatch(/updating the updater failed/);
    h.w.cf = undefined;
    expect(await h.run()).toMatchObject({ outcome: "deployed", reason: "the updater was brought to v1.2.4" });
    expect(h.live.upd.engine).toBe("v1.2.4");
  });

  it("a release that fails its health check rolls back to the placeholder's version and says so", async () => {
    const h = harness({ running: "none", feed: { version: "v1.0.0" } });
    h.w.health = (d) => (d.engine === "v1.0.0" ? { status: 500, body: { engine: d.engine } } : { status: 503, body: { engine: d.engine } });
    expect(await h.run()).toMatchObject({ outcome: "rolled back", failures: 1, healthy: false, reason: expect.stringContaining("v1.0.0") });
    expect(h.posts().at(-1)!.json!.versions).toEqual([{ version_id: "app-old", percentage: 100 }]);
    expect(h.live.app.id).toBe("app-old");
    expect(h.keys("skip:")).toEqual([]); // the site was down before: retried, not given up at once
    expect(h.kv.get("tries:v1.0.0")).toBe("1");
  });
});
