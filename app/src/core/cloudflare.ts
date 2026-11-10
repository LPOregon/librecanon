// Cloudflare Zero Trust API shapes for the Admin › Visibility screen.
// All shapes are validated at the boundary (never cast): the API speaks in
// envelopes { success, errors, result }. Verified against the Cloudflare API
// docs for Access applications; re-check field names against a real account
// on first use (mocked in tests/e2e until then).
export const CF_BASE = "https://api.cloudflare.com/client/v4";

export class CfResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CfResponseError";
  }
}

export type CfMemberPolicy = { name: string; decision: "allow"; include: Array<{ email: { email: string } }> };
export type CfApp = { id: string; name: string; domain: string; emails: string[] };

export const cfHeaders = (token: string): Record<string, string> => ({
  authorization: `Bearer ${token}`,
  "content-type": "application/json",
});

export const listAppsPath = (accountId: string): string =>
  `/accounts/${accountId}/access/apps?per_page=100`;

export const appPath = (accountId: string, appId: string): string =>
  `/accounts/${accountId}/access/apps/${appId}`;

/** Full app body for create (POST) and update (PUT): self-hosted app with an inline allow-by-email policy. */
export function accessAppBody(args: { name: string; domain: string; emails: string[] }): Record<string, unknown> {
  const include = [...new Set(args.emails.map((e) => e.trim()).filter((e) => e.includes("@")))].map((email) => ({ email: { email } }));
  return {
    name: args.name,
    domain: args.domain,
    type: "self_hosted",
    session_duration: "24h",
    policies: [{ name: "Committee members", decision: "allow", include }],
  };
}

/** Throw unless the Cloudflare envelope reports success; returns result for the caller to shape-check. */
export function checkEnvelope(json: unknown, what: string): unknown {
  if (typeof json === "object" && json !== null && "success" in json && json.success === true && "result" in json) {
    return json.result;
  }
  let detail = "unknown error";
  if (typeof json === "object" && json !== null && "errors" in json && Array.isArray(json.errors)) {
    const first = json.errors[0];
    if (typeof first === "object" && first !== null && "message" in first) detail = String(first.message ?? detail);
  }
  throw new CfResponseError(`${what} failed: ${detail}`);
}

/** Committee emails currently allowed on an app record (reads id or uid). */
export function emailsOf(app: unknown): string[] {
  if (typeof app !== "object" || app === null || !("policies" in app) || !Array.isArray(app.policies)) return [];
  const out: string[] = [];
  for (const p of app.policies) {
    if (typeof p !== "object" || p === null || !("include" in p) || !Array.isArray(p.include)) continue;
    for (const rule of p.include) {
      if (typeof rule !== "object" || rule === null || !("email" in rule)) continue;
      const entry = rule.email;
      if (typeof entry === "object" && entry !== null && "email" in entry && typeof entry.email === "string") {
        out.push(entry.email);
      }
    }
  }
  return out;
}

export function parseApps(json: unknown): CfApp[] {
  const result = checkEnvelope(json, "list Access apps");
  if (!Array.isArray(result)) throw new CfResponseError("list Access apps failed: result is not a list");
  const apps: CfApp[] = [];
  for (const a of result) {
    if (typeof a !== "object" || a === null) continue;
    const id = "id" in a && typeof a.id === "string" ? a.id : "uid" in a && typeof a.uid === "string" ? a.uid : null;
    if (id === null || !("name" in a) || typeof a.name !== "string" || !("domain" in a) || typeof a.domain !== "string") continue;
    apps.push({ id, name: a.name, domain: a.domain, emails: emailsOf(a) });
  }
  return apps;
}

export function findApp(apps: CfApp[], domain: string): CfApp | undefined {
  const host = domain.trim().toLowerCase();
  return apps.find((a) => a.domain.toLowerCase() === host);
}

/** POST new apps, PUT existing ones (matched by domain). Returns what changed. */
export async function applyAccessPolicy(args: {
  accountId: string;
  token: string;
  name: string;
  domain: string;
  emails: string[];
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const fetchImpl = args.fetchImpl ?? fetch;
  const headers = cfHeaders(args.token.trim());
  const accountId = args.accountId.trim();
  if (!accountId) throw new Error("Enter the Cloudflare account ID.");
  const domain = args.domain.trim().toLowerCase();
  if (!domain) throw new Error("Enter the site hostname.");
  const get = async (path: string, init?: RequestInit) => {
    let res: Response;
    try {
      res = await fetchImpl(`${CF_BASE}${path}`, { headers, ...init });
    } catch {
      throw new Error("Could not reach Cloudflare. Check the connection and try again.");
    }
    if (res.status === 401 || res.status === 403) throw new Error("Cloudflare rejected the API token. Check its permissions (Access: Apps and Policies Write).");
    return res;
  };
  const existing = findApp(parseApps(await (await get(listAppsPath(accountId))).json()), domain);
  const body = JSON.stringify(accessAppBody({ name: args.name, domain, emails: args.emails }));
  if (existing) {
    const put = await get(appPath(accountId, existing.id), { method: "PUT", body });
    checkEnvelope(await put.json(), "update Access app");
    return `Access policy updated for ${domain} (${args.emails.length} member${args.emails.length === 1 ? "" : "s"}).`;
  }
  const post = await get(listAppsPath(accountId), { method: "POST", body });
  checkEnvelope(await post.json(), "create Access app");
  return `Access app created for ${domain} (${args.emails.length} member${args.emails.length === 1 ? "" : "s"}).`;
}

/** Read the current member list of the app guarding a domain. */
export async function loadAccessMembers(args: {
  accountId: string;
  token: string;
  domain: string;
  fetchImpl?: typeof fetch;
}): Promise<string[]> {
  const fetchImpl = args.fetchImpl ?? fetch;
  const headers = cfHeaders(args.token.trim());
  const accountId = args.accountId.trim();
  if (!accountId) throw new Error("Enter the Cloudflare account ID.");
  const domain = args.domain.trim().toLowerCase();
  if (!domain) throw new Error("Enter the site hostname.");
  let res: Response;
  try {
    res = await fetchImpl(`${CF_BASE}${listAppsPath(accountId)}`, { headers });
  } catch {
    throw new Error("Could not reach Cloudflare. Check the connection and try again.");
  }
  if (res.status === 401 || res.status === 403) throw new Error("Cloudflare rejected the API token. Check its permissions (Access: Apps and Policies Write).");
  const app = findApp(parseApps(await res.json()), domain);
  if (!app) throw new Error(`No Access app guards ${domain} yet — apply the policy first.`);
  return app.emails;
}
