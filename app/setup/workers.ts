import { FRESH, parseVersion } from "../updater/policy";
import type { Last } from "../updater/run";
import { SetupError, type Cf } from "./cf";
import type { Engine } from "./database";
import { PERMISSIONS, ensureToken } from "./tokens";

// The site Worker, the updater Worker and the first deploy (SPEC.md §15, "Instance setup"). Setup uploads a placeholder site and the updater;
// the updater makes the first real deploy. A running site's code is never replaced here.

export const siteName = (org: string): string => `librecanon-${org}`;
export const updaterName = (org: string): string => `librecanon-${org}-updater`;
const SITE_CRON = "17 3 * * *"; // the site's daily sweep: expired restore uploads, old admin log rows
export const PLACEHOLDER_TAG = "placeholder";
export const FIRST_DEPLOY_CRON = "*/5 * * * *";
const POLL = 20_000;
const GIVE_UP = 25 * 60_000;

const crc32 = (s: string): number => {
  let h = ~0;
  for (const b of new TextEncoder().encode(s)) {
    h ^= b;
    for (let k = 0; k < 8; k++) h = (h >>> 1) ^ (0xedb88320 & -(h & 1));
  }
  return ~h >>> 0;
};
/** The updater's daily run: a minute and hour taken from the organization's name, so two instances do not start together. */
export const dailyCron = (org: string): string => `${crc32(org) % 60} ${Math.floor(crc32(org) / 60) % 24} * * *`;
/** SPEC.md §20: about 20 writes a minute per person; the namespace id must be unique in the account. */
export const namespaceId = (org: string): string => String(1000 + (crc32(org) % 900_000));

// What the site answers until the updater's first deploy replaces it: /api/health names the engine FRESH (app/updater/policy.ts) with a 503.
export const PLACEHOLDER = `export default {
  fetch(request) {
    const health = new URL(request.url).pathname === "/api/health";
    return new Response(health ? JSON.stringify({ engine: ${JSON.stringify(FRESH)} }) : "This site is being set up.", {
      status: 503,
      headers: { "content-type": health ? "application/json" : "text/plain" },
    });
  },
  scheduled() {},
};
`;

export type AccessResult = { host: string; teamDomain: string; aud: string; policyId: string };
type Binding = { type: string; name: string; [k: string]: unknown };

const text = (name: string, value: string): Binding => ({ type: "plain_text", name, text: value });

export async function putSecret(c: Cf, script: string, name: string, value: string): Promise<void> {
  await c("PUT", `/workers/scripts/${script}/secrets`, { name, text: value, type: "secret_text" }).catch(
    rolledBack("10215", "a secret", script),
  );
}

/** After the updater rolled a release back, the newest version is not the live one and Cloudflare refuses a secret (10215, seen 2026-12-10)
 *  or a settings change (10214, seen 2026-12-24). */
const rolledBack = (code: string, what: string, script: string) => (e: Error) => {
  if (new RegExp(`\\b${code}\\b`).test(e.message))
    throw new SetupError(
      `Cloudflare refuses ${what} on ${script} after a rollback: run setup again once the updater has deployed a release`,
    );
  throw e;
};

export async function secretNames(c: Cf, script: string): Promise<Set<string>> {
  const list: { name: string }[] = await c("GET", `/workers/scripts/${script}/secrets`).catch((e: { status?: number }) => {
    if (e.status === 404) return []; // no such Worker yet: no secrets
    throw e;
  });
  return new Set(list.map((s) => s.name));
}

/** The version serving 100% now: its id, its `workers/tag` and its bindings (secrets by name). Null when the Worker does not exist. */
export async function liveVersion(c: Cf, script: string): Promise<{ id: string; tag: string | null; bindings: Binding[] } | null> {
  const found: { id?: string }[] = await c("GET", "/workers/scripts");
  if (!found.some((s) => s.id === script)) return null;
  const list: { created_on?: string; versions?: { version_id?: string; percentage?: number }[] }[] =
    (await c("GET", `/workers/scripts/${script}/deployments`))?.deployments ?? [];
  const newest = [...list].sort((x, y) => String(y.created_on).localeCompare(String(x.created_on)))[0];
  const id = newest?.versions?.find((v) => v.percentage === 100)?.version_id;
  if (!id) throw new SetupError("Cloudflare's answer has no deployed version: run check, then run setup again");
  const v = await c("GET", `/workers/scripts/${script}/versions/${id}`);
  return { id, tag: await codeTag(c, script, { id, etag: v?.resources?.script?.etag }), bindings: v?.resources?.bindings ?? [] };
}

const VERSION_PAGES = 20;
/** The `workers/tag` of the code a version runs. A secret put or a settings PATCH makes a newer version with no tag (the PATCH's is even
 *  labelled `triggered_by: "upload"`), but it keeps the code and so its `resources.script.etag` (all confirmed against the live API, 2026-12-10).
 *  So: the newest tagged version at or before the live one, if it has the live code's etag; other code (an untagged upload) has no tag. */
