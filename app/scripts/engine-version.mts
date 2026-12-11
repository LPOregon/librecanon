import { execFileSync } from "node:child_process";

export function engineVersion(): string {
  if (process.env["RELEASE_TAG"]) return process.env["RELEASE_TAG"]; // release.mjs: the page and the Worker must be one version
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: new URL(".", import.meta.url),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    if (process.env["CI"]) throw new Error("Cannot determine engine revision for the build");
    return "0.0.0-local";
  }
}

/** The day the built revision was committed (YYYY-MM-DD), shown beside the version in Admin; "" when git cannot say. */
export function engineDate(): string {
  try {
    return execFileSync("git", ["show", "-s", "--format=%cs", "HEAD"], {
      cwd: new URL(".", import.meta.url),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}
