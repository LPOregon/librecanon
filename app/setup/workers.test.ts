import { describe, expect, it } from "vitest";
import type { Last } from "../updater/run";
import { PLACEHOLDER, dailyCron, ensureSite, ensureUpdater, firstDeploy, liveVersion, namespaceId, putSecret } from "./workers";
import { cf } from "./cf";
import { RELEASES, pkg, refused, world, writes } from "./testkit";

const ACCESS = {
  host: "librecanon-acme.team.workers.dev",
  teamDomain: "https://team.cloudflareaccess.com",
  aud: "aud-1",
  policyId: "policy-1",
};
const engine = pkg().engine;
const site = (w: ReturnType<typeof world>) => w.script("librecanon-acme")!;
const live = (s: NonNullable<ReturnType<ReturnType<typeof world>["script"]>>) => s.versions.find((v) => v.id === s.live)!;
const sent = (w: ReturnType<typeof world>, n: number) =>
  w.state.requests.slice(n).filter((r) => r.method === "PUT" || r.method === "PATCH");

const uploads = (w: ReturnType<typeof world>) =>
  w.state.requests.filter((r) => r.method === "PUT" && /\/workers\/scripts\/[^/]+$/.test(r.path));

describe("the daily slot", () => {
  it("equals the Python's for the same names (pinned before the Python was deleted)", () => {
    expect(dailyCron("mycommittee")).toBe("44 5 * * *");
    expect(dailyCron("acme")).toBe("14 12 * * *");
    expect(dailyCron("sandbox")).toBe("43 17 * * *");
    expect(namespaceId("mycommittee")).toBe("103584");
    expect(namespaceId("acme")).toBe("479814");
  });
});

