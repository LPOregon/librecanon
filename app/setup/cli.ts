import { parseArgs } from "node:util";
import { checkSetupToken, ensureToken, PERMISSIONS } from "./tokens";
import { check } from "./check";
import { ApiError } from "../updater/cloudflare";
import { SetupError, cf, type Cf } from "./cf";
import { dbName, ensureDatabase, type Pkg } from "./database";
import { deployFeed } from "./deploy";
import { ensureAccess, type Visibility } from "./access";
import { checkRestoreKey, ensureKey } from "./members";
import { ensureSite, ensureUpdater, firstDeploy, liveVersion, putSecret, secretNames, siteName } from "./workers";

// The `librecanon` command (SPEC.md §15, "Instance setup"). Everything it needs from the outside comes in through `Io`, so the tests run it on a fake account.

export type Io = {
  env: NodeJS.ProcessEnv;
  out(line: string): void;
  err(line: string): void;
  fetch: typeof fetch;
  /** The package's own files, read beside setup.js. */
  pkg(): { pkg: Pkg; updaterJs: string };
  /** The address of the first admin: MEMBER_EMAIL, else a prompt with echo off. Asked at most once per run. */
  email(): Promise<string>;
  now(): number;
  sleep(ms: number): Promise<void>;
};

const USAGE = `usage: librecanon <command> --org <name>
  setup   [--admin-name NAME] [--new-admin] [--restore-key BACKUP] [--visibility private|public|redacted] [--hostname HOST]
  access  [--visibility private|public|redacted] [--hostname HOST]
  check
  deploy  --feed DIR    (development only: deploys a locally built feed)
Reads CLOUDFLARE_API_TOKEN (and CLOUDFLARE_ACCOUNT_ID when the token sees more than one account) from the environment.`;

