import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fingerprint } from "../core/members";
import { main, type Io } from "./cli";
import { fakeCloudflare } from "./fake";
import { EMAIL, TEAM, pkg } from "./testkit";

const SECRET_WORDS = ["SETUP-TOKEN-VALUE", "minted-value", EMAIL.toLowerCase(), EMAIL];

/** The CLI on a fake account. While the first deploy waits, `onSleep` plays the updater: the site gets a release and `last` is written. */
function cli(opts: { outcome?: "deployed" | "rolled back"; updaterRuns?: boolean; env?: Record<string, string> } = {}) {
  const fake = fakeCloudflare();
  const out: string[] = [];
  const err: string[] = [];
  let clock = Date.parse("2026-12-10T12:00:00Z");
  let emailAsked = 0;
  const io: Io = {
    env: { CLOUDFLARE_API_TOKEN: fake.state.token, CLOUDFLARE_ACCOUNT_ID: "acct", ...opts.env },
    out: (l) => void out.push(l),
    err: (l) => void err.push(l),
    // Cloudflare's API is the fake; the site itself answers as Access does for a stranger.
    fetch: (async (url: string | URL, init?: RequestInit) =>
      String(url).startsWith("https://api.cloudflare.com/")
        ? fake.fetch(url, init)
        : new Response(null, { status: 302, headers: { location: `${TEAM}/cdn-cgi/access/login` } })) as typeof fetch,
    pkg: () => ({ pkg: pkg(), updaterJs: "export default {};" }),
    email: async () => (++emailAsked, EMAIL),
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
      if (opts.updaterRuns === false || !fake.state.kv[0]) return;
      const outcome = opts.outcome ?? "deployed";
      if (outcome === "deployed") fake.release("librecanon-acme", "v1.2.3");
      fake.state.kv[0].values.set(
        "last",
        JSON.stringify({
          at: new Date(clock).toISOString(),
          outcome,
          failures: 0,
          healthy: outcome === "deployed",
          version: "v1.2.3",
          reason: "r",
        }),
      );
    },
  };
  return { fake, io, out, err, emailAsked: () => emailAsked, run: (...a: string[]) => main(a, io) };
}

