import type { D1 } from "../worker/d1";
import { api, deploy, deployed, startUpload, uploadBucket, uploadVersion, type Api } from "./cloudflare";
import {
  additive,
  decide,
  flatName,
  FRESH,
  higher,
  needsSetup,
  parseRelease,
  parseVersion,
  setupNotice,
  WAIT,
  type Release,
  type SchemaStep,
  type SetupClock,
  type SiteFile,
  type Upload,
} from "./policy";

export type Env = {
  CF_ACCOUNT_ID: string;
  CF_DEPLOY_TOKEN?: string;
  APP_SCRIPT: string;
  UPDATER_SCRIPT: string;
  RELEASE_URL: string;
  DB: D1;
  STATE: {
    get(key: string): Promise<string | null>;
    put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
    delete(key: string): Promise<void>;
  };
  APP: { fetch: typeof fetch };
};

// What the heavy work is split into: each job is one invocation of the `Step` entrypoint, which has its own subrequest budget.
export type Job =
  | { kind: "steps"; steps: SchemaStep[] }
  | { kind: "bucket"; jwt: string; files: SiteFile[] }
  | { kind: "version"; script: string; upload: Upload; version: string; inherit: string[]; assetsJwt?: string };

export type Last = {
  at: string;
  outcome: "remembered" | "none" | "deployed" | "rolled back" | "reinstall" | "error";
  failures: number;
  healthy: boolean;
  version: string | null;
  reason: string;
};

export type Deps = { fetch: typeof fetch; now: () => number; sleep: (ms: number) => Promise<void>; self: string };

const TRIES = 6;
const TRY_GAP = 5000;
const GIVE_UP = 3; // rollbacks of one release, and failed runs in a row, before it is given up for a time (`decide`) or the operator is told
const BUCKET_FILES = 10; // site files per Step: each is a feed fetch, and a Step has 50 subrequests
const MAX_FILE = 8 * 1024 * 1024; // no file of a release is larger: a Worker module is limited to 3 MiB (Free) or 10 MiB, a site file to 25 MiB
const SEEN_TTL = 90 * 24 * 3600; // seconds a first sight of a list is kept: a list not deployed by then is waited for again

const CLOCK = "setup-again"; // the KV record of the set-up-again notice's clock (`setupNotice`)

// One run's subrequests in the parent, counted pessimistically (KV and D1 too; the Steps are their own invocations, plan Decision 12).
// The worst case is a deploy that fails its health check and is rolled back:
//   KV 12      get last, pending, seen, skip; put seen (its 90 days start again), put pending, put pending again (rollingBack);
//              get tries, put skip, delete tries; delete pending; put last
//   feed 3     release.json: GitHub redirects a releases/latest/download link twice (to /releases/download/<tag>/ and on to the
//              asset host), and each hop is a subrequest
//   health 8   before the release, the six tries, once after the rollback
//   D1 2       the schema_steps read, the update_status write
//   Cloudflare 5   the app's deployments and version, the upload session, the deployment, the rollback
//   Steps 2    the database steps, the version upload
//   = 32, and one more for each bucket job. The limit is 50 (Workers Free), so a release may have 50 - 32 = 18 bucket jobs.
// The happy path with the updater brought along, after five failed tries, is 30 + the bucket jobs. A release over the limit is refused
// before it writes anything. run.test.ts runs both and pins the numbers.
// The set-up-again clock is never read, written or deleted in a run that deploys the site, so it is in neither count.
// RELEASE_URL may redirect at most twice: one more hop makes the feed fetch 4 and the worst case 51 + the bucket jobs.
export const MAX_BUCKET_JOBS = 18;

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (b: ArrayBuffer | string) =>
  hex(await crypto.subtle.digest("SHA-256", typeof b === "string" ? new TextEncoder().encode(b) : b));
const message = (e: unknown) => (e instanceof Error ? e.message : "unknown error");

