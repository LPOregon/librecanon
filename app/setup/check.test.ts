import { describe, expect, it } from "vitest";
import { ensureAccess } from "./access";
import { check, updaterLast } from "./check";
import { ensureDatabase } from "./database";
import { PERMISSIONS, ensureToken } from "./tokens";
import { EMAIL, TEAM, pkg, RELEASES, world } from "./testkit";
import { ensureSite, ensureUpdater, putSecret } from "./workers";
import { memberSql } from "../core/memberSql";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const GOOD = { at: ago(3 * 3600_000), outcome: "none", failures: 0, healthy: true, version: "v1.2.3", reason: "up to date" };
const signedOut = async (url: RequestInfo | URL): Promise<Response> =>
  new Response(null, { status: 302, headers: { location: `${TEAM}/cdn-cgi/access/login?u=${String(url)}` } });

/** A complete, healthy instance of org "acme". */
async function ready(visibility: "private" | "public" = "private") {
  const w = world();
  const p = pkg();
  const { id } = await ensureDatabase(w.c, "acme", p);
  w.db("librecanon-acme").exec((await memberSql({ email: EMAIL, name: "Ada", key: "k".repeat(64), admin: true })).sql);
  const access = await ensureAccess(w.c, "acme", { email: () => EMAIL, visibility });
  await ensureSite(w.c, "acme", id, access, p.engine);
  w.release("librecanon-acme", "v1.2.3"); // what the updater's first deploy leaves
  await putSecret(w.c, "librecanon-acme", "FINGERPRINT_KEY", "k".repeat(64));
  await ensureToken(w.c, "librecanon-acme-worker", PERMISSIONS.worker, false, (v) =>
    putSecret(w.c, "librecanon-acme", "CF_ACCESS_TOKEN", v),
  );
  const kv = await ensureUpdater(w.c, "acme", id, p.engine, "x", RELEASES);
  w.script("librecanon-acme-updater")!.crons = ["14 12 * * *"];
  w.state.kv.find((k) => k.id === kv)!.values.set("last", JSON.stringify(GOOD));
  return { w, kv, access };
}
const run = async (w: Awaited<ReturnType<typeof ready>>["w"], http: typeof fetch = signedOut as typeof fetch) =>
  check(w.c, "acme", http, NOW);
const line = (lines: string[], words: string) => lines.find((l) => l.includes(words));