describe("librecanon setup", () => {
  // The computer's zone is what a new site starts on.
  beforeEach(() => void vi.stubEnv("TZ", "America/Los_Angeles"));
  afterEach(() => void vi.unstubAllEnvs());

  it("runs the parts in order, prints the key exactly once, and a second run says everything is in place", async () => {
    const t = cli();
    expect(await t.run("setup", "--org", "acme", "--admin-name", "Ada")).toBe(0);
    expect(t.err).toEqual([]);
    const parts = t.out.map((l) => l.split(":")[0]);
    expect(t.out[1]).toBe("time zone: America/Los_Angeles (change it in Admin)");
    expect(parts.slice(0, 8)).toEqual([
      "database",
      "time zone",
      "access",
      "site",
      expect.stringContaining("Your FINGERPRINT_KEY"),
      "worker token",
      "updater",
      "waiting for the updater's first run (every five minutes, up to 25 minutes)".split(":")[0],
    ]);
    const key = t.out.filter((l) => l.startsWith("Your FINGERPRINT_KEY"));
    expect(key).toHaveLength(1);
    const secret = key[0]!.split(": ")[1]!;
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(t.out.filter((l) => l.includes(secret))).toHaveLength(1);
    expect(t.out.at(-1)).toContain("Delete the setup token");
    expect(t.emailAsked(), "the address is asked once").toBe(1);
    for (const word of SECRET_WORDS) expect([...t.out, ...t.err].join("\n"), word).not.toContain(word);

    t.out.length = 0;
    expect(await t.run("setup", "--org", "acme")).toBe(0);
    expect(t.out.slice(0, 6)).toEqual([
      "database: in place",
      expect.stringMatching(/^access: /),
      "site: running",
      "key: in place",
      "worker token: kept",
      "updater: in place",
    ]);
    expect(t.out.join("\n")).not.toContain(secret);
    expect(t.fake.state.tokens.filter((x) => x.name.startsWith("librecanon-acme-"))).toHaveLength(2);
    expect(t.fake.script("librecanon-acme-updater")!.crons).toEqual(["14 12 * * *"]);
  });

  it("checks --restore-key before anything is created, and rehearses on a second instance without touching the first", async () => {
    const updater = { updaterRuns: true };
    const t = cli(updater);
    const dir = mkdtempSync(join(tmpdir(), "librecanon-"));
    try {
      expect(await t.run("setup", "--org", "acme", "--admin-name", "Ada")).toBe(0);
      const key = t.out.find((l) => l.startsWith("Your FINGERPRINT_KEY"))!.split(": ")[1]!;
      const backup = join(dir, "backup.json");
      writeFileSync(backup, JSON.stringify({ members: [{ fingerprint: await fingerprint(EMAIL, key), admin: 1 }] }));
      const args = ["setup", "--org", "acme-trial", "--admin-name", "Ada", "--restore-key", backup];
      const account = () => t.fake.state.requests.filter((r) => r.method !== "GET").length;
      const before = account();
      for (const [given, name, why] of [
        [undefined, "Ada", "set FINGERPRINT_KEY"],
        ["cd".repeat(32), "Ada", "match no admin"],
        [key, "ada@example.org", "not an email address"],
      ] as const) {
        if (given) t.io.env["FINGERPRINT_KEY"] = given;
        t.err.length = 0;
        expect(await t.run(...args.map((a) => (a === "Ada" ? name : a)))).toBe(1);
        expect(t.err.join()).toContain(why);
        expect(account(), "nothing was created").toBe(before);
      }
      // Everything of the first instance, by name.
      const first = () => {
        const { dbs, kv, apps, policies, tokens } = t.fake.state;
        const mine = <T extends { name?: string; title?: string }>(list: T[]) =>
          list.filter((x) => /^librecanon-acme(-updater|-members|-worker)?$/.test(String(x.name ?? x.title)));
        const parts = {
          scripts: ["librecanon-acme", "librecanon-acme-updater"].map((n) => t.fake.script(n)),
          dbs: mine(dbs).map((d) => d.id),
          kv: mine(kv).map((k) => [k.id, ...k.values]),
          apps: mine(apps),
          policies: mine(policies),
          tokens: mine(tokens),
        };
        expect(Object.values(parts).map((list) => list.length)).toEqual([2, 1, 1, 1, 1, 2]);
        return structuredClone(parts);
      };
      const untouched = first();
      t.io.env["FINGERPRINT_KEY"] = key;
      updater.updaterRuns = false; // the fake's updater serves the first instance only: this one is left waiting for its deploy
      expect(await t.run(...args)).toBe(1);
      expect(t.out).toContain("the first deploy has not happened yet: run setup again (it resumes where it stopped)");
      expect(t.fake.state.dbs.map((d) => d.name)).toEqual(["librecanon-acme", "librecanon-acme-trial"]);
      expect(first()).toEqual(untouched);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("setup again after the database was deleted: a new database, the site back to its placeholder, and the updater deploys at once", async () => {
    const t = cli();
    expect(await t.run("setup", "--org", "acme", "--admin-name", "Ada")).toBe(0);
    const key = t.out.find((l) => l.startsWith("Your FINGERPRINT_KEY"))!.split(": ")[1]!;
    t.fake.state.dbs.length = 0; // the operator deleted it in the dashboard
    t.out.length = 0;
    t.io.env["FINGERPRINT_KEY"] = key;
    expect(await t.run("setup", "--org", "acme", "--admin-name", "Ada")).toBe(0);
    expect(t.err).toEqual([]);
    expect(t.out).toContain("database: created");
    expect(t.out).toContain("time zone: America/Los_Angeles (change it in Admin)");
    expect(t.out).toContain("waiting for the updater's first run (every five minutes, up to 25 minutes)");
    const live = (name: string) => {
      const s = t.fake.script(name)!;
      return s.versions.find((v) => v.id === s.live)!;
    };
    const dbId = t.fake.state.dbs[0]!.id;
    expect(live("librecanon-acme").bindings.find((b) => b.name === "DB")).toMatchObject({ id: dbId });
    expect(live("librecanon-acme-updater").bindings.find((b) => b.name === "DB")).toMatchObject({ id: dbId });
    expect(live("librecanon-acme").tag).toBe("v1.2.3");
  });

  it("a first deploy that rolled back exits 1 without check", async () => {
    const t = cli({ outcome: "rolled back" });
    expect(await t.run("setup", "--org", "acme", "--admin-name", "Ada")).toBe(1);
    expect(t.out.some((l) => l.startsWith("first deploy: rolled back"))).toBe(true);
    expect(t.out.some((l) => l.startsWith("ok") || l.startsWith("address"))).toBe(false);
  });

  it("a first deploy that does not happen in time exits 1 and says to run setup again", async () => {
    const t = cli({ updaterRuns: false });
    expect(await t.run("setup", "--org", "acme", "--admin-name", "Ada")).toBe(1);
    expect(t.out.at(-1)).toContain("run setup again");
    expect(t.fake.script("librecanon-acme-updater")!.crons).toEqual(["*/5 * * * *"]);
  });

  it("refuses to start with a setup token that cannot mint, before creating anything", async () => {
    const fake = fakeCloudflare({ holds: ["Workers Admin"] });
    const t = cli();
    t.io.fetch = fake.fetch;
    t.io.env["CLOUDFLARE_API_TOKEN"] = fake.state.token;
    expect(await t.run("setup", "--org", "acme", "--admin-name", "Ada")).toBe(1);
    expect(t.err.join()).toContain("Account API Tokens Write");
    expect(fake.state.dbs).toEqual([]);
  });
});

describe("librecanon: other commands and usage", () => {
  it("check and access work on a set-up instance", async () => {
    const t = cli();
    await t.run("setup", "--org", "acme", "--admin-name", "Ada");
    t.out.length = 0;
    expect(await t.run("check", "--org", "acme")).toBe(0);
    expect(t.out.at(-1)).toBe("address https://librecanon-acme.team.workers.dev");
    t.out.length = 0;
    expect(await t.run("access", "--org", "acme", "--visibility", "public")).toBe(0);
    expect(t.fake.app("librecanon-acme-open-reads")).toBeTruthy();
  });

  it("usage errors exit 2 and say how to use it", async () => {
    const t = cli();
    for (const args of [
      [],
      ["frobnicate", "--org", "acme"],
      ["setup"],
      ["setup", "--org", "Bad Name"],
      ["setup", "--org", "acme-updater"], // would take the name of acme's updater
      ["setup", "--org", "acme", "--visibility", "open"],
      ["deploy", "--org", "acme"],
      ["setup", "--org", "acme", "--nope"],
    ]) {
      t.err.length = 0;
      expect(await t.run(...args), JSON.stringify(args)).toBe(2);
      expect(t.err.join("\n")).toContain("usage: librecanon");
    }
    expect(t.fake.state.requests).toEqual([]);
  });

  it("a missing token or an unusable release address ends with one plain line and exit 1", async () => {
    const t = cli({ env: { CLOUDFLARE_API_TOKEN: "" } });
    expect(await t.run("check", "--org", "acme")).toBe(1);
    expect(t.err).toEqual(["librecanon: set CLOUDFLARE_API_TOKEN (the setup token; SETUP.md, Before you start)"]);
    const u = cli();
    expect(await u.run("setup", "--org", "acme", "--admin-name", "Ada", "--release-url", "http://example.org/")).toBe(1);
    expect(u.err.join()).toContain("https address ending in /");
    expect(u.fake.state.requests.filter((r) => r.method !== "GET")).toEqual([]); // refused before anything is made
  });
});
