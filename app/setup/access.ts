import { SetupError, type Cf } from "./cf";

// Cloudflare Access for an instance (SPEC.md §15, Visibility): one reusable policy, one application (the whole site, or /api/* when open) and,
// for an open instance, a Bypass application for the open reads. Everything is found by name; nothing is recorded on disk.

export const OPEN_READS = ["/api/snapshot", "/api/version", "/api/editions/*", "/api/proposal-wording", "/api/document-changes"]; // SPEC.md §15 Visibility
export type Visibility = "private" | "public" | "redacted";
// Updating an Access application replaces all of it: these settings of an existing one are sent back as they were.
const APP_KEPT = [
  "session_duration",
  "same_site_cookie_attribute",
  "http_only_cookie_attribute",
  "enable_binding_cookie",
  "path_cookie_attribute",
  "cors_headers",
  "options_preflight_bypass",
  "custom_deny_message",
  "custom_deny_url",
  "custom_non_identity_deny_url",
  "custom_pages",
  "service_auth_401_redirect",
  "skip_interstitial",
  "app_launcher_visible",
  "logo_url",
  "tags",
  "allow_authenticate_via_warp",
  "allow_iframe",
  "read_service_tokens_from_header",
  "mfa_config",
];

export const accessNames = (org: string) => ({
  app: `librecanon-${org}`,
  bypass: `librecanon-${org}-open-reads`,
  policy: `librecanon-${org}-members`,
});

export type AccessOptions = {
  /** Asked only when the sign-in policy does not exist yet. */
  email?: () => Promise<string> | string;
  /** Omitted: what the instance has now (an open-reads application means open, else private). */
  visibility?: Visibility;
  /** Omitted: librecanon-<org>.<workers.dev subdomain>.workers.dev. A custom hostname must be passed again on every run. */
  hostname?: string;
};

/** The workers.dev host of the site, from the account's subdomain. */
async function defaultHost(c: Cf, org: string): Promise<string> {
  const sub = await c("GET", "/workers/subdomain").catch(() => null);
  if (!sub?.subdomain)
    throw new SetupError("this account has no workers.dev subdomain yet: open Workers & Pages in the dashboard once and choose one");
  return `librecanon-${org}.${sub.subdomain}.workers.dev`;
}