export async function callStep(entry: { fetch: typeof fetch }, job: Job): Promise<string> {
  const res = await entry.fetch("https://step/", { method: "POST", body: JSON.stringify(job) });
  const out = await res.text();
  // The answer's text is only what answerStep wrote: our own messages, built by this file and cloudflare.ts, never a raw response, so it
  // carries neither the token nor a jwt. Keep it so: a Step must never answer with an error it did not build.
  if (!res.ok) throw new Error(out.slice(0, 200));
  return out;
}

// The bytes of an answer, refused when they are over MAX_FILE: by the length it announces before they are read, by their size after.
async function limited(res: Response, name: string): Promise<ArrayBuffer> {
  const tooBig = () => new Error(`${name} is larger than 8 MiB`);
  if (Number(res.headers.get("content-length")) > MAX_FILE) throw tooBig();
  const body = await res.arrayBuffer();
  if (body.byteLength > MAX_FILE) throw tooBig();
  return body;
}

// A file of the feed, by a flat name, checked against the SHA-256 the list gives for it.
async function feedFile(env: Env, deps: Deps, file: string, sha: string): Promise<Blob> {
  if (!flatName(file)) throw new Error("not a file of the feed");
  const res = await deps.fetch(env.RELEASE_URL + file);
  if (!res.ok) throw new Error(`${file} answered ${res.status}`);
  const body = await limited(res, file);
  if ((await sha256(body)) !== sha) throw new Error(`${file} does not match its listed SHA-256`);
  return new Blob([body]);
}

// Returns the completion token of an asset upload ("" if there is none) or the id of an uploaded version.
export async function runStep(env: Env, job: Job, deps: Deps): Promise<string> {
  if (!env.CF_DEPLOY_TOKEN) throw new Error("no deploy token");
  if (job.kind === "steps") {
    // Only the forms `additive` admits run here (no DROP, RENAME, DELETE FROM or OR REPLACE). The entrypoint is reachable only by Workers
    // that can bind it, whose owners already hold deploy rights on the account, so this job gives them less than the D1 binding they could add.
    const bad = job.steps.find((s) => !s.sql.every((sql) => additive(sql)));
    if (bad) throw new Error(`step ${bad.id} is not additive`);
    const at = new Date(deps.now()).toISOString();
    // Each step is one batch with its schema_steps row; they run in order and the first failure stops the job, so nothing later is applied.
    for (const s of job.steps) {
      const insert = env.DB.prepare("INSERT INTO schema_steps (id, applied_at) VALUES (?, ?)").bind(s.id, at);
      try {
        await env.DB.batch([...s.sql.map((sql) => env.DB.prepare(sql)), insert]);
      } catch (e) {
        // D1's text can quote row values, and this error is stored and logged: only the result code leaves, never D1's text or a `cause`.
        const code = message(e).match(/SQLITE_[A-Z_]+/g); // the last one: D1 puts its code after what it quotes
        throw new Error(`step ${s.id} failed (${code?.at(-1) ?? "database error"})`);
      }
    }
    return "";
  }
  const a = api(env.CF_ACCOUNT_ID, env.CF_DEPLOY_TOKEN, deps.fetch);
  if (job.kind === "bucket") {
    const files = await Promise.all(
      job.files.map(async (file) => ({ hash: file.hash, type: file.type, body: await feedFile(env, deps, file.file, file.sha256) })),
    );
    return (await uploadBucket(a, job.jwt, files)) ?? "";
  }
  // What is checked: the script is one of this instance's two, the file name is a flat one, and the bytes match the list's SHA-256, so
  // what is uploaded is the file the list names, to a script of this instance. What is not: that the list is the project's, which rests
  // on RELEASE_URL and the waiting period (SPEC §15). Only a Worker that can bind this entrypoint can send a job, and its owner could
  // deploy to the account's scripts without it.
  if (job.script !== env.APP_SCRIPT && job.script !== env.UPDATER_SCRIPT) throw new Error("not a script of this instance");
  const module = await feedFile(env, deps, job.upload.file, job.upload.sha256);
  const { version, inherit, assetsJwt } = job;
  return uploadVersion(a, job.script, job.upload, module, { version, inherit, assetsJwt });
}

