import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const app = resolve(process.cwd(), process.cwd().endsWith("/app") ? "." : "app");
const script = join(app, "scripts/deploy-config.mjs");
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "private-data-config-"));
  const dir = join(root, "engine", "app");
  mkdirSync(dir, { recursive: true });
  copyFileSync(join(app, "wrangler.toml"), join(dir, "wrangler.toml"));
  return { root, dir };
}
function run(dir: string, workspace?: string) {
  const env = { ...process.env };
  delete env.GITHUB_WORKSPACE;
  if (workspace) env.GITHUB_WORKSPACE = workspace;
  return spawnSync(process.execPath, [script], { cwd: dir, env, encoding: "utf8" });
}
function config(dir: string) {
  const redirect = JSON.parse(readFileSync(join(dir, ".wrangler/deploy/config.json"), "utf8")) as { configPath: string };
  return readFileSync(resolve(dir, ".wrangler/deploy", redirect.configPath), "utf8");
}
describe("deployment visibility", () => {
  it.each([["public", false], ["private", true], ["unknown", true]])("matches %s routing and Worker setting", (visibility, guarded) => {
    const { root, dir } = fixture();
    writeFileSync(join(root, "librecanon.yml"), `visibility: ${visibility}\n`);
    expect(run(dir, root).status).toBe(0);
    const out = config(dir);
    expect(out).toMatch(new RegExp(`VISIBILITY = "${guarded ? "private" : visibility}"`));
    expect(out.includes('"/data/*"')).toBe(guarded);
  });
  it("defaults absent config and unknown values to private from local instance root", () => {
    const { dir } = fixture();
    expect(run(dir).status).toBe(0);
    expect(config(dir)).toContain('VISIBILITY = "private"');
    expect(config(dir)).toContain('"/data/*"');
  });
  it("uses workspace configuration rather than the engine checkout", () => {
    const { root, dir } = fixture();
    writeFileSync(join(root, "engine", "librecanon.yml"), "visibility: public\n");
    writeFileSync(join(root, "librecanon.yml"), "visibility: private\n");
    expect(run(dir, root).status).toBe(0);
    expect(config(dir)).toContain('VISIBILITY = "private"');
    expect(run(dir).status).toBe(0);
    expect(config(dir)).toContain('VISIBILITY = "public"');
  });
  it("refuses redacted builds until API snapshot projection is implemented", () => {
    const { root, dir } = fixture();
    writeFileSync(join(root, "librecanon.yml"), "visibility: public\n");
    expect(run(dir, root).status).toBe(0);
    writeFileSync(join(root, "librecanon.yml"), "visibility: redacted\n");
    const result = run(dir, root);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("redacted snapshot projection is not implemented");
    expect(config(dir)).toContain('"/data/*"');
  });
  it.each(["v: 2\nvisibility: public\n", "- public\n"])("refuses unsupported version or nonmapping configuration", (input) => {
    const { root, dir } = fixture();
    writeFileSync(join(root, "librecanon.yml"), "visibility: public\n");
    expect(run(dir, root).status).toBe(0);
    writeFileSync(join(root, "librecanon.yml"), input);
    expect(run(dir, root).status).not.toBe(0);
    expect(config(dir)).toContain('"/data/*"');
  });
  it("fails malformed configuration and invalidates any earlier public redirect", () => {
    const { root, dir } = fixture();
    writeFileSync(join(root, "librecanon.yml"), "visibility: public\n");
    expect(run(dir, root).status).toBe(0);
    writeFileSync(join(root, "librecanon.yml"), "visibility: [private-secret-sentinel\n");
    const result = run(dir, root);
    expect(result.status).not.toBe(0);
    expect(result.stderr).not.toContain("private-secret-sentinel");
    expect(result.stderr).toContain("librecanon.yml: invalid YAML");
    expect(config(dir)).toContain('"/data/*"');
  });
});
