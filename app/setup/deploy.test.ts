import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ensureDatabase } from "./database";
import { deployFeed } from "./deploy";
import { ensureSite } from "./workers";
import { BASE, STEPS, pkg, refused, world } from "./testkit";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const ACCESS = { host: "h", teamDomain: "https://team.cloudflareaccess.com", aud: "aud", policyId: "p" };

/** A feed of one worker and two site files, like release.mjs writes it. */
function feed(version: string, tamper = false): string {
  const dir = mkdtempSync(join(tmpdir(), "feed-"));
  mkdirSync(dir, { recursive: true });
  const index = Buffer.from("<html></html>").toString("base64");
  const css = Buffer.from("body{}").toString("base64");
  writeFileSync(join(dir, "worker.js"), "export default {}");
  writeFileSync(join(dir, "site-aaaa.b64"), index);
  writeFileSync(join(dir, "site-bbbb.b64"), tamper ? "changed" : css);
  const file = (f: string, t: string, text: string, h: string) => ({
    hash: h.repeat(8).slice(0, 32),
    size: 5,
    type: t,
    file: f,
    sha256: sha(text),
  });
  writeFileSync(
    join(dir, "release.json"),
    JSON.stringify({
      v: 1,
      version,
      security: false,
      reinstall: false,
      base: BASE,
      steps: STEPS,
      site: { "/index.html": file("site-aaaa.b64", "text/html", index, "a"), "/a.css": file("site-bbbb.b64", "text/css", css, "b") },
      app: {
        file: "worker.js",
        sha256: sha("export default {}"),
        module: "index.js",
        metadata: {
          main_module: "index.js",
          compatibility_date: "2030-01-02",
          compatibility_flags: [],
          bindings: [{ type: "assets", name: "ASSETS" }],
        },
      },
      updater: {
        file: "worker.js",
        sha256: sha("export default {}"),
        module: "index.js",
        metadata: { main_module: "index.js", bindings: [] },
      },
    }),
  );
  return dir;
}

async function ready() {
  const w = world();
  const p = pkg();
  const { id } = await ensureDatabase(w.c, "acme", p);
  await ensureSite(w.c, "acme", id, ACCESS, p.engine);
  w.db("librecanon-acme").exec("DELETE FROM schema_steps WHERE id = '0002-second'");
  return w;
}

describe("deployFeed", () => {
  it("applies the missing step, uploads, makes a version that inherits the bindings and deploys it, in that order", async () => {
    const w = await ready();
    const sha40 = "0123456789abcdef0123456789abcdef01234567";
    const id = await deployFeed(w.c, w.state.token, "acme", feed(sha40), pkg().schema, w.fetch);
    const calls = w.state.requests.map((r) => `${r.method} ${r.path.replace(/^\/accounts\/acct/, "").replace(/\/librecanon-acme/, "")}`);
    const at = (needle: string) => calls.findIndex((x) => x.includes(needle));
    const order = ["/d1/database/", "assets-upload-session", "/workers/assets/upload", "/versions", "/deployments"].map((n) =>
      calls.findLastIndex((x) => x.includes(n) && (n !== "/deployments" || x.startsWith("POST"))),
    );
    expect(order).toEqual([...order].sort((x, y) => x - y));
    expect(at("assets-upload-session")).toBeGreaterThan(-1);
    const s = w.script("librecanon-acme")!;
    expect(s.live).toBe(id);
    const v = s.versions.find((x) => x.id === id)!;
    expect(v.tag).toBe(sha40.slice(0, 12));
    expect(v.bindings.map((b) => b.name)).toEqual(expect.arrayContaining(["DB", "WRITE_LIMIT", "TEAM_DOMAIN"]));
    expect(w.db("librecanon-acme").prepare("SELECT 1 FROM sqlite_master WHERE name = 'b'").all()).toHaveLength(0); // a commit build applies no steps, only takes the base
    expect(JSON.stringify(w.state.requests)).not.toContain(w.state.token);
  });

  it("a release's missing steps are applied before the upload", async () => {
    const w = await ready();
    await deployFeed(w.c, w.state.token, "acme", feed("v1.2.3"), pkg().schema, w.fetch);
    expect(w.db("librecanon-acme").prepare("SELECT 1 FROM sqlite_master WHERE name = 'b'").all()).toHaveLength(1);
  });

  it("a file whose SHA-256 differs is refused before any write", async () => {
    const w = await ready();
    const n = w.state.requests.length;
    await refused(deployFeed(w.c, w.state.token, "acme", feed("v1.2.3", true), pkg().schema, w.fetch), "does not match its listed SHA-256");
    expect(w.state.requests.length).toBe(n);
  });

  it("refuses when the Worker is absent", async () => {
    const w = world();
    await refused(deployFeed(w.c, w.state.token, "acme", feed("v1.2.3"), pkg().schema, w.fetch), "run setup first");
  });
});
