import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { engineVersion } from "../scripts/engine-version.mjs";

it("identifies the engine checkout when invoked from another repository", () => {
  const engine = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const dir = mkdtempSync(join(tmpdir(), "engine-version-"));
  const previous = process.cwd();
  try {
    execFileSync("git", ["init", "-q", dir]);
    execFileSync("git", [
      "-C",
      dir,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "instance",
    ]);
    process.chdir(dir);
    expect(engineVersion()).toBe(engine);
  } finally {
    process.chdir(previous);
    rmSync(dir, { recursive: true, force: true });
  }
});
