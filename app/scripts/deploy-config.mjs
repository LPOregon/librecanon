// Match Worker routing and visibility to the trusted instance checkout (SPEC §10).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { load } from "js-yaml";

const app = process.cwd();
const redirectDir = resolve(app, ".wrangler/deploy");
await mkdir(redirectDir, { recursive: true });
const redirect = (configPath) => writeFile(resolve(redirectDir, "config.json"), JSON.stringify({ configPath }));
// An interrupted or failed generation must never leave a prior public config active.
await redirect("../../wrangler.toml");
const source = await readFile(resolve(app, "wrangler.toml"), "utf8");
let text;
try {
  text = await readFile(resolve(process.env.GITHUB_WORKSPACE || resolve(app, ".."), "librecanon.yml"), "utf8");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
let doc;
try {
  doc = text === undefined ? undefined : load(text);
} catch {
  throw new Error("librecanon.yml: invalid YAML");
}
if (text !== undefined && (!doc || typeof doc !== "object" || Array.isArray(doc))) throw new Error("librecanon.yml: expected a mapping");
// Keep in sync with INSTANCE_FORMAT_V in src/core/read.ts; absent v means 1.
if (doc && doc.v !== undefined && doc.v !== 1) throw new Error("librecanon.yml: unsupported format version");
const value = doc?.visibility;
if (value === "redacted") throw new Error("librecanon.yml: redacted snapshot projection is not implemented");
const visibility = value === "public" ? "public" : "private";
function replaceOnce(input, from, to) {
  if (input.split(from).length !== 2) throw new Error("wrangler.toml has unexpected visibility configuration");
  return input.replace(from, to);
}
let output = replaceOnce(source, 'run_worker_first = ["/api/*", "/data/*"]', `run_worker_first = ["/api/*"${visibility === "private" ? ', "/data/*"' : ""}]`);
output = replaceOnce(output, 'VISIBILITY = "private"', `VISIBILITY = "${visibility}"`);
await writeFile(resolve(app, "wrangler.generated.toml"), output);
await redirect("../../wrangler.generated.toml");