// Not `<org>-updater`: its Worker would take the name of <org>'s updater (workers.ts updaterName) and replace it.
const SLUG = /^(?!.*-updater$)[a-z0-9][a-z0-9-]{1,30}$/;
const RELEASE_URL = /^https:\/\/[^\s?#"]+\/$/; // the folder holding release.json: the updater appends the file name
const FIRST_DEPLOY_WAIT = "the first deploy has not happened yet: run setup again (it resumes where it stopped)";

class Usage extends Error {}

export async function main(argv: string[], io: Io): Promise<number> {
  try {
    return await run(argv, io);
  } catch (e) {
    if (e instanceof Usage) {
      io.err(`librecanon: ${e.message}\n${USAGE}`);
      return 2;
    }
    // Only fixed messages reach the operator: an API error names the call and Cloudflare's error code, never a body or a token.
    io.err(
      `librecanon: ${e instanceof SetupError || e instanceof ApiError ? e.message : "unexpected error"}${e instanceof SetupError ? "" : " (run check, then run setup again)"}`,
    );
    return 1;
  }
}

async function run(argv: string[], io: Io): Promise<number> {
  let parsed: ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (e) {
    throw new Usage((e as Error).message);
  }
  const { values: v, positionals } = parsed;
  if (v.help) {
    io.out(USAGE);
    return 0;
  }
  const command = positionals[0];
  if (positionals.length !== 1 || !["setup", "access", "check", "deploy"].includes(command!))
    throw new Usage("give one command: setup, access, check or deploy");
  const org = v.org ?? "";
  if (!SLUG.test(org))
    throw new Usage("--org is the organization's short name: 2 to 31 lowercase letters, digits or hyphens, not ending in -updater");
  const visibility = v.visibility as Visibility | undefined;
  if (visibility && !["private", "public", "redacted"].includes(visibility)) throw new Usage("--visibility is private, public or redacted");
  if (command === "deploy" && !v.feed) throw new Usage("deploy needs --feed DIR");

  const token = io.env["CLOUDFLARE_API_TOKEN"];
  if (!token) throw new SetupError("set CLOUDFLARE_API_TOKEN (the setup token; SETUP.md, Before you start)");
  let account = io.env["CLOUDFLARE_ACCOUNT_ID"];
  if (!account) {
    const accounts = await cf("", token, io.fetch).list("/accounts");
    if (accounts.length !== 1) throw new SetupError("set CLOUDFLARE_ACCOUNT_ID (the token sees more than one account, or none)");
    account = String(accounts[0].id);
  }
  const c = cf(account, token, io.fetch);
  const say = (line: string) => io.out(line);
  let asked: Promise<string> | undefined;
  const email = () => (asked ??= io.email()); // one answer for the sign-in list and the first admin

  if (command === "check") return report(await check(c, org, io.fetch), io);
  if (command === "deploy") {
    const id = await deployFeed(c, token, org, v.feed!, io.pkg().pkg.schema, io.fetch);
    say(`deployed ${id}`);
    return 0;
  }

  const { pkg, updaterJs } = io.pkg();
  if (command === "access") {
    const db = await databaseId(c, org);
    const a = await ensureAccess(c, org, { email, visibility, hostname: v.hostname });
    if (!(await liveVersion(c, siteName(org)))) throw new SetupError("the site Worker does not exist: run setup first");
    await ensureSite(c, org, db, a, pkg.engine, v.hostname); // brings the site's plain-text bindings and workers.dev setting to what Access now says
    say(`access: in place for https://${a.host}`);
    return 0;
  }

  // setup
  const releases = v["release-url"] ?? pkg.engine.releases;
  if (!releases) throw new SetupError("this package names no place to read releases from");
  if (!RELEASE_URL.test(releases)) throw new SetupError("the release address must be an https address ending in /");
  await checkSetupToken(c);
  // Before anything is created or changed: a wrong key, address or file is only a typo while the instance is as it was.
  const restore = v["restore-key"]
    ? await checkRestoreKey({ adminName: v["admin-name"], email, env: io.env }, v["restore-key"])
    : undefined;
  // A new site starts on this computer's time zone; ensureDatabase leaves an existing one as it is.
  const db = await ensureDatabase(c, org, pkg, Intl.DateTimeFormat().resolvedOptions().timeZone);
  say(`database: ${db.created ? "created" : "in place"}`);
  if (db.timeZone) say(`time zone: ${db.timeZone} (change it in Admin)`);
  const access = await ensureAccess(c, org, { email, visibility, hostname: v.hostname });
  say(`access: https://${access.host}`);
  const site = siteName(org);
  const state = await ensureSite(c, org, db.id, access, pkg.engine, v.hostname);
  say(`site: ${state === "placeholder" ? "waiting for its first release" : "running"}`);
  const key = await ensureKey(c, site, db.id, {
    adminName: v["admin-name"],
    newAdmin: v["new-admin"],
    restore,
    email,
    env: io.env,
    show: (k) => say(`Your FINGERPRINT_KEY (shown once; store it somewhere safe, it cannot be read back): ${k}`),
  });
  if (key.inPlace) say("key: in place");
  say(
    `worker token: ${await ensureToken(c, `librecanon-${org}-worker`, PERMISSIONS.worker, (await secretNames(c, site)).has("CF_ACCESS_TOKEN"), (t) => putSecret(c, site, "CF_ACCESS_TOKEN", t))}`,
  );
  const kv = await ensureUpdater(c, org, db.id, pkg.engine, updaterJs, releases);
  say("updater: in place");
  const last = await firstDeploy(c, org, kv, { now: io.now, sleep: io.sleep, say });
  if (last) {
    say(`first deploy: ${last.outcome} (${String(last.reason).slice(0, 200)})`);
    if (last.outcome !== "deployed") {
      say(
        last.outcome === "reinstall" || last.outcome === "none"
          ? "the updater will not try again by itself: see SETUP.md, Updating"
          : "the updater tries again each day, or run setup again to try at once",
      );
      return 1;
    }
  } else if (state === "placeholder") {
    say(FIRST_DEPLOY_WAIT);
    return 1;
  }
  const code = report(await check(c, org, io.fetch, io.now()), io);
  say("Delete the setup token in the dashboard now: it can make any token in the account.");
  return code;
}

const OPTIONS = {
  org: { type: "string" },
  "admin-name": { type: "string" },
  "new-admin": { type: "boolean" },
  "restore-key": { type: "string" },
  visibility: { type: "string" },
  hostname: { type: "string" },
  feed: { type: "string" },
  "release-url": { type: "string" }, // hidden: tests and tools/throwaway.sh only
  help: { type: "boolean" },
} as const;

function report(r: { lines: string[]; missing: number }, io: Io): number {
  for (const l of r.lines) io.out(l);
  return r.missing ? 1 : 0;
}

async function databaseId(c: Cf, org: string): Promise<string> {
  const db = (await c.list("/d1/database")).find((d) => d.name === dbName(org));
  if (!db) throw new SetupError("the database does not exist: run setup first");
  return String(db.uuid);
}
