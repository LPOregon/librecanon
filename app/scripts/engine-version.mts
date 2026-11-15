import { execFileSync } from "node:child_process";

export function engineVersion(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: new URL(".", import.meta.url), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    if (process.env["CI"]) throw new Error("Cannot determine engine revision for the build");
    return "0.0.0-local";
  }
}
