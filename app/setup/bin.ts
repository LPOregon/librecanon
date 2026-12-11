import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { main } from "./cli";

// The entry of the bundle (setup.js): the real process, files beside it and a prompt with echo off. Not tested; cli.ts is.

const here = (name: string): string => fileURLToPath(new URL(name, import.meta.url));
const read = (name: string, fallback?: string): string => {
  try {
    return readFileSync(here(name), "utf8");
  } catch (e) {
    if (fallback !== undefined) return fallback;
    throw e;
  }
};

/** A line from the terminal with echo off; from a pipe, the first line. */
function askHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    process.stderr.write(question);
    const stdin = process.stdin;
    if (stdin.isTTY) stdin.setRawMode(true);
    let line = "";
    stdin.resume();
    stdin.setEncoding("utf8");
    const finish = (): void => {
      stdin.setRawMode?.(false);
      stdin.pause();
      stdin.off("data", onData);
      stdin.off("end", finish);
      process.stderr.write("\n");
      resolve(line.trim());
    };
    const onData = (chunk: string): void => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n" || ch === "\u0004") return finish();
        if (ch === "\u0003") {
          stdin.setRawMode?.(false); // leave the terminal as it was
          process.exit(130);
        }
        line = ch === "\u007f" ? line.slice(0, -1) : line + ch;
      }
    };
    stdin.on("data", onData);
    stdin.on("end", finish); // piped without a trailing newline
  });
}

process.exitCode = await main(process.argv.slice(2), {
  env: process.env,
  out: (l) => console.log(l),
  err: (l) => console.error(l),
  fetch,
  pkg: () => {
    const engine = JSON.parse(read("package.json")).engine;
    return { pkg: { engine, schema: read("schema.sql"), steps: read("steps.json", "") }, updaterJs: read("updater.js") };
  },
  email: async () => process.env["MEMBER_EMAIL"] || askHidden("First admin's email address (the sign-in list): "),
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
});