describe("ensureSite", () => {
  it("a new site is the placeholder with exactly the bindings the site needs", async () => {
    const w = world();
    expect(await ensureSite(w.c, "acme", "db-1", ACCESS, engine)).toBe("placeholder");
    const v = live(site(w));
    expect(v.tag).toBe("placeholder");
    expect(v.bindings).toEqual([
      { type: "d1", name: "DB", id: "db-1" },
      { type: "ratelimit", name: "WRITE_LIMIT", namespace_id: "479814", simple: { limit: 20, period: 60 } },
      { type: "plain_text", name: "TEAM_DOMAIN", text: "https://team.cloudflareaccess.com" },
      { type: "plain_text", name: "POLICY_AUD", text: "aud-1" },
      { type: "plain_text", name: "CF_ACCOUNT_ID", text: "acct" },
      { type: "plain_text", name: "CF_ACCESS_POLICY_ID", text: "policy-1" },
    ]);
    expect(v.meta).toMatchObject({ compatibility_date: "2030-01-02", compatibility_flags: [], observability: { enabled: true } });
    expect(site(w).crons).toEqual(["17 3 * * *"]);
    expect(site(w).subdomain).toEqual({ enabled: true, previews_enabled: false });
  });

  it("the placeholder answers the health check as the fresh site and everything else with 503", async () => {
    const worker = (await import(`data:text/javascript,${encodeURIComponent(PLACEHOLDER)}`)).default;
    const health = worker.fetch(new Request("https://x/api/health"));
    expect([health.status, await health.json()]).toEqual([503, { engine: "none" }]);
    const other = worker.fetch(new Request("https://x/anything"));
    expect([other.status, await other.text()]).toEqual([503, "This site is being set up."]);
  });

  it("an unchanged second run writes nothing to the site's code or settings, so a placeholder is still found", async () => {
    const w = world();
    await ensureSite(w.c, "acme", "db-1", ACCESS, engine);
    const n = w.state.requests.length;
    expect(await ensureSite(w.c, "acme", "db-1", ACCESS, engine)).toBe("placeholder");
    expect(sent(w, n)).toEqual([]);
    expect(live(site(w)).tag).toBe("placeholder");
  });

  it("a changed value on the placeholder uploads the placeholder again: tag and secrets stay, the workers.dev setting follows the host", async () => {
    const w = world();
    await ensureSite(w.c, "acme", "db-1", ACCESS, engine);
    await putSecret(w.c, "librecanon-acme", "FINGERPRINT_KEY", "k".repeat(64));
    const n = w.state.requests.length;
    expect(await ensureSite(w.c, "acme", "db-1", { ...ACCESS, aud: "aud-2" }, engine, "laws.example.org")).toBe("placeholder");
    expect(sent(w, n).map((r) => r.method)).toEqual(["PUT", "PUT"]); // the placeholder, its schedule
    const v = live(site(w));
    expect(v.tag).toBe("placeholder");
    expect(v.bindings.find((b) => b.name === "POLICY_AUD")).toMatchObject({ text: "aud-2" });
    expect(v.bindings.map((b) => b.name).sort()).toEqual([
      "CF_ACCESS_POLICY_ID",
      "CF_ACCOUNT_ID",
      "DB",
      "POLICY_AUD",
      "TEAM_DOMAIN",
      "WRITE_LIMIT",
    ]);
    expect(site(w).secrets.has("FINGERPRINT_KEY")).toBe(true);
    expect(site(w).subdomain).toEqual({ enabled: false, previews_enabled: false }); // a custom domain turns workers.dev off
  });

  it("a running site is left alone when its bindings match, and patched (no code) when one differs", async () => {
    const w = world();
    await ensureSite(w.c, "acme", "db-1", ACCESS, engine);
    w.release("librecanon-acme", "v1.0.0");
    const n = w.state.requests.length;
    expect(await ensureSite(w.c, "acme", "db-1", ACCESS, engine)).toBe("running");
    expect(sent(w, n)).toEqual([]);
    expect(await ensureSite(w.c, "acme", "db-1", { ...ACCESS, aud: "aud-2" }, engine)).toBe("running");
    expect(sent(w, n).map((r) => r.method)).toEqual(["PATCH"]);
    expect(live(site(w)).bindings.find((b) => b.name === "POLICY_AUD")).toMatchObject({ text: "aud-2" });
    expect(live(site(w)).bindings.some((b) => b.name === "WRITE_LIMIT")).toBe(true); // kept by name
  });

  it("a running site bound to another database than the one found is put back to the placeholder with the new id, keeping the secrets", async () => {
    const w = world();
    await ensureSite(w.c, "acme", "db-1", ACCESS, engine);
    await putSecret(w.c, "librecanon-acme", "FINGERPRINT_KEY", "k".repeat(64));
    w.release("librecanon-acme", "v1.0.0");
    expect(await ensureSite(w.c, "acme", "db-2", ACCESS, engine)).toBe("placeholder");
    expect(live(site(w)).tag).toBe("placeholder");
    expect(live(site(w)).bindings.find((b) => b.name === "DB")).toMatchObject({ id: "db-2" });
    expect(site(w).secrets.has("FINGERPRINT_KEY")).toBe(true);
    // the run was interrupted here and started again: the database is no longer new, the site is already reset, and nothing more is written
    const n = w.state.requests.length;
    expect(await ensureSite(w.c, "acme", "db-2", ACCESS, engine)).toBe("placeholder");
    expect(sent(w, n)).toEqual([]);
  });

  it("a running site bound to the database it finds is never reset", async () => {
    const w = world();
    await ensureSite(w.c, "acme", "db-1", ACCESS, engine);
    w.release("librecanon-acme", "v1.0.0");
    expect(await ensureSite(w.c, "acme", "db-1", { ...ACCESS, aud: "aud-2" }, engine)).toBe("running");
    expect(live(site(w)).bindings.find((b) => b.name === "DB")).toMatchObject({ id: "db-1" });
  });

  it("a running site (not the placeholder) is reported as running", async () => {
    const w = world();
    await ensureSite(w.c, "acme", "db-1", ACCESS, engine);
    w.release("librecanon-acme", "v1.0.0");
    expect(await ensureSite(w.c, "acme", "db-1", ACCESS, engine)).toBe("running");
  });
});

