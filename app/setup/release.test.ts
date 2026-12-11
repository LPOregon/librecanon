import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// release.mjs refuses before it builds anything, so these run in a moment.
const app = new URL("..", import.meta.url).pathname;
const release = (tag: string) => {
  const out = mkdtempSync(join(tmpdir(), "release-guard-"));
  try {
    const r = spawnSync("node", ["scripts/release.mjs", out], { cwd: app, encoding: "utf8", env: { ...process.env, RELEASE_TAG: tag } });
    return { status: r.status, stderr: r.stderr, built: existsSync(join(out, "npm")) };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
};

describe("release.mjs guards", () => {
  it("refuses a tag that is not vN.N.N", () => {
    const r = release("v1.2");
    expect([r.status === 0, r.built]).toEqual([false, false]);
    expect(r.stderr).toContain("RELEASE_TAG must look like v1.2.3");
  });

  // Decision 10: a release tag publishes an immutable npm version, so the base must be frozen first.
  it.skipIf(existsSync(join(app, "worker/steps/base.sql")))("refuses a release tag while app/worker/steps/base.sql is absent", () => {
    const r = release("v1.2.3");
    expect([r.status === 0, r.built]).toEqual([false, false]);
    expect(r.stderr).toContain("app/worker/steps/base.sql is missing");
  });
});