export async function ensureAccess(
  c: Cf,
  org: string,
  o: AccessOptions = {},
): Promise<{ host: string; teamDomain: string; aud: string; policyId: string }> {
  if (o.visibility && !["private", "public", "redacted"].includes(o.visibility))
    throw new SetupError("visibility is private, public or redacted");
  const host = o.hostname ?? (await defaultHost(c, org));
  const info = await c("GET", "/access/organizations").catch(() => null);
  if (!info?.auth_domain) throw new SetupError("enable Zero Trust on the account first (dashboard, Zero Trust)");
  const teamDomain = `https://${info.auth_domain}`;

  const { app: appName, bypass: bypassName, policy: policyName } = accessNames(org);
  const apps: any[] = await c.list("/access/apps");
  const policies: any[] = await c.list("/access/policies");
  const main = apps.find((a) => a.name === appName);
  const bypassApp = apps.find((a) => a.name === bypassName);
  let policy = policies.find((p) => p.name === policyName);
  let bypass = policies.find((p) => p.name === bypassName);
  // "public" stands for "not private": Access treats public and redacted alike (both open the same four reads), so the open-reads application tells enough.
  const visibility: Visibility = o.visibility ?? (bypassApp ? "public" : "private");

  // One policy belongs to one instance (SPEC.md §15: two instances syncing one policy overwrite each other's list).
  for (const [found, holder] of [
    [policy, main],
    [bypass, bypassApp],
  ] as const) {
    const held = ((holder?.policies ?? []) as { id?: string }[]).filter((p) => p.id === found?.id).length;
    if (found && (found.app_count ?? 0) > held)
      throw new SetupError(
        `policy ${found.name} is already used by another application: one policy belongs to one instance (detach it there, or give that application this instance's name)`,
      );
  }
  const others = ((main?.policies ?? []) as { id?: string; name?: string }[])
    .filter((p) => !policy || p.id !== policy.id)
    .map((p) => String(p.name));
  if (others.length)
    throw new SetupError(
      `application ${appName} has other policies (${others.join(", ")}), which this step would remove: detach them, or rename its sign-in policy to ${policyName}`,
    );
  // The policy of that name is adopted as the sign-in list, so it must be one.
  if (policy && (policy.decision !== "allow" || (policy.include ?? []).some((r: object) => "everyone" in r)))
    throw new SetupError(`policy ${policyName} lets in everyone or skips sign-in: fix or delete it in the dashboard, then run this again`);
  // This step replaces or deletes the open-reads application. The site application of an instance named <org>-open-reads has the same name.
  const foreign = ((bypassApp?.policies ?? []) as { id?: string; name?: string }[])
    .filter((p) => !bypass || p.id !== bypass.id)
    .map((p) => String(p.name));
  if (foreign.length)
    throw new SetupError(
      `application ${bypassName} has other policies (${foreign.join(", ")}), so it is not this instance's open-reads application: give this instance or that one another name, or detach them, then run this again`,
    );
  // Hosts the application covers that this run would drop: they would be left outside Access.
  const dropped = new Set(((main?.destinations ?? []) as { uri?: string }[]).map((d) => String(d.uri ?? "").split("/")[0]!));
  dropped.delete(host);
  dropped.delete("");
  if (dropped.size)
    throw new SetupError(
      `application ${appName} also covers ${[...dropped].sort().join(", ")}, which this step would leave outside Access: remove that address from the application (and the Worker), or pass it as --hostname`,
    );

  // Emailed one-time codes are the sign-in method (SPEC.md §15). Other methods added to this application by hand (passkeys) are kept.
  const idps: any[] = await c.list("/access/identity_providers");
  const otp =
    idps.find((i) => i.type === "onetimepin") ??
    (await c("POST", "/access/identity_providers", { type: "onetimepin", name: "One-time PIN", config: {} }));
  const allowed: string[] = [...(main?.allowed_idps ?? [])];
  if (!allowed.includes(otp.id)) allowed.push(otp.id);

  if (!policy) {
    const email = ((await o.email?.()) ?? "").trim();
    if (!email) throw new SetupError("an email address is needed for the sign-in list");
    policy = await c("POST", "/access/policies", { name: policyName, decision: "allow", include: [{ email: { email } }] });
  }
  const kept = Object.fromEntries(Object.entries(main ?? {}).filter(([k, v]) => APP_KEPT.includes(k) && v != null));
  const body = {
    session_duration: "24h",
    ...kept,
    name: appName,
    type: "self_hosted",
    policies: [policy.id],
    allowed_idps: allowed,
    destinations: [{ type: "public", uri: visibility !== "private" ? `${host}/api/*` : host }],
    // Skipping the method chooser only works with one method; kept as set while that holds.
    auto_redirect_to_identity: Boolean(main?.auto_redirect_to_identity) && allowed.length === 1,
  };
  const saved = main ? await c("PUT", `/access/apps/${main.id}`, body) : await c("POST", "/access/apps", body);

  if (visibility !== "private") {
    bypass ??= await c("POST", "/access/policies", { name: bypassName, decision: "bypass", include: [{ everyone: {} }] });
    const open = {
      name: bypassName,
      type: "self_hosted",
      session_duration: "24h",
      policies: [bypass.id],
      destinations: OPEN_READS.map((p) => ({ type: "public", uri: `${host}${p}` })),
    };
    if (bypassApp) await c("PUT", `/access/apps/${bypassApp.id}`, open);
    else await c("POST", "/access/apps", open);
  } else {
    // Closing an instance removes the Bypass: left behind, the open reads would stay outside Access.
    if (bypassApp) await c("DELETE", `/access/apps/${bypassApp.id}`);
    if (bypass) await c("DELETE", `/access/policies/${bypass.id}`);
  }
  return { host, teamDomain, aud: String(saved.aud), policyId: String(policy.id) };
}