// The Step entrypoint's answer: 200 with what the job returned, 500 with the message of what threw (never the thrown value itself).
export async function answerStep(env: Env, request: Request, deps: Deps): Promise<Response> {
  try {
    return new Response(await runStep(env, (await request.json()) as Job, deps));
  } catch (e) {
    return new Response(message(e), { status: 500 });
  }
}

// `id` is the version that was uploaded, so a later run can tell what is live from what this run deployed.
// `rollingBack` is set before the rollback is asked for, so a rollback that was committed but not answered is still finished.
type Pending = { version: string; id: string; previous: string; before: boolean; rollingBack?: true };
type State = { version: string | null; healthy: boolean; setupVersion: string | null };
type Outcome = { outcome: Last["outcome"]; reason: string; gaveUp?: boolean; counted?: boolean };

// A record that cannot be read starts the clock again.
function readClock(text: string | null): SetupClock | null {
  let c: Partial<Record<keyof SetupClock, unknown>> | null;
  try {
    c = JSON.parse(text ?? "null");
  } catch {
    return null;
  }
  return c && typeof c.running === "string" && typeof c.since === "number" && Number.isFinite(c.since) && typeof c.up === "boolean"
    ? { running: c.running, since: c.since, up: c.up, version: typeof c.version === "string" ? c.version : null }
    : null;
}

const word = (x: unknown): x is string => typeof x === "string" && x !== "";
function readPending(text: string): Pending | null {
  let p: Partial<Record<keyof Pending, unknown>> | null;
  try {
    p = JSON.parse(text);
  } catch {
    return null;
  }
  return p && word(p.version) && word(p.id) && word(p.previous) && typeof p.before === "boolean"
    ? {
        version: p.version,
        id: p.id,
        previous: p.previous,
        before: p.before,
        ...(p.rollingBack === true && { rollingBack: true as const }),
      }
    : null;
}

