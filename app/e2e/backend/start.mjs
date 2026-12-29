// Starts the real Worker for the backend e2e: a fresh local D1 (nothing remote, nothing persisted outside .e2e-state), the schema, one
// admin, and `wrangler dev` serving the built app from dist/. Access is the stub in access-stub.mjs. Run `npm run build` first.
// With `--lived-in` the database instead gets fixtures/lived-in.sql (a round of real use, admin included) and only crawl.spec.ts (playwright.lived-in.config.ts) and site-shots.ts (playwright.shots.config.ts) run against it.
// CRAWL_STATE names another of the crawl's databases in fixtures/ (crawl.spec.ts lists them). CRAWL_STATE=generated takes the file
// CRAWL_SQL names, one that worker/sequences.test.ts wrote (CRAWL_OUT).
// Set it for the one command, never exported: `npm run site:shots` starts this script too.
import { execFileSync, spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { rmSync } from "node:fs";
import { ADMIN_EMAIL, AUDIENCE, ISSUER, KEY, STATE } from "./constants.mjs";

const fingerprint = (email) => createHmac("sha256", KEY).update(email.trim().toLowerCase()).digest("hex");
const wrangler = (...args) => execFileSync("npx", ["wrangler", ...args], { stdio: "inherit" });

const livedIn = process.argv.includes("--lived-in");
const crawled = process.env.CRAWL_STATE ?? "lived-in";
if (livedIn && crawled === "generated" && !process.env.CRAWL_SQL)
  throw new Error("CRAWL_STATE=generated needs CRAWL_SQL, the database to crawl");

rmSync(STATE, { recursive: true, force: true });
wrangler("d1", "execute", "librecanon", "--local", "--persist-to", STATE, "--file", "worker/schema.sql");
const data = livedIn
  ? ["--file", crawled === "generated" ? process.env.CRAWL_SQL : `../fixtures/${crawled}.sql`]
  : [
      "--command",
      `INSERT INTO members (fingerprint, name, admin, created_at) VALUES ('${fingerprint(ADMIN_EMAIL)}', 'E2E Admin', 1, '2026-11-18T00:00:00Z')`,
    ];
wrangler("d1", "execute", "librecanon", "--local", "--persist-to", STATE, ...data);

const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
spawn(
  "npx",
  [
    "wrangler",
    "dev",
    "e2e/backend/worker.ts",
    "--local",
    "--port",
    "8788",
    "--ip",
    "127.0.0.1",
    "--persist-to",
    STATE,
    "--var",
    `TEAM_DOMAIN:${ISSUER}`,
    "--var",
    `POLICY_AUD:${AUDIENCE}`,
    "--var",
    `FINGERPRINT_KEY:${KEY}`,
    "--var",
    "CF_ACCESS_TOKEN:",
    "--var",
    "CF_ACCESS_POLICY_ID:",
    "--var",
    "CF_ACCOUNT_ID:",
    "--define",
    `__ENGINE_VERSION__:"${sha}"`,
  ],
  { stdio: "inherit" },
).on("exit", (code) => process.exit(code ?? 0));