describe("check", () => {
  it("check_reports_every_item", async () => {
    const { w } = await ready();
    const first = await run(w);
    expect(first.lines.filter((l) => !l.startsWith("ok"))).toEqual([
      expect.stringMatching(/^WARN +the release version is reported/),
      "address https://librecanon-acme.team.workers.dev",
    ]); // private: the version needs a sign-in
    expect(first.missing).toBe(0);
    w.script("librecanon-acme")!.secrets.delete("CF_ACCESS_TOKEN");
    const broken = await run(w);
    expect(broken.missing, "CF_ACCESS_TOKEN missing must fail the check").toBe(1);
    expect(line(broken.lines, "CF_ACCESS_TOKEN")!.startsWith("MISSING")).toBe(true);
    await putSecret(w.c, "librecanon-acme", "CF_ACCESS_TOKEN", "x");
    expect(
      (await run(w, (async () => new Response("", { status: 401 })) as typeof fetch)).missing,
      "the Worker's own refusal is not proof of Access",
    ).toBeGreaterThan(0);
    expect(
      (
        await run(w, (async () => {
          throw new TypeError("offline");
        }) as typeof fetch)
      ).missing,
    ).toBeGreaterThan(0);
  });

  it("a probe that cannot run is MISSING, not a crash", async () => {
    const { w } = await ready();
    w.state.policies.length = 0; // the policy the site names is gone
    const out = await run(w);
    expect(out.missing).toBeGreaterThan(0);
    expect(line(out.lines, "belongs to this instance's application only")!.startsWith("MISSING")).toBe(true);
  });

  it("a public instance passes; its version is reported", async () => {
    const { w } = await ready("public");
    const http = (async (url: string) =>
      url.endsWith("/api/members") ? signedOut(url) : new Response('{"engine":"abc"}', { status: 200 })) as unknown as typeof fetch;
    const out = await run(w, http);
    expect(out.missing).toBe(0);
    expect(out.lines.filter((l) => l.startsWith("WARN"))).toEqual([]);
  });

  it("the placeholder is MISSING: the first deploy has not happened", async () => {
    const { w } = await ready();
    w.release("librecanon-acme", "placeholder");
    const out = await run(w);
    expect(line(out.lines, "the first deploy has happened")!.startsWith("MISSING")).toBe(true);
  });

  it("a missing updater is a WARN, a five-minute cron a WARN, and an active setup token a WARN", async () => {
    const { w } = await ready();
    w.state.tokens.push({ id: "s", name: "librecanon-acme-setup", value: "v", status: "active", policies: [] });
    w.script("librecanon-acme-updater")!.crons = ["*/5 * * * *"];
    let out = await run(w);
    expect(out.missing).toBe(0);
    expect(line(out.lines, "delete the setup token")!.startsWith("WARN")).toBe(true);
    expect(line(out.lines, "every five minutes")!.startsWith("WARN")).toBe(true);
    w.state.scripts.delete("librecanon-acme-updater");
    out = await run(w);
    expect(line(out.lines, "updates are off: run setup to turn them on again")!.startsWith("WARN")).toBe(true);
    expect(out.missing).toBe(0);
  });

  it("minted tokens must exist and be active", async () => {
    const { w } = await ready();
    w.state.tokens.find((t) => t.name === "librecanon-acme-updater")!.status = "disabled";
    w.state.tokens.splice(
      w.state.tokens.findIndex((t) => t.name === "librecanon-acme-worker"),
      1,
    );
    const out = await run(w);
    expect(out.lines.filter((l) => l.startsWith("MISSING") && l.includes("token exists"))).toHaveLength(2);
  });

  it("the updater's last record, every case (check_reports_the_updater)", async () => {
    const { w, kv } = await ready();
    const store = w.state.kv.find((k) => k.id === kv)!.values;
    const cases: [object | string | null, string, string][] = [
      [null, "WARN", "has not recorded a run yet"],
      ["not json", "MISSING", "unreadable"],
      [{ ...GOOD, at: "2026-12-09T10:00:00" }, "MISSING", "unreadable"],
      [{ ...GOOD, at: "2026-12-09" }, "MISSING", "unreadable"],
      [GOOD, "ok", "went well"],
      [{ ...GOOD, at: ago(3 * 24 * 3600_000) }, "WARN", "the updater has stopped running: run setup again"],
      [{ ...GOOD, outcome: "error", failures: 1, reason: "release.json answered 404" }, "MISSING", "error (release.json answered 404)"],
      [{ ...GOOD, outcome: "rolled back" }, "MISSING", "rolled back"],
      [{ ...GOOD, outcome: "reinstall" }, "MISSING", "reinstall"],
      [{ ...GOOD, healthy: false }, "MISSING", "the site did not answer"],
    ];
    for (const [last, status, words] of cases) {
      store.delete("last");
      if (last !== null) store.set("last", typeof last === "string" ? last : JSON.stringify(last));
      const out = await run(w);
      const l = out.lines.find((x) => /updater's last run|updater has/.test(x))!;
      expect(l.startsWith(status.padEnd(7)) && l.includes(words), JSON.stringify([last, l])).toBe(true);
      expect(out.missing > 0).toBe(status === "MISSING");
      expect(out.lines.some((x) => x.includes("the updater holds the updater token"))).toBe(true);
    }
    w.script("librecanon-acme-updater")!.secrets.delete("CF_DEPLOY_TOKEN");
    store.set("last", JSON.stringify(GOOD));
    const out = await run(w);
    expect(out.missing).toBe(1);
    expect(line(out.lines, "holds the updater token")!.startsWith("MISSING")).toBe(true);
  });

  it("updaterLast alone", () => {
    expect(updaterLast(JSON.stringify(GOOD), NOW)[0]).toBe("ok");
  });
});