async function codeTag(c: Cf, script: string, live: { id: string; etag?: string }): Promise<string | null> {
  let reached = false;
  for (let page = 1; page <= VERSION_PAGES; page++) {
    const items: { id?: string; annotations?: Record<string, string> }[] =
      (await c("GET", `/workers/scripts/${script}/versions?page=${page}&per_page=10`))?.items ?? [];
    for (const v of items) {
      reached ||= v.id === live.id;
      const tag = v.annotations?.["workers/tag"];
      if (!reached || !tag) continue;
      const etag = v.id === live.id ? live.etag : (await c("GET", `/workers/scripts/${script}/versions/${v.id}`))?.resources?.script?.etag;
      return etag && etag === live.etag ? tag : null;
    }
    if (items.length < 10) return null;
  }
  return null;
}

function upload(metadata: object, module: string): FormData {
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify({ ...metadata, main_module: "index.js" })], { type: "application/json" }));
  form.append("index.js", new Blob([module], { type: "application/javascript+module" }), "index.js");
  return form;
}

const custom = (hostname?: string): boolean => Boolean(hostname && !hostname.endsWith(".workers.dev"));

/** The site's plain-text bindings. */
const vars = (c: Cf, a: AccessResult): Binding[] => [
  text("TEAM_DOMAIN", a.teamDomain),
  text("POLICY_AUD", a.aud),
  text("CF_ACCOUNT_ID", c.accountId),
  text("CF_ACCESS_POLICY_ID", a.policyId),
];

async function setSubdomain(c: Cf, script: string, hostname?: string): Promise<void> {
  // SPEC.md §15: Access must cover every hostname that reaches the Worker, so a custom domain turns workers.dev off.
  await c("POST", `/workers/scripts/${script}/subdomain`, { enabled: !custom(hostname), previews_enabled: false });
}

/** True when every wanted binding is already on the live version (a field-by-field match, so a changed id or value is a difference). */
const holds = (live: Binding[], want: Binding[]): boolean =>
  want.every((w) => live.some((b) => Object.entries(w).every(([k, v]) => b[k] === v)));

/** Replaces the wanted bindings and keeps every other one by name (secrets included). The change makes a new version without a `workers/tag`;
 *  liveVersion still finds the tag of the code, in the last upload. */
async function patchBindings(c: Cf, script: string, live: { bindings: Binding[] }, want: Binding[]): Promise<void> {
  const names = new Set(want.map((b) => b.name));
  const bindings: Binding[] = [...live.bindings.filter((b) => !names.has(b.name)).map((b) => ({ type: "inherit", name: b.name })), ...want];
  const form = new FormData();
  form.append("settings", new Blob([JSON.stringify({ bindings })], { type: "application/json" }));
  await c("PATCH", `/workers/scripts/${script}/settings`, form).catch(rolledBack("10214", "a binding change", script));
}

/** A new site gets the placeholder with every binding the release will need (the updater inherits bindings by name and can add only plain variables).
 *  A running site keeps its code and is changed only when a binding differs. A running site not bound to this database (it was deleted and made
 *  new: the site's records went with the old one) is put back to the placeholder, so the updater deploys the release at once, as for any fresh
 *  site. That is decided from the site's own DB binding, so a run that was interrupted after making the database still resets on the next. */
export async function ensureSite(
  c: Cf,
  org: string,
  dbId: string,
  a: AccessResult,
  pkg: Engine,
  hostname?: string,
): Promise<"placeholder" | "running"> {
  const script = siteName(org);
  const live = await liveVersion(c, script);
  const wanted: Binding[] = [{ type: "d1", name: "DB", id: dbId }, ...vars(c, a)];
  const current = live !== null && holds(live.bindings, wanted);
  const bound = live?.bindings.some((b) => b.type === "d1" && b.name === "DB" && b.id === dbId) ?? false;
  const reset = live !== null && live.tag !== PLACEHOLDER_TAG && !bound;
  const placeholder = !live || live.tag === PLACEHOLDER_TAG || reset;
  if (placeholder && !current) {
    await c(
      "PUT",
      `/workers/scripts/${script}`,
      upload(
        {
          compatibility_date: pkg.compatibility_date,
          compatibility_flags: pkg.compatibility_flags,
          bindings: [
            wanted[0]!,
            { type: "ratelimit", name: "WRITE_LIMIT", namespace_id: namespaceId(org), simple: { limit: 20, period: 60 } },
            ...wanted.slice(1),
          ],
          keep_bindings: ["secret_text"],
          observability: { enabled: true },
          annotations: { "workers/tag": PLACEHOLDER_TAG },
        },
        PLACEHOLDER,
      ),
    );
    await c("PUT", `/workers/scripts/${script}/schedules`, [{ cron: SITE_CRON }]);
  } else if (!placeholder && !current) {
    await patchBindings(c, script, live!, wanted);
  }
  await setSubdomain(c, script, hostname);
  return placeholder ? "placeholder" : "running";
}

