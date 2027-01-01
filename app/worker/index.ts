// The site Worker's script (SPEC.md §10). Static files never reach this code: only `/api/*` and `/data/*` do (`run_worker_first` in wrangler.toml). Reads and the sign-in routes are in read.ts, writes in write.ts; this file wires them to
// Cloudflare (D1, Access keys, secrets).
import { fingerprint } from "../core/members";
import type { D1 } from "./d1";
import { BUILT_SCHEMA_IDS, handleHealth } from "./health";
import { handleRead, refuse, type EdgeCache, type ReadDeps } from "./read";
import { cloudflareAccess } from "./access";
import { handleWrite } from "./write";
import { reclaimStaging } from "./backupStage";
import { pruneLog } from "./auditLog";
import { namedDays, retentionDays } from "../core/auditLog";
import { endpoint } from "./reviewSettings";
import { AccessTokenError, verifyAccessJwt, type AccessKey } from "../core/accessJwt";

type Env = {
  /** e.g. https://team.cloudflareaccess.com */
  TEAM_DOMAIN?: string;
  /** The Access application's audience tag. */
  POLICY_AUD?: string;
  /** Worker secret: the key that fingerprints emails (SPEC.md §10). */
  FINGERPRINT_KEY?: string;
  /** The instance's D1 database (SPEC §7); without it every read is refused (503). */
  DB: D1;
  /** Worker secret: a Cloudflare API token limited to Access policies, and the identifiers of the one reusable policy that holds the sign-in list (SPEC §10). Unset means members cannot be added, removed or tidied. */
  CF_ACCESS_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
  CF_ACCESS_POLICY_ID?: string;
  /** Cloudflare's rate-limiting binding for the per-person write limit (SPEC §10); absent means no limit. */
  WRITE_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> };
  /** The machine-review endpoint (SPEC §15, §20): two Worker secrets, the provider's OpenAI-compatible https base and its bearer key (secrets, so a deploy that replaces plain variables keeps them). Unset means review cannot be turned on. */
  REVIEW_BASE_URL?: string;
  REVIEW_API_KEY?: string;
  /** Days the admin log is kept, 30 to 3650 (SPEC §10); unset or anything else means 180. */
  AUDIT_LOG_DAYS?: string;
  ASSETS: { fetch: (request: Request) => Promise<Response> };
};

const KEYS_TTL_MS = 60 * 60 * 1000; // Access rotates keys every six weeks and keeps old ones a week
let cached: { at: number; from: string; keys: AccessKey[] } | null = null;

// The fetch in flight, so requests that miss together (a cold isolate, a rotation) share one. A failure is not kept: the entry goes with the fetch.
let loading: { from: string; keys: Promise<AccessKey[]> } | null = null;
// The fetch belongs to the request that started it, and the platform may cancel that request and leave it unanswered: a waiter gives up after this long.
const KEYS_WAIT_MS = 5_000;