describe("a Worker's tag is the tag of its last code upload", () => {
  // Confirmed against the live API: a secret put or a settings change makes a newer version with only `workers/triggered_by`, so the live
  // version carries no tag of its own right after setup has put its secrets.
  it("is read through any number of secret puts and settings changes after the upload, across pages of versions", async () => {
    const w = world();
    await ensureSite(w.c, "acme", "db-1", ACCESS, engine);
    expect(live(site(w)).tag).toBe("placeholder");
    for (let i = 0; i < 13; i++) await putSecret(w.c, "librecanon-acme", `SECRET_${i}`, "k".repeat(64));
    expect(live(site(w)).tag).toBeNull(); // what the real API shows for the live version
    expect(site(w).versions.length).toBeGreaterThan(10);
    expect((await liveVersion(w.c, "librecanon-acme"))?.tag).toBe("placeholder");
    w.release("librecanon-acme", "v1.0.0");
    await putSecret(w.c, "librecanon-acme", "LAST", "k".repeat(64));
    expect((await liveVersion(w.c, "librecanon-acme"))?.tag).toBe("v1.0.0");
  });

  it("a rolled-back site reports the tag of the code it runs, not of a newer upload", async () => {
    const w = world();
    await ensureSite(w.c, "acme", "db-1", ACCESS, engine);
    const first = site(w).live;
    w.release("librecanon-acme", "v1.0.0");
    site(w).live = first;
    expect((await liveVersion(w.c, "librecanon-acme"))?.tag).toBe("placeholder");
  });

  it("a secret put or binding change after a rollback is refused with a message that says to wait for the next release", async () => {
    const w = world();
    await ensureSite(w.c, "acme", "db-1", ACCESS, engine);
    w.release("librecanon-acme", "v1.0.0");
    const first = site(w).live; // a running release: setup patches it, where it would upload the placeholder again
    w.release("librecanon-acme", "v1.0.1");
    site(w).live = first;
    await expect(putSecret(w.c, "librecanon-acme", "FINGERPRINT_KEY", "k".repeat(64))).rejects.toThrow(
      /a secret on librecanon-acme after a rollback: run setup again once the updater/,
    );
    await expect(ensureSite(w.c, "acme", "db-1", { ...ACCESS, aud: "aud-2" }, engine)).rejects.toThrow(
      /a binding change on librecanon-acme after a rollback: run setup again once the updater/,
    );
  });

  it("a settings PATCH (labelled an upload by Cloudflare) keeps the tag; an untagged upload of new code has none", async () => {
    const w = world();
    await ensureSite(w.c, "acme", "db-1", ACCESS, engine);
    w.release("librecanon-acme", "v1.0.0");
    await ensureSite(w.c, "acme", "db-1", { ...ACCESS, aud: "aud-2" }, engine); // a PATCH
    expect(live(site(w)).by).toBe("upload");
    expect((await liveVersion(w.c, "librecanon-acme"))?.tag).toBe("v1.0.0");
    w.release("librecanon-acme", null);
    expect((await liveVersion(w.c, "librecanon-acme"))?.tag).toBeNull();
  });

  it("a resumed placeholder run, after the secrets were put, is still the placeholder and writes nothing", async () => {
    const w = world();
    await ensureSite(w.c, "acme", "db-1", ACCESS, engine);
    await putSecret(w.c, "librecanon-acme", "FINGERPRINT_KEY", "k".repeat(64));
    await putSecret(w.c, "librecanon-acme", "CF_ACCESS_TOKEN", "v".repeat(40));
    const n = w.state.requests.length;
    expect(await ensureSite(w.c, "acme", "db-1", ACCESS, engine)).toBe("placeholder");
    expect(sent(w, n)).toEqual([]);
  });

  it("a running site stays running after secret puts and a run that changes nothing", async () => {
    const w = world();
    await ensureSite(w.c, "acme", "db-1", ACCESS, engine);
    w.release("librecanon-acme", "v1.0.0");
    await putSecret(w.c, "librecanon-acme", "FINGERPRINT_KEY", "k".repeat(64));
    const n = w.state.requests.length;
    expect(await ensureSite(w.c, "acme", "db-1", ACCESS, engine)).toBe("running");
    expect(sent(w, n)).toEqual([]);
    // and a patch that does change a value keeps it running
    expect(await ensureSite(w.c, "acme", "db-1", { ...ACCESS, aud: "aud-2" }, engine)).toBe("running");
    expect((await liveVersion(w.c, "librecanon-acme"))?.tag).toBe("v1.0.0");
  });
});

