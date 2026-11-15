// The Worker's GitHub credential (SPEC.md §10, Credential): a GitHub App. The private key signs a short JWT;
// the JWT buys a one-hour installation token limited to this repo and the App's fixed permissions.
// No token, key or GitHub response body is ever logged or put in an error.

export type AppConfig = { appId: string; privateKey: string; repo: string };

const API = "https://api.github.com";
const HEADERS = { accept: "application/vnd.github+json", "user-agent": "librecanon-worker" };
const PERMISSIONS = { contents: "write", pull_requests: "write", issues: "write", metadata: "read" };
const b64url = (b: ArrayBuffer | string): string =>
  btoa(typeof b === "string" ? b : String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** The key as setup stores it: PKCS#8 PEM (tools/create_github_app.py converts GitHub's PKCS#1). */
async function importKey(pem: string): Promise<CryptoKey> {
  if (!pem.includes("BEGIN PRIVATE KEY")) throw new Error("GitHub App key must be PKCS#8 (BEGIN PRIVATE KEY)");
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0));
  return crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
}

/** The App's own JWT, valid for ten minutes at most (GitHub's limit); `iat` is back-dated for clock drift. */
export async function appJwt(appId: string, pem: string, now: number): Promise<string> {
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: appId }));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", await importKey(pem), new TextEncoder().encode(`${head}.${claims}`));
  return `${head}.${claims}.${b64url(sig)}`;
}

let cached: { key: string; token: string; expires: number } | null = null;

/** A usable installation token for the repo, minted at most once an hour per isolate. */
export async function installationToken(c: AppConfig, fetchImpl: typeof fetch = fetch, now: number = Math.floor(Date.now() / 1000)): Promise<string> {
  const key = `${c.appId}/${c.repo}`;
  if (cached && cached.key === key && cached.expires - 120 > now) return cached.token;
  const [, name] = c.repo.split("/");
  if (!c.appId || !c.privateKey || !name) throw new Error("GitHub App is not configured");
  const auth = { ...HEADERS, authorization: `Bearer ${await appJwt(c.appId, c.privateKey, now)}` };
  const inst = await fetchImpl(`${API}/repos/${c.repo}/installation`, { headers: auth });
  if (!inst.ok) throw new Error(`installation lookup: ${inst.status}`);
  const { id } = (await inst.json()) as { id?: number };
  const res = await fetchImpl(`${API}/app/installations/${id}/access_tokens`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ repositories: [name], permissions: PERMISSIONS }),
  });
  if (!res.ok) throw new Error(`installation token: ${res.status}`);
  const t = (await res.json()) as { token?: string; expires_at?: string };
  if (!t.token || !t.expires_at) throw new Error("installation token: unexpected response");
  cached = { key, token: t.token, expires: Math.floor(Date.parse(t.expires_at) / 1000) };
  return t.token;
}

/** A GitHub call inside the instance repo only: `path` is relative to /repos/<owner>/<name>. */
export async function repoFetch(c: AppConfig, path: string, init: RequestInit = {}, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (!path.startsWith("/")) throw new Error("repoFetch: path must start with /");
  const headers = { ...HEADERS, ...(init.headers as Record<string, string> | undefined), authorization: `Bearer ${await installationToken(c, fetchImpl)}` };
  return fetchImpl(`${API}/repos/${c.repo}${path}`, { ...init, headers });
}

/** A GitHub API call (REST or GraphQL) authenticated with the App's installation token. */
export async function appFetch(
  c: AppConfig,
  input: RequestInfo | URL,
  init: RequestInit = {},
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const url = String(input);
  if (!url.startsWith(`${API}/`)) throw new Error("appFetch: URL must target api.github.com");
  const headers = {
    ...HEADERS,
    ...(init.headers as Record<string, string> | undefined),
    authorization: `Bearer ${await installationToken(c, fetchImpl)}`,
  };
  return fetchImpl(url, { ...init, headers });
}

/** members.yml from main, always fresh (SPEC.md §10: a role is read at the request, never cached). */
export async function readMembersFile(c: AppConfig, fetchImpl: typeof fetch = fetch): Promise<string> {
  const res = await repoFetch(c, "/contents/members.yml?ref=main", { headers: { accept: "application/vnd.github.raw+json", "cache-control": "no-cache" } }, fetchImpl);
  if (!res.ok) throw new Error(`members.yml: ${res.status}`);
  return res.text();
}

/** Tests only. */
export const resetTokenCache = (): void => { cached = null; };
