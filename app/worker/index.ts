// The site Worker's script (SPEC.md §10, Write broker). Static files never reach this code: only
// `/api/*` and private `/data/*` do (`run_worker_first` in wrangler.toml). The request handling is in broker.ts; this file wires it to Cloudflare
// (Access keys, secrets) and the instance repo (GitHub App in githubApp.ts, per-proposal reads in proposals.ts).
import { handle, reply, type Deps } from "./broker";
import { fingerprint, memberLookup } from "../src/core/members";
import type { D1 } from "./d1";
import { gate, handleRead, refuse, uncacheable, type EdgeCache, type ReadDeps } from "./read";
import { cloudflareAccess } from "./access";
import { handleWrite } from "./write";
import { readMembersFile } from "./githubApp";
import { postComment, proposal, proposeNew, readWorkerProposal, syncLabels } from "./proposals";
import { AccessTokenError, verifyAccessJwt, type AccessKey } from "../src/core/accessJwt";

type Env = {
  /** e.g. https://team.cloudflareaccess.com */
  TEAM_DOMAIN?: string;
  /** The Access application's audience tag. */
  POLICY_AUD?: string;
  /** Worker secret: the key that fingerprints emails (SPEC.md §10). */
  FINGERPRINT_KEY?: string;
  /** Worker secrets: the GitHub App's id and its PKCS#8 private key. */
  GITHUB_APP_ID?: string;
  GITHUB_APP_KEY?: string;
  /** `owner/name` of the instance repo; passed at deploy, unset means every write is refused. */
  GITHUB_REPO?: string;
  /** The instance's D1 database (SPEC §7); without it every read is refused (503). */
  DB: D1;
  /** Worker secret: a Cloudflare API token limited to Access policies, and the identifiers of the one reusable policy that holds the sign-in list (SPEC §10). Unset means members cannot be added, removed or tidied. */
  CF_ACCESS_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
  CF_ACCESS_POLICY_ID?: string;
  /** Cloudflare's rate-limiting binding for the per-person write limit (SPEC §10); absent means no limit. */
  WRITE_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> };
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

async function signingKeys(teamDomain: string, refresh: boolean): Promise<AccessKey[]> {
  if (!refresh && cached && cached.from === teamDomain && Date.now() - cached.at < KEYS_TTL_MS) return cached.keys;
  const joined = loading?.from === teamDomain ? loading : null;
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
  const mine = { from: teamDomain, keys: fetchKeys(teamDomain).finally(() => void (loading === mine && (loading = null))) };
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
    if (e instanceof AccessTokenError) return reply(e.reason === "not-configured" ? 500 : 401, { error: e.reason });
    return reply(503, { error: "signing-keys-unavailable" });
  }
}

// Without the App's secrets the members file cannot be read, so the lookup fails and every write is refused (503).
const deps = (env: Env): Deps => {
  const app = { appId: env.GITHUB_APP_ID ?? "", privateKey: env.GITHUB_APP_KEY ?? "", repo: env.GITHUB_REPO ?? "" };
  return {
    verify: (request) => member(request, env),
    member: memberLookup(() => readMembersFile(app), env.FINGERPRINT_KEY ?? ""),
    github: { proposal: (n) => proposal(app, n), comment: (n, text) => postComment(app, n, text), readProposal: (n) => readWorkerProposal(app, n), syncLabels: (n, add, remove) => syncLabels(app, n, add, remove), propose: (a) => proposeNew(app, a) },
  };
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname;
    const reads: ReadDeps = {
      db: env.DB,
      verify: (r) => member(r, env),
      fingerprint: (email) => (env.FINGERPRINT_KEY ? fingerprint(email, env.FINGERPRINT_KEY) : Promise.reject(new Error("not configured"))),
      // The platform's edge cache; absent outside Cloudflare, where every read builds from D1.
      cache: (globalThis as { caches?: { default?: EdgeCache } }).caches?.default,
    };
    if (path.startsWith("/data/")) {
      // Static data files are fixture and demo data, never the instance's own (that is /api/snapshot), so only signed-in members get them.
      const allowed = await gate(request, reads, []);
      if (allowed instanceof Response) return allowed;
      try {
        return uncacheable(await env.ASSETS.fetch(request));
      } catch {
        return refuse(503, "assets-unavailable");
      }
    }
    if (!path.startsWith("/api/")) return env.ASSETS.fetch(request);
    const limiter = env.WRITE_LIMIT;
    const { CF_ACCESS_TOKEN: token, CF_ACCOUNT_ID: account, CF_ACCESS_POLICY_ID: policy } = env;
    return (
      (await handleRead(request, reads)) ??
      (await handleWrite(request, { ...reads, ...(limiter && { limit: async (key: string) => (await limiter.limit({ key })).success }), ...(token && account && policy && { access: () => cloudflareAccess({ token, account, policy }) }) })) ??
      handle(request, deps(env))
    );
  },
};
