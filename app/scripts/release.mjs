// Builds the release archive an organization deploys with tools/setup_instance.py (SPEC.md §15: an instance never needs engine source).
// Run from app/: node scripts/release.mjs <outdir> [name]. Writes <outdir>/<name>.tar.gz and SHA256SUMS. It builds the site itself, as the
// same version as the Worker; type-checking first is the caller's job.
// The folder holds the built site (without the demo fixture in dist/data), the prebuilt Worker with its engine version defined, the schema,
// the bundled add-member script, the setup tool, SETUP.md and LICENSE; no texts, seeds or fixtures.
import { execFileSync } from "node:child_process";
import { cpSync, createReadStream, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const app = resolve(import.meta.dirname, "..");
const repo = resolve(app, "..");
const out = resolve(process.argv[2] ?? join(repo, "release"));
const name = process.argv[3] ?? "librecanon-release";
if (!/^[\w.-]+$/.test(name)) throw new Error("the release name may hold only letters, digits, dot, underscore and hyphen");
const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
// What the Worker reports (SPEC §15): the release tag when release.yml passes one, else the revision it was built from.
const version = process.env.RELEASE_TAG || sha;
if (!/^[\w.-]+$/.test(version)) throw new Error("RELEASE_TAG may hold only letters, digits, dot, underscore and hyphen");
const sh = (cmd, args, cwd = app) => execFileSync(cmd, args, { cwd, stdio: "inherit", env: { ...process.env, COPYFILE_DISABLE: "1" } }); // no macOS ._ files in the tar

const dir = join(out, name);
rmSync(dir, { recursive: true, force: true });
mkdirSync(join(dir, "worker"), { recursive: true });
process.env.RELEASE_TAG = version; // vite.config.ts bakes it into the page
sh("npx", ["vite", "build", "--outDir", join(dir, "dist"), "--emptyOutDir", "-l", "warn"]);
rmSync(join(dir, "dist", "data"), { recursive: true, force: true }); // the demo and test fixture is never part of a site (SPEC §10)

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
]);
cpSync(join(bundle, "index.js"), join(dir, "worker", "index.js"));
rmSync(bundle, { recursive: true, force: true });

sh("npx", ["vite", "build", "-c", "vite.member.config.ts", "-l", "silent"]);
cpSync(join(app, "dist-scripts/member/add-member.js"), join(dir, "add-member.js"));
cpSync(join(app, "worker/schema.sql"), join(dir, "schema.sql"));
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
const engine = {
  version,
  compatibility_date: setting("compatibility_date"),
  compatibility_flags: setting("compatibility_flags", []),
  run_worker_first: setting("run_worker_first"),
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

const tarball = `${name}.tar.gz`;
sh("tar", ["-czf", join(out, tarball), "-C", out, name], out);
const hash = createHash("sha256");
for await (const chunk of createReadStream(join(out, tarball))) hash.update(chunk);
writeFileSync(join(out, "SHA256SUMS"), `${hash.digest("hex")}  ${tarball}\n`);
console.log(`${join(out, tarball)} (engine ${version})`);