/** The updater: its KV namespace, its Worker (uploaded only when absent or older than this package) and the updater token. Answers the KV id. */
export async function ensureUpdater(c: Cf, org: string, dbId: string, pkg: Engine, updaterJs: string, releaseUrl: string): Promise<string> {
  const script = updaterName(org);
  let kv = (await c.list("/storage/kv/namespaces")).filter((n) => n.title === script);
  if (!kv.length) kv = [await c("POST", "/storage/kv/namespaces", { title: script })];
  if (kv.length !== 1 || typeof kv[0]?.id !== "string")
    throw new SetupError(`expected exactly one Workers KV namespace named ${script}: check the dashboard`);
  const kvId: string = kv[0].id;

  const live = await liveVersion(c, script);
  const have = parseVersion(live?.tag ?? null);
  const want = parseVersion(pkg.version);
  // A missing tag (no code upload carries one) counts as older: the package's updater is uploaded again.
  const older = want !== null && (have === null || (want[0] - have[0] || want[1] - have[1] || want[2] - have[2]) > 0);
  const wanted: Binding[] = [
    { type: "kv_namespace", name: "STATE", namespace_id: kvId },
    { type: "d1", name: "DB", id: dbId },
    text("RELEASE_URL", releaseUrl),
  ];
  if (live && !older && !holds(live.bindings, wanted)) await patchBindings(c, script, live, wanted); // a new database or release address
  if (!live || older) {
    await c(
      "PUT",
      `/workers/scripts/${script}`,
      upload(
        {
          compatibility_date: pkg.compatibility_date,
          compatibility_flags: pkg.compatibility_flags, // the same as release.json gives the updater when it replaces itself
          bindings: [
            wanted[0]!,
            { type: "service", name: "APP", service: siteName(org), environment: "production" },
            wanted[1]!,
            text("CF_ACCOUNT_ID", c.accountId),
            text("APP_SCRIPT", siteName(org)),
            text("UPDATER_SCRIPT", script),
            wanted[2]!,
          ],
          keep_bindings: ["secret_text"],
          observability: { enabled: true },
          annotations: { "workers/tag": pkg.version },
        },
        updaterJs,
      ),
    );
    await c("POST", `/workers/scripts/${script}/subdomain`, { enabled: false, previews_enabled: false });
  }
  // The secret can only be put on a Worker that exists. A run of the updater between these two calls records an error in `last`; the next run is clean.
  const has = (await secretNames(c, script)).has("CF_DEPLOY_TOKEN");
  await ensureToken(c, `librecanon-${org}-updater`, PERMISSIONS.updater, has, (v) => putSecret(c, script, "CF_DEPLOY_TOKEN", v));
  return kvId;
}

export type FirstDeployDeps = { now(): number; sleep(ms: number): Promise<void>; say(line: string): void };

/** While the site is the placeholder: make the updater run every five minutes, wait for its first run, then set the daily slot and answer that run's
 *  record (any outcome). Answers null on a timeout (the five-minute schedule stays, so a later run of setup resumes) or when the site is not the placeholder. */
export async function firstDeploy(c: Cf, org: string, kvId: string, deps: FirstDeployDeps): Promise<Last | null> {
  const updater = updaterName(org);
  const schedule = (cron: string) => c("PUT", `/workers/scripts/${updater}/schedules`, [{ cron }]);
  if ((await liveVersion(c, siteName(org)))?.tag !== PLACEHOLDER_TAG) {
    await schedule(dailyCron(org)); // also repairs a five-minute schedule left by an interrupted run
    return null;
  }
  const readLast = async (): Promise<Last | null> => {
    const raw = await c.text(`/storage/kv/namespaces/${kvId}/values/last`);
    try {
      return JSON.parse(raw ?? "null") as Last | null;
    } catch {
      return null; // unreadable record: not a run
    }
  };
  // A run is new when its record is later than this one (Cloudflare's clock, not ours). A failed first read stops setup: an old record would pass.
  const before = Date.parse((await readLast())?.at ?? "");
  await schedule(FIRST_DEPLOY_CRON);
  const start = deps.now();
  deps.say("waiting for the updater's first run (every five minutes, up to 25 minutes)");
  while (deps.now() - start < GIVE_UP) {
    await deps.sleep(POLL);
    const last = await readLast().catch(() => null); // a failed poll is tried again
    if (last && Date.parse(last.at) > (Number.isNaN(before) ? -Infinity : before)) {
      await schedule(dailyCron(org));
      return last;
    }
  }
  return null;
}