describe("ensureUpdater", () => {
  const prep = async () => {
    const w = world();
    await ensureSite(w.c, "acme", "db-1", ACCESS, engine);
    return w;
  };

  it("makes the KV namespace, the Worker with its bindings, and the token, once", async () => {
    const w = await prep();
    const kv = await ensureUpdater(w.c, "acme", "db-1", engine, "export default {};", RELEASES);
    expect(w.state.kv.map((k) => k.title)).toEqual(["librecanon-acme-updater"]);
    expect(kv).toBe(w.state.kv[0]!.id);
    const u = w.script("librecanon-acme-updater")!;
    expect(live(u).bindings).toEqual([
      { type: "kv_namespace", name: "STATE", namespace_id: kv },
      { type: "service", name: "APP", service: "librecanon-acme", environment: "production" },
      { type: "d1", name: "DB", id: "db-1" },
      { type: "plain_text", name: "CF_ACCOUNT_ID", text: "acct" },
      { type: "plain_text", name: "APP_SCRIPT", text: "librecanon-acme" },
      { type: "plain_text", name: "UPDATER_SCRIPT", text: "librecanon-acme-updater" },
      { type: "plain_text", name: "RELEASE_URL", text: RELEASES },
    ]);
    expect(live(u).meta).toMatchObject({ observability: { enabled: true }, annotations: { "workers/tag": "v1.2.3" } });
    expect(u.subdomain).toEqual({ enabled: false, previews_enabled: false });
    expect(u.secrets.get("CF_DEPLOY_TOKEN")).toMatch(/^minted-value-/);
    expect(JSON.stringify(w.state.requests)).not.toContain(u.secrets.get("CF_DEPLOY_TOKEN")!);

    const n = w.state.requests.length;
    expect(await ensureUpdater(w.c, "acme", "db-1", engine, "export default {};", RELEASES)).toBe(kv);
    expect(writes(w).filter((r) => w.state.requests.indexOf(r) >= n)).toEqual([]); // repeat: nothing is made again
    expect(w.state.tokens.filter((t) => t.name === "librecanon-acme-updater")).toHaveLength(1);
  });

  it("uploads again only when the package is newer than the Worker's tag", async () => {
    const w = await prep();
    await ensureUpdater(w.c, "acme", "db-1", engine, "export default {};", RELEASES);
    const before = uploads(w).length;
    await ensureUpdater(w.c, "acme", "db-1", { ...engine, version: "v1.2.4" }, "export default {};", RELEASES);
    expect(uploads(w).length).toBe(before + 1);
    await ensureUpdater(w.c, "acme", "db-1", { ...engine, version: "v1.2.3" }, "export default {};", RELEASES);
    expect(uploads(w).length).toBe(before + 1);
  });

  it("a new database or release address changes those bindings of the updater without uploading it", async () => {
    const w = await prep();
    await ensureUpdater(w.c, "acme", "db-1", engine, "export default {};", RELEASES);
    const n = w.state.requests.length;
    await ensureUpdater(w.c, "acme", "db-2", engine, "export default {};", "https://example.org/other/");
    const u = live(w.script("librecanon-acme-updater")!);
    expect(w.state.requests.slice(n).filter((r) => r.method === "PUT" && /scripts\/[^/]+$/.test(r.path))).toEqual([]);
    expect(u.bindings.find((b) => b.name === "DB")).toMatchObject({ id: "db-2" });
    expect(u.bindings.find((b) => b.name === "RELEASE_URL")).toMatchObject({ text: "https://example.org/other/" });
    expect(u.bindings.find((b) => b.name === "APP")).toBeDefined();
    expect(w.script("librecanon-acme-updater")!.secrets.has("CF_DEPLOY_TOKEN")).toBe(true);
    const m = w.state.requests.length;
    await ensureUpdater(w.c, "acme", "db-2", engine, "export default {};", "https://example.org/other/");
    expect(w.state.requests.slice(m).filter((r) => r.method === "PATCH")).toEqual([]);
  });

  it("an updater whose code has no tag is uploaded again", async () => {
    const w = await prep();
    await ensureUpdater(w.c, "acme", "db-1", engine, "export default {};", RELEASES);
    w.release("librecanon-acme-updater", null); // an upload with no tag: the package's updater is not known to be current
    const before = uploads(w).length;
    await ensureUpdater(w.c, "acme", "db-1", engine, "export default {};", RELEASES);
    expect(uploads(w).length).toBe(before + 1);
    expect(live(w.script("librecanon-acme-updater")!).tag).toBe("v1.2.3");
  });

  it("refuses two namespaces of that name", async () => {
    const w = await prep();
    w.state.kv.push(
      { id: "a", title: "librecanon-acme-updater", values: new Map() },
      { id: "b", title: "librecanon-acme-updater", values: new Map() },
    );
    await refused(ensureUpdater(w.c, "acme", "db-1", engine, "x", RELEASES), "exactly one Workers KV namespace");
  });
});