export async function run(env: Env, step: (job: Job) => Promise<string>, deps: Deps): Promise<Last> {
  const at = new Date(deps.now()).toISOString();
  const st: State = { version: null, healthy: false, setupVersion: null };
  const prev = await env.STATE.get("last")
    .then((s) => Number((JSON.parse(s ?? "{}") as Partial<Last>).failures) || 0)
    .catch(() => 0);

  const health = async () => {
    const res = await env.APP.fetch("https://app/api/health");
    const engine = ((await res.json().catch(() => null)) as { engine?: unknown } | null)?.engine;
    if (typeof engine !== "string") throw new Error("the site's health check did not answer");
    return { ok: res.status === 200, engine };
  };
  // The version is "healthy" when the site answers 200 and names the engine that was deployed; a throw counts as a failed try.
  const healthyAt = async (version: string) => {
    for (let i = 0; i < TRIES; i++) {
      if (i) await deps.sleep(TRY_GAP);
      const h = await health().catch(() => null);
      if (h?.ok && h.engine === version) return true;
    }
    return false;
  };

  // What the site does now, for the record and for the notice; a site that does not answer is not healthy.
  const measure = async () => (st.healthy = (await health().catch(() => null))?.ok === true);

  async function rollBack(a: Api, p: Pending): Promise<Outcome> {
    await env.STATE.put("pending", JSON.stringify({ ...p, rollingBack: true }));
    await deploy(a, env.APP_SCRIPT, p.previous, `rollback from ${p.version}`);
    return rolledBack(p);
  }

  // The bookkeeping of a rollback that happened, by this run or (rollingBack, the earlier version live) by one that did not get to say so.
  // `counted` is the second case: the run that asked for the rollback ended as an error and has already counted the failure.
  async function rolledBack(p: Pending, counted = false): Promise<Outcome> {
    const tries = (Number(await env.STATE.get(`tries:${p.version}`)) || 0) + 1;
    // A site that answered before the release and not after it is the release's fault: give it up at once.
    // A site that was already down is retried, up to GIVE_UP rollbacks.
    if (p.before || tries >= GIVE_UP) {
      // The give-up lapses (`decide`), and the count starts again with it. In this order, so a failed write never loses the count.
      await env.STATE.put(`skip:${p.version}`, at);
      await env.STATE.delete(`tries:${p.version}`);
    } else await env.STATE.put(`tries:${p.version}`, String(tries));
    // If this delete fails, the next run counts this rollback again: a release is then given up one rollback sooner, never later.
    // Another subrequest to make it exact is not available, a run's budget is exactly 50 (above).
    await env.STATE.delete("pending");
    await measure(); // the earlier version may not answer either
    return { outcome: "rolled back", reason: `${p.version} failed its health check and was rolled back`, counted };
  }

  // The updater is never replaced backwards; a commit build of it has no order and counts as older.
  const newer = (version: string) => {
    const own = parseVersion(deps.self);
    return !own || higher(parseVersion(version)!, own);
  };

  // The updater is replaced last and only on a healthy site; a failure here leaves the app release as it was.
  async function updateUpdater(a: Api, release: Release): Promise<string | null> {
    try {
      const d = await deployed(a, env.UPDATER_SCRIPT);
      const id = await step({
        kind: "version",
        script: env.UPDATER_SCRIPT,
        upload: release.updater,
        version: release.version,
        inherit: d.bindings.filter((b) => b.type !== "assets").map((b) => b.name),
      });
      await deploy(a, env.UPDATER_SCRIPT, id, `update to ${release.version}`);
      return null;
    } catch (e) {
      return message(e);
    }
  }

  async function deployRelease(a: Api, release: Release, steps: SchemaStep[], before: boolean): Promise<Outcome> {
    const now = await deployed(a, env.APP_SCRIPT);
    // The upload session changes nothing on the site; it is asked for first to know whether the upload fits in one run.
    const session = await startUpload(a, env.APP_SCRIPT, release.site);
    const byHash = new Map(Object.values(release.site).map((f) => [f.hash, f]));
    const buckets: SiteFile[][] = [];
    for (const bucket of session.buckets) {
      for (let i = 0; i < bucket.length; i += BUCKET_FILES) {
        buckets.push(
          bucket.slice(i, i + BUCKET_FILES).map((hash) => {
            const file = byHash.get(hash);
            if (!file) throw new Error("Cloudflare asked for a file the list lacks");
            return file;
          }),
        );
      }
    }
    if (buckets.length > MAX_BUCKET_JOBS) throw new Error("this release needs more than one run can do");

    if (steps.length) await step({ kind: "steps", steps });
    let completion = "";
    for (const files of buckets) completion = (await step({ kind: "bucket", jwt: session.jwt, files })) || completion;
    if (buckets.length && !completion) throw new Error("the asset upload returned no completion token");
    const id = await step({
      kind: "version",
      script: env.APP_SCRIPT,
      upload: release.app,
      version: release.version,
      inherit: now.bindings.filter((b) => b.type !== "assets").map((b) => b.name),
      assetsJwt: completion || session.jwt,
    });
    const pending: Pending = { version: release.version, id, previous: now.versionId, before };
    await env.STATE.put("pending", JSON.stringify(pending));
    // Never deleted when this call fails, whatever the answer: Cloudflare may have committed it and answered 5xx, so the next
    // run reads what is live before it judges anything.
    await deploy(a, env.APP_SCRIPT, id, `update to ${release.version}`);
    return judge(a, pending, release);
  }

  async function judge(a: Api, p: Pending, release: Release | null): Promise<Outcome> {
    if (!(await healthyAt(p.version))) return rollBack(a, p);
    await env.STATE.delete("pending");
    st.healthy = true;
    const failed = release && newer(release.version) ? await updateUpdater(a, release) : null;
    return { outcome: "deployed", reason: `${p.version} is deployed${failed ? `; updating the updater failed: ${failed}` : ""}` };
  }

  // A run that was killed after deploying, or whose deployment call or rollback failed, ends with its verdict: no new release is looked at.
  async function finish(a: Api, raw: string): Promise<Outcome> {
    const p = readPending(raw);
    if (!p) {
      await env.STATE.delete("pending");
      throw new Error("the pending record could not be read and was removed");
    }
    st.version = p.version;
    const live = (await deployed(a, env.APP_SCRIPT)).versionId;
    if (live === p.id) return judge(a, p, null);
    if (live === p.previous && p.rollingBack) return rolledBack(p, true); // it deletes the record when its own bookkeeping is done
    await env.STATE.delete("pending");
    await measure();
    // The deployment never happened, or someone deployed over it: neither is the release's fault, so nothing is counted or given up.
    if (live === p.previous) return { outcome: "error", reason: `the deployment of ${p.version} did not take` };
    st.version = null; // what runs is not the release
    return { outcome: "none", reason: "the site was redeployed by hand" };
  }

  async function attempt(): Promise<Outcome> {
    if (!env.CF_DEPLOY_TOKEN) throw new Error("no deploy token");
    const a = api(env.CF_ACCOUNT_ID, env.CF_DEPLOY_TOKEN, deps.fetch);

    const pending = await env.STATE.get("pending");
    if (pending) return finish(a, pending);

    const res = await deps.fetch(env.RELEASE_URL + "release.json");
    if (!res.ok) throw new Error(`release.json answered ${res.status}`);
    const bytes = await limited(res, "release.json");
    let release: Release | null = null;
    try {
      release = parseRelease(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch {} // not UTF-8: not a list
    if (!release) throw new Error("release.json is not a valid release list");
    st.version = release.version;

    const h = await health();
    st.healthy = h.ok;
    const applied = await env.DB.prepare("SELECT id FROM schema_steps")
      .all<{ id: string }>()
      .then(
        (r) => r.results.map((x) => x.id),
        // A site that predates schema_steps cannot be updated; any other D1 error is not a reason to ask for a reinstall.
        (e) => {
          if (/no such table/i.test(message(e))) return null;
          throw e;
        },
      );
    const seenKey = `seen:${await sha256(bytes)}`;
    // A fresh site takes its list at once, so that sight counts as served: a first self-update that fails is retried on the next run.
    // The write below takes the place of this read, so the run spends no more.
    const seenAt = h.engine === FRESH ? new Date(deps.now() - WAIT.routine).toISOString() : await env.STATE.get(seenKey);
    const firstSeen = Date.parse(seenAt ?? "");
    // Written again as it was, so its 90 days start again: a list that waits, or a standing notice, must not clear because this expired.
    if (seenAt && !Number.isNaN(firstSeen)) {
      // Best effort: a refresh that fails costs nothing unless 90 days pass without one that works. Only the key is logged.
      await env.STATE.put(seenKey, seenAt, { expirationTtl: SEEN_TTL }).catch(() => console.log(`${seenKey} not refreshed`));
    }
    const skipped = await env.STATE.get(`skip:${release.version}`);
    const d = decide({
      release,
      running: h.engine,
      applied,
      firstSeen: Number.isNaN(firstSeen) ? null : firstSeen,
      skipped,
      now: deps.now(),
    });

    if (d.action === "remember") await env.STATE.put(seenKey, at, { expirationTtl: SEEN_TTL });
    const needs = needsSetup(release, h.engine, applied);
    // A given-up release keeps its own notice, and the clock is left as it is.
    if (needs && !d.reason.startsWith("given up: ")) {
      const clock = setupNotice({
        release,
        running: h.engine,
        firstSeen: Number.isNaN(firstSeen) ? null : firstSeen,
        waited: d.action === "reinstall",
        clock: readClock(await env.STATE.get(CLOCK)),
        now: deps.now(),
      });
      // Best effort: a due notice must not wait for this write.
      await env.STATE.put(CLOCK, JSON.stringify(clock), { expirationTtl: SEEN_TTL }).catch(() => console.log(`${CLOCK} not written`));
      if (clock.up) {
        st.setupVersion = clock.version;
        const reason = "this site must be set up again: a newer release cannot be applied to its database";
        return { outcome: "reinstall", reason: d.action === "reinstall" ? d.reason : reason };
      }
    } else if (!needs && d.action !== "deploy") {
      // Best effort: the next run that deploys nothing tries again. A deploy leaves it (the budget above): the run after it clears it.
      await env.STATE.delete(CLOCK).catch(() => console.log(`${CLOCK} not deleted`));
    }
    if (d.action === "remember") return { outcome: "remembered", reason: d.reason };
    // Only a fresh site whose database lacks the release's base comes here: it has no wait and no clock.
    if (d.action === "reinstall") {
      st.setupVersion = release.version;
      return { outcome: "reinstall", reason: d.reason };
    }
    if (d.action === "error") return { outcome: "error", reason: d.reason };
    if (d.action === "deploy") return deployRelease(a, release, d.steps, h.ok);
    if (h.ok && h.engine === release.version && newer(release.version)) {
      // Unlike the update that follows a deploy, nothing here says this is the list the site took: it waits like a release.
      if (Number.isNaN(firstSeen)) {
        await env.STATE.put(seenKey, at, { expirationTtl: SEEN_TTL });
        return { outcome: "remembered", reason: "first seen" };
      }
      const due = firstSeen + (release.security ? WAIT.security : WAIT.routine);
      if (!(deps.now() >= due)) return { outcome: "none", reason: "waiting until " + new Date(due).toISOString() };
      const failed = await updateUpdater(a, release);
      return failed
        ? { outcome: "error", reason: `updating the updater failed: ${failed}` }
        : { outcome: "deployed", reason: `the updater was brought to ${release.version}` };
    }
    const gaveUp = d.reason.startsWith("given up: ");
    // A list first shown while its version is given up starts its wait now, not when the give-up lapses.
    if (gaveUp && Number.isNaN(firstSeen)) await env.STATE.put(seenKey, at, { expirationTtl: SEEN_TTL });
    return { outcome: "none", reason: d.reason, gaveUp };
  }

  let o: Outcome;
  try {
    o = await attempt();
  } catch (e) {
    o = { outcome: "error", reason: message(e) };
  }
  const failures = o.outcome === "error" || o.outcome === "rolled back" ? prev + (o.counted ? 0 : 1) : 0;
  const last: Last = { at, outcome: o.outcome, failures, healthy: st.healthy, version: st.version, reason: o.reason };
  console.log(JSON.stringify(last));
  await env.STATE.put("last", JSON.stringify(last)).catch(() => {});

  // The notice the site shows its chairs (/api/health, update_status): null clears it; undefined leaves what stands.
  // It is written without a token too: a missing token is the case where only the site itself can tell anyone.
  const notice = ((): string | null | undefined => {
    if (failures >= GIVE_UP) return "failing";
    if (o.outcome === "reinstall") return "reinstall";
    // "rolled back" says the site runs the earlier version: true only if that version answers.
    if (o.outcome === "rolled back") return st.healthy ? "rolled back" : undefined;
    if (o.gaveUp) return st.healthy ? "rolled back" : undefined;
    return o.outcome === "error" ? undefined : null;
  })();
  try {
    if (notice !== undefined)
      await env.DB.prepare("INSERT OR REPLACE INTO update_status (id, notice, version, at) VALUES (1, ?, ?, ?)")
        .bind(notice, notice === "reinstall" ? st.setupVersion : st.version, at)
        .run();
    // Still reporting: a row with no notice keeps its time fresh, or the site would read it as stopped (#142); a notice keeps its own time.
    else await env.DB.prepare("UPDATE update_status SET at = ? WHERE id = 1 AND notice IS NULL").bind(at).run();
  } catch (e) {
    console.log(`update_status not written: ${message(e)}`);
  }
  return last;
}
