import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { api, deploy, startUpload, uploadBucket, uploadVersion } from "../updater/cloudflare";
import type { Release } from "../updater/policy";
import { SetupError, type Cf } from "./cf";
import { COMMIT_SHA, dbName, syncSchema } from "./database";
import { liveVersion, siteName } from "./workers";

// `deploy --feed DIR` (development only, SPEC.md §15): deploys a locally built feed with the same calls the updater makes, for commit builds
// (which the updater skips) and the live gate. The Worker must already exist (run setup first).

const sha256 = (data: string | Buffer): string => createHash("sha256").update(data).digest("hex");

/** Answers the deployed version's id. `schema` is the package's schema.sql (a commit build rebuilds the database from it); `fetcher` is for tests. */
export async function deployFeed(
  c: Cf,
  token: string,
  org: string,
  feedDir: string,
  schema: string,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  let release: Release;
  try {
    release = JSON.parse(readFileSync(join(feedDir, "release.json"), "utf8")); // a commit build's version is a SHA: parseRelease would refuse it
  } catch {
    throw new SetupError("release.json is missing or unreadable: build the feed with npm --prefix app run release");
  }
  // Everything is read and checked before anything is written.
  const read = (file: string, sha: string): Buffer => {
    const body = readFileSync(join(feedDir, file));
    if (sha256(body) !== sha) throw new SetupError(`${file} does not match its listed SHA-256: build the feed again`);
    return body;
  };
  const module = read(release.app.file, release.app.sha256);
  const files = new Map(Object.values(release.site).map((f) => [f.hash, { ...f, body: read(f.file, f.sha256) }]));

  const script = siteName(org);
  const live = await liveVersion(c, script);
  if (!live) throw new SetupError("the site Worker does not exist: run setup first");
  const db = (await c.list("/d1/database")).find((d) => d.name === dbName(org));
  if (!db) throw new SetupError("the database does not exist: run setup first");
  const version = COMMIT_SHA.test(release.version) ? release.version.slice(0, 12) : release.version; // the tag only labels the version in the dashboard
  await syncSchema(c, String(db.uuid), {
    engine: { version: release.version, base: release.base },
    steps: JSON.stringify(release.steps),
    schema,
  });

  const a = api(c.accountId, token, fetcher);
  const session = await startUpload(a, script, release.site);
  let completion = "";
  for (const bucket of session.buckets) {
    const batch = bucket.map((hash) => {
      const f = files.get(hash);
      if (!f) throw new SetupError("Cloudflare asked for a file the feed lacks");
      return { hash, type: f.type, body: new Blob([new Uint8Array(f.body)]) };
    });
    completion = (await uploadBucket(a, session.jwt, batch)) || completion;
  }
  if (session.buckets.length && !completion)
    throw new SetupError("the asset upload returned no completion token: run check, then run deploy again");
  const id = await uploadVersion(a, script, release.app, new Blob([new Uint8Array(module)]), {
    version,
    inherit: live.bindings.filter((b) => b.type !== "assets").map((b) => b.name),
    assetsJwt: completion || session.jwt,
  });
  await deploy(a, script, id, `deploy ${version} from a local feed`);
  return id;
}
