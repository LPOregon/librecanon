// The site Worker's script (SPEC.md §10, Write broker). Static files never reach this code: only
// `/api/*` does (`run_worker_first` in wrangler.toml). Today it holds one route, the proof that a
// member's Cloudflare Access sign-in reaches server code and validates. It holds no credential yet.
import { AccessTokenError, verifyAccessJwt, type AccessKey } from "../src/core/accessJwt";

type Env = {
  /** e.g. https://team.cloudflareaccess.com */
  TEAM_DOMAIN?: string;
  /** The Access application's audience tag. */
  POLICY_AUD?: string;
  ASSETS: { fetch: (request: Request) => Promise<Response> };
};

const KEYS_TTL_MS = 60 * 60 * 1000; // Access rotates keys every six weeks and keeps old ones a week
let cached: { at: number; from: string; keys: AccessKey[] } | null = null;

async function signingKeys(teamDomain: string, refresh: boolean): Promise<AccessKey[]> {
  if (!refresh && cached && cached.from === teamDomain && Date.now() - cached.at < KEYS_TTL_MS) return cached.keys;
  const res = await fetch(`${teamDomain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`signing keys: ${res.status}`);
  const body = (await res.json()) as { keys?: AccessKey[] };
  cached = { at: Date.now(), from: teamDomain, keys: Array.isArray(body.keys) ? body.keys : [] };
  return cached.keys;
}

const reply = (status: number, body: Record<string, unknown>): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    if (url.pathname === "/api/whoami" && request.method === "GET") {
      const who = await member(request, env);
      return who instanceof Response ? who : reply(200, { email: who.email });
    }
    return reply(404, { error: "not-found" });
  },
};