describe("firstDeploy", () => {
  const last = (outcome: Last["outcome"], at: string): Last => ({
    at,
    outcome,
    failures: 0,
    healthy: outcome === "deployed",
    version: "v1.2.3",
    reason: "x",
  });
  const setup = async () => {
    const w = world();
    await ensureSite(w.c, "acme", "db-1", ACCESS, engine);
    const kv = await ensureUpdater(w.c, "acme", "db-1", engine, "x", RELEASES);
    let clock = Date.parse("2026-12-10T12:00:00Z");
    const said: string[] = [];
    return {
      w,
      kv,
      said,
      clock: () => clock,
      deps: (onSleep: (n: number) => void = () => {}) => ({
        now: () => clock,
        say: (l: string) => void said.push(l),
        sleep: async (ms: number) => {
          clock += ms;
          onSleep(clock);
        },
      }),
    };
  };

  it("returns the record of the first run, whatever its outcome, and sets the daily slot", async () => {
    for (const outcome of ["deployed", "rolled back"] as const) {
      const t = await setup();
      let slept = 0;
      const got = await firstDeploy(
        t.w.c,
        "acme",
        t.kv,
        t.deps((now) => {
          if (++slept === 3) t.w.state.kv[0]!.values.set("last", JSON.stringify(last(outcome, new Date(now).toISOString())));
        }),
      );
      expect(got?.outcome).toBe(outcome);
      expect(t.w.script("librecanon-acme-updater")!.crons).toEqual(["14 12 * * *"]);
      expect(slept).toBe(3);
    }
  });

  it("ignores a record older than the start", async () => {
    const t = await setup();
    t.w.state.kv[0]!.values.set("last", JSON.stringify(last("deployed", "2026-12-10T11:00:00Z")));
    expect(await firstDeploy(t.w.c, "acme", t.kv, t.deps())).toBeNull();
  });

  it("compares against the record found before the schedule changed, not the local clock", async () => {
    const t = await setup();
    t.w.state.kv[0]!.values.set("last", JSON.stringify(last("rolled back", "2026-12-11T00:00:00Z"))); // a day ahead of the local clock
    let slept = 0;
    const got = await firstDeploy(
      t.w.c,
      "acme",
      t.kv,
      t.deps(() => {
        if (++slept === 2) t.w.state.kv[0]!.values.set("last", JSON.stringify(last("deployed", "2026-12-11T00:05:00Z")));
      }),
    );
    expect(got?.outcome).toBe("deployed");
    expect(slept).toBe(2);
  });

  it("stops when the first read of the record fails, rather than taking an old one for new", async () => {
    const t = await setup();
    t.w.state.kv[0]!.values.set("last", JSON.stringify(last("deployed", "2026-12-10T11:00:00Z")));
    const real = t.w.fetch;
    const c = cf("acct", t.w.state.token, (async (u: any, i: any) => {
      if (String(u).includes("/values/last"))
        return new Response(JSON.stringify({ success: false, errors: [{ code: 7003, message: "x" }] }), { status: 500 });
      return real(u, i);
    }) as typeof fetch);
    await expect(firstDeploy(c, "acme", t.kv, t.deps())).rejects.toThrow();
    expect(t.w.script("librecanon-acme-updater")!.crons).not.toEqual(["*/5 * * * *"]);
  });

  it("times out after 25 minutes with null and the five-minute schedule left", async () => {
    const t = await setup();
    const start = t.clock();
    expect(await firstDeploy(t.w.c, "acme", t.kv, t.deps())).toBeNull();
    expect(t.clock() - start).toBe(25 * 60_000 + 20_000 * 0 + ((25 * 60_000) % 20_000));
    expect(t.w.script("librecanon-acme-updater")!.crons).toEqual(["*/5 * * * *"]);
  });

  it("a site that is not the placeholder: sets the daily slot, repairs a five-minute one, answers null", async () => {
    const t = await setup();
    t.w.release("librecanon-acme", "v1.2.3");
    t.w.script("librecanon-acme-updater")!.crons = ["*/5 * * * *"];
    const slept: number[] = [];
    expect(
      await firstDeploy(
        t.w.c,
        "acme",
        t.kv,
        t.deps((n) => slept.push(n)),
      ),
    ).toBeNull();
    expect(slept).toEqual([]);
    expect(t.w.script("librecanon-acme-updater")!.crons).toEqual(["14 12 * * *"]);
  });
});
