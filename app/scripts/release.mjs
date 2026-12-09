// Builds the release archive an organization deploys with tools/setup_instance.py (SPEC.md §15: an instance never needs engine source).
// Run from app/: node scripts/release.mjs <outdir> [name]. Writes <outdir>/<name>.tar.gz and SHA256SUMS. It builds the site itself, as the
// same version as the Worker; type-checking first is the caller's job.
// The folder holds the built site (without the demo fixture in dist/data), the prebuilt Worker with its engine version defined, the schema,
// the database steps (steps.json), the bundled add-member script, the setup tool, SETUP.md and LICENSE; no texts, seeds or fixtures.
// Beside it, <outdir>/feed/ is what the updater Worker reads from the release host (#140): release.json and the files it names.
import { execFileSync } from "node:child_process";
import {
  cpSync,
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { extname, join, relative, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { statements } from "./statements.mts"; // shared with worker/steps.test.ts, which checks the same statements

const app = resolve(import.meta.dirname, "..");
const repo = resolve(app, "..");
const out = resolve(process.argv[2] ?? join(repo, "release"));
const name = process.argv[3] ?? "librecanon-release";
if (!/^[\w.-]+$/.test(name)) throw new Error("the release name may hold only letters, digits, dot, underscore and hyphen");
const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
// What the Worker reports (SPEC §15): the release tag when release.yml passes one, else the revision it was built from.
const version = process.env.RELEASE_TAG || sha;
// A tag that is not vN.N.N is neither a release nor a commit to setup_instance.py and the updater (Decision 3), so no archive is built for it.
if (process.env.RELEASE_TAG && !/^v\d+\.\d+\.\d+$/.test(version)) throw new Error(`RELEASE_TAG must look like v1.2.3, not ${version}`);
if (!/^[\w.-]+$/.test(version)) throw new Error("RELEASE_TAG may hold only letters, digits, dot, underscore and hyphen");
const sh = (cmd, args, cwd = app) => execFileSync(cmd, args, { cwd, stdio: "inherit", env: { ...process.env, COPYFILE_DISABLE: "1" } }); // no macOS ._ files in the tar

const dir = join(out, name);
rmSync(dir, { recursive: true, force: true });
mkdirSync(join(dir, "worker"), { recursive: true });
process.env.RELEASE_TAG = version; // vite.config.ts bakes it into the page
sh("npx", ["vite", "build", "--outDir", join(dir, "dist"), "--emptyOutDir", "-l", "warn"]);
rmSync(join(dir, "dist", "data"), { recursive: true, force: true }); // the demo and test fixture is never part of a site (SPEC §10)

// Database steps (SPEC §15): every app/worker/steps/*.sql but base.sql, in name order, as statements. The base is what they start from:
// the frozen base.sql once it exists, else schema.sql, so an in-place schema edit changes it (CLAUDE.md "Pre-release").
const stepsDir = join(app, "worker/steps");
const stepFiles = existsSync(stepsDir)
  ? readdirSync(stepsDir)
      .filter((f) => f.endsWith(".sql") && f !== "base.sql")
      .sort()
  : [];
const steps = stepFiles.map((f) => {
  if (!/^\d{4}-[a-z0-9-]+\.sql$/.test(f)) throw new Error(`app/worker/steps/${f} is not named NNNN-name.sql`);
  const sql = statements(readFileSync(join(stepsDir, f), "utf8"));
  if (sql.length === 0) throw new Error(`app/worker/steps/${f} holds no statement`);
  return { id: f.slice(0, -4), sql };
});
const baseFile = existsSync(join(stepsDir, "base.sql")) ? join(stepsDir, "base.sql") : join(app, "worker/schema.sql");
const base = `base-${createHash("sha256").update(readFileSync(baseFile)).digest("hex").slice(0, 16)}`;
const schemaIds = [base, ...steps.map((x) => x.id)];

const bundle = mkdtempSync(join(tmpdir(), "librecanon-worker-"));
// --assets: wrangler.toml names app/dist, which a clean checkout does not have
sh("npx", [
  "wrangler",
  "deploy",
  "--dry-run",
  "--assets",
  join(dir, "dist"),
  "--outdir",
  bundle,
  "--define",
  `__ENGINE_VERSION__:${JSON.stringify(version)}`,
  "--define",
  `__SCHEMA_IDS__:${JSON.stringify(schemaIds)}`, // a JSON array; the Worker's health check (Task 4) compares schema_steps with it (Decision 6)
]);
cpSync(join(bundle, "index.js"), join(dir, "worker", "index.js"));
rmSync(bundle, { recursive: true, force: true });

// The updater, bundled the way the Worker is (it only builds; the instance's updater is deployed by setup_instance.py). The feed takes the
// compatibility date of both Workers from wrangler.toml, so the updater's own config must not drift from it.
const dateOf = (file) => readFileSync(join(app, file), "utf8").match(/^compatibility_date\s*=\s*"([^"]*)"/m)?.[1];
if (dateOf("wrangler.updater.toml") !== dateOf("wrangler.toml"))
  throw new Error("wrangler.updater.toml and wrangler.toml have different compatibility_date");
const updaterBundle = mkdtempSync(join(tmpdir(), "librecanon-updater-"));
sh("npx", [
  "wrangler",
  "deploy",
  "--dry-run",
  "-c",
  "wrangler.updater.toml",
  "--outdir",
  updaterBundle,
  "--define",
  `__ENGINE_VERSION__:${JSON.stringify(version)}`,
]);
mkdirSync(join(dir, "updater"), { recursive: true });
cpSync(join(updaterBundle, "index.js"), join(dir, "updater", "index.js"));
rmSync(updaterBundle, { recursive: true, force: true });

sh("npx", ["vite", "build", "-c", "vite.member.config.ts", "-l", "silent"]);
cpSync(join(app, "dist-scripts/member/add-member.js"), join(dir, "add-member.js"));
cpSync(join(app, "worker/schema.sql"), join(dir, "schema.sql"));
writeFileSync(join(dir, "steps.json"), `${JSON.stringify(steps)}\n`); // what `setup_instance.py deploy` applies to an instance that lacks them (SPEC §15); the same array as release.json's
cpSync(join(repo, "tools/setup_instance.py"), join(dir, "setup_instance.py"));
cpSync(join(repo, "SETUP.md"), join(dir, "SETUP.md"));
cpSync(join(repo, "LICENSE"), join(dir, "LICENSE"));
// The exact wrangler this release was built and tested with (setup_instance.py runs `npx wrangler@<this>`), and what the engine's own
// wrangler.toml fixes, so the instance's generated config never falls behind it.
const wranglerVersion = JSON.parse(readFileSync(join(app, "node_modules/wrangler/package.json"), "utf8")).version;
const config = readFileSync(join(app, "wrangler.toml"), "utf8");
const setting = (key, fallback) => {
  const m = config.match(new RegExp(`^${key}\\s*=\\s*("[^"]*"|\\[[^\\]]*\\])`, "m"));
  if (m) return JSON.parse(m[1]);
  if (fallback !== undefined) return fallback;
  throw new Error(`wrangler.toml has no ${key}`);
};
// Empty for a local build; otherwise the folder the updater appends `release.json` to, so it must end in a slash.
const releaseUrl = process.env.RELEASE_URL ?? "";
if (releaseUrl && !/^https:\/\/[^\s?#]+\/$/.test(releaseUrl))
  throw new Error("RELEASE_URL must be empty or an https:// address ending in /");
const engine = {
  version,
  compatibility_date: setting("compatibility_date"),
  compatibility_flags: setting("compatibility_flags", []),
  run_worker_first: setting("run_worker_first"),
  releases: releaseUrl, // where an instance's updater reads release.json (SPEC §15)
  base,
  steps: steps.map((x) => x.id),
};
const { allowScripts } = JSON.parse(readFileSync(join(app, "package.json"), "utf8")); // the install scripts approved here, so `npm ci` there is quiet too
writeFileSync(
  join(dir, "package.json"),
  `${JSON.stringify({ private: true, type: "module", allowScripts, devDependencies: { wrangler: wranglerVersion }, engine }, null, 2)}\n`,
);

// Locks wrangler's own dependencies too, at the versions tested here: the app's lockfile, pruned to what that package.json needs
// (offline, so nothing is resolved afresh). setup_instance.py installs from it with `npm ci`.
cpSync(join(app, "package-lock.json"), join(dir, "package-lock.json"));
sh("npm", ["install", "--package-lock-only", "--offline", "--ignore-scripts", "--no-audit", "--no-fund"], dir);

// The feed: what the updater reads. Each site file is stored base64 under site-<hash>.b64 (hash = 32 hex of SHA-256 over that text plus the
// extension), so the updater uploads it to Cloudflare as it is. _headers travels as text inside the Worker's metadata, not as a site file.
const feed = join(out, "feed");
rmSync(feed, { recursive: true, force: true });
mkdirSync(feed, { recursive: true });
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const TYPES = {
  html: "text/html",
  js: "text/javascript",
  css: "text/css",
  svg: "image/svg+xml",
  woff2: "font/woff2",
  json: "application/json",
  txt: "text/plain",
  ico: "image/x-icon",
  png: "image/png",
  webmanifest: "application/manifest+json",
};
const site = {};
const dist = join(dir, "dist");
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
for (const file of walk(dist).sort()) {
  const path = `/${relative(dist, file).split(sep).join("/")}`;
  if (path === "/_headers") continue;
  const ext = extname(file).slice(1);
  if (!TYPES[ext]) throw new Error(`release.mjs has no content type for .${ext} (${path})`);
  const text = readFileSync(file).toString("base64");
  const hash = sha256(text + ext).slice(0, 32);
  writeFileSync(join(feed, `site-${hash}.b64`), text);
  site[path] = { hash, size: statSync(file).size, type: TYPES[ext], file: `site-${hash}.b64`, sha256: sha256(text) };
}
const feedFile = (file, source) => {
  cpSync(source, join(feed, file));
  return { file, sha256: sha256(readFileSync(source)), module: "index.js" };
};
const compat = { compatibility_date: engine.compatibility_date, compatibility_flags: engine.compatibility_flags };
writeFileSync(
  join(feed, "release.json"),
  `${JSON.stringify(
    {
      v: 1,
      version,
      security: process.env.RELEASE_SECURITY === "1",
      reinstall: process.env.RELEASE_REINSTALL === "1",
      base,
      steps,
      site,
      app: {
        ...feedFile("worker.js", join(dir, "worker/index.js")),
        metadata: {
          main_module: "index.js",
          ...compat,
          bindings: [{ type: "assets", name: "ASSETS" }],
          assets: { config: { run_worker_first: engine.run_worker_first, _headers: readFileSync(join(dist, "_headers"), "utf8") } },
        },
      },
      updater: { ...feedFile("updater.js", join(dir, "updater/index.js")), metadata: { main_module: "index.js", ...compat, bindings: [] } },
    },
    null,
    2,
  )}\n`,
);

const tarball = `${name}.tar.gz`;
sh("tar", ["-czf", join(out, tarball), "-C", out, name], out);
const hash = createHash("sha256");
for await (const chunk of createReadStream(join(out, tarball))) hash.update(chunk);
writeFileSync(join(out, "SHA256SUMS"), `${hash.digest("hex")}  ${tarball}\n`);
console.log(`${join(out, tarball)} (engine ${version})`);