async function fetchKeys(teamDomain: string): Promise<AccessKey[]> {
  const res = await fetch(`${teamDomain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`signing keys: ${res.status}`);
  const body = (await res.json()) as { keys?: AccessKey[] };
  cached = { at: Date.now(), from: teamDomain, keys: Array.isArray(body.keys) ? body.keys : [] };
  return cached.keys;
}

// An unknown key id asks for the keys again at most this often: whoever asks, the answer is kept for everyone.
const KEYS_RETRY_MS = 30_000;
const KEYS_FAILED_MS = 3_000; // after a fetch that brought nothing
let refreshed: { at: number; from: string } | null = null;

async function signingKeys(teamDomain: string, refresh: boolean): Promise<AccessKey[]> {
  const held = cached?.from === teamDomain && Date.now() - cached.at < KEYS_TTL_MS ? cached.keys : null;
  if (!refresh && held) return held;
  const joined = loading?.from === teamDomain ? loading : null;
  if (refresh && !joined) {
    if (held && refreshed?.from === teamDomain && Date.now() - refreshed.at < KEYS_RETRY_MS) return held;
    refreshed = { at: Date.now(), from: teamDomain };
  }
  if (joined) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const giveUp = new Promise<AccessKey[]>((resolve) => {
      timer = setTimeout(() => {
        if (loading === joined) loading = null; // never answered: the next request starts afresh
        resolve(fetchKeys(teamDomain));
      }, KEYS_WAIT_MS);
    });
    try {
      return await Promise.race([joined.keys, giveUp]);
    } finally {
      clearTimeout(timer);
    }
  }
  const fetched = fetchKeys(teamDomain).catch((e: unknown) => {
    if (refreshed?.from === teamDomain) refreshed.at = Date.now() - KEYS_RETRY_MS + KEYS_FAILED_MS;
    throw e;
  });
  const mine = { from: teamDomain, keys: fetched.finally(() => void (loading === mine && (loading = null))) };
  loading = mine;
  return mine.keys;
}

/** The verified member, or a refusal. Fails closed on every path, including missing configuration. */
async function member(request: Request, env: Env): Promise<{ email: string } | Response> {
  const issuer = env.TEAM_DOMAIN ?? "";
  const audience = env.POLICY_AUD ?? "";
  const token = request.headers.get("cf-access-jwt-assertion");
  const now = Math.floor(Date.now() / 1000);
  try {
    if (!issuer || !audience) throw new AccessTokenError("not-configured");
    try {
      return await verifyAccessJwt(token, { issuer, audience, keys: await signingKeys(issuer, false), now });
    } catch (e) {
      // A key id we have not seen may be a fresh rotation: fetch the keys once more, then decide.
      if (!(e instanceof AccessTokenError && e.reason === "unknown-key")) throw e;
      return await verifyAccessJwt(token, { issuer, audience, keys: await signingKeys(issuer, true), now });
    }
  } catch (e) {
    if (e instanceof AccessTokenError) return refuse(e.reason === "not-configured" ? 500 : 401, e.reason);
    return refuse(503, "signing-keys-unavailable");
  }
}

/** No page may frame this site (SPEC §10, §20); static files get the same from public/_headers. A `<meta>` CSP cannot carry frame-ancestors, so these are headers. */
function denyFraming(res: Response): Response {
  const out = new Response(res.body, res); // cached and asset responses have immutable headers
  out.headers.append("content-security-policy", "frame-ancestors 'none'");
  out.headers.set("x-frame-options", "DENY");
  return out;
}

/** `schemaIds` is for tests; a deployed Worker checks the ids its release carries. */
export function createWorker(accessFetch?: typeof fetch, schemaIds: string[] = BUILT_SCHEMA_IDS) {
  return {
    async fetch(request: Request, env: Env, ctx?: { waitUntil(work: Promise<unknown>): void }): Promise<Response> {
      const res = denyFraming(await route(request, env, ctx, accessFetch, schemaIds));
      // No other site's page may load an answer of the API as a picture, a script or a frame (SPEC §10).
      if (new URL(request.url).pathname.startsWith("/api/")) res.headers.set("cross-origin-resource-policy", "same-origin");
      return res;
    },
    /**
     * Daily: an abandoned restore upload holds a whole archive (fingerprints, committee-only text), so it is dropped once it expires, and admin
     * log rows past the period go. Each runs though the other fails.
     */
    async scheduled(_event: unknown, env: Env): Promise<void> {
      const now = Date.now();
      // Said, since nothing else shows the period: the value itself is never logged.
      if (env.AUDIT_LOG_DAYS && namedDays(env.AUDIT_LOG_DAYS) === undefined)
        console.error("AUDIT_LOG_DAYS is not a whole number of days from 30 to 3650: using 180");
      const swept = await Promise.allSettled([reclaimStaging(env.DB, now), pruneLog(env.DB, now, retentionDays(env.AUDIT_LOG_DAYS))]);
      const failed = swept.flatMap((s) => (s.status === "rejected" ? [s.reason] : []));
      if (failed.length) throw failed.length > 1 ? new AggregateError(failed, "the daily sweep failed") : failed[0];
    },
  };
}

export default createWorker();

async function route(
  request: Request,
  env: Env,
  ctx: { waitUntil(work: Promise<unknown>): void } | undefined,
  accessFetch: typeof fetch | undefined,
  schemaIds: string[],
): Promise<Response> {
  const path = new URL(request.url).pathname;
  const reads: ReadDeps = {
    db: env.DB,
    verify: (r) => member(r, env),
    fingerprint: (email) => (env.FINGERPRINT_KEY ? fingerprint(email, env.FINGERPRINT_KEY) : Promise.reject(new Error("not configured"))),
    // The platform's edge cache; absent outside Cloudflare, where every read builds from D1.
    cache: (globalThis as { caches?: { default?: EdgeCache } }).caches?.default,
    review: endpoint(env.REVIEW_BASE_URL, env.REVIEW_API_KEY),
  };
  // The test fixture (`npm run snapshot`) and the hosted sample's data are never part of a site: a stray copy in dist/ must not be served to anyone.
  if (path.startsWith("/data/")) return refuse(404, "not-found");
  if (!path.startsWith("/api/")) return env.ASSETS.fetch(request);
  if (path === "/api/health") return handleHealth(request, { db: env.DB, assets: env.ASSETS, schemaIds });
  const limiter = env.WRITE_LIMIT;
  const { CF_ACCESS_TOKEN: token, CF_ACCOUNT_ID: account, CF_ACCESS_POLICY_ID: policy } = env;
  return (
    (await handleRead(request, reads)) ??
    (await handleWrite(request, {
      ...reads,
      ...(limiter && { limit: async (key: string) => (await limiter.limit({ key })).success }),
      ...(token && account && policy && { access: () => cloudflareAccess({ token, account, policy }, accessFetch) }),
      outbound: (input, init) => fetch(input, init),
      ...(ctx && { background: (work: Promise<unknown>) => ctx.waitUntil(work) }),
    })) ??
    refuse(404, "not-found")
  );
}
