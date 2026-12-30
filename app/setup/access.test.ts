import { describe, expect, it } from "vitest";
import { OPEN_READS, ensureAccess } from "./access";
import { refused, world, writes } from "./testkit";

const SENTINEL = "sentinel-address@example.org";
const email = () => SENTINEL;
const POLICY = { id: "p", name: "librecanon-acme-members", decision: "allow" };
const created = (w: ReturnType<typeof world>) => writes(w).filter((r) => r.method === "POST");

describe("ensureAccess", () => {
  it("private_access", async () => {
    const w = world();
    const got = await ensureAccess(w.c, "acme", { email });
    expect(created(w).map((r) => r.path.split("/").pop())).toEqual(["identity_providers", "policies", "apps"]); // one-time codes, one policy, one application
    const app = w.app("librecanon-acme");
    expect(app.destinations).toEqual([{ type: "public", uri: "librecanon-acme.team.workers.dev" }]);
    expect(app.allowed_idps).toEqual([w.state.idps[0].id]);
    expect(w.state.idps[0].type).toBe("onetimepin");
    expect(JSON.stringify(w.state.requests.filter((r) => r.path.endsWith("/apps")))).not.toContain(SENTINEL);
    expect(got).toEqual({
      host: "librecanon-acme.team.workers.dev",
      teamDomain: "https://team.cloudflareaccess.com",
      aud: app.aud,
      policyId: w.state.policies[0].id,
    });

    Object.assign(app, { session_duration: "168h", auto_redirect_to_identity: true });
    app.allowed_idps.push("passkey");
    const n = w.state.requests.length;
    await ensureAccess(w.c, "acme");
    expect(
      writes(w)
        .filter((r) => w.state.requests.indexOf(r) >= n)
        .filter((r) => r.method !== "PUT"),
    ).toEqual([]); // a rerun creates and removes nothing
    const kept = w.app("librecanon-acme");
    expect(kept.allowed_idps).toContain("passkey");
    expect(kept.session_duration).toBe("168h"); // what was set by hand survives
    expect(kept.auto_redirect_to_identity).toBe(false); // no auto-redirect past a choice of two methods
    expect(kept.aud).toBe(got.aud);
  });

  it("adopts_a_hand_made_application", async () => {
    const app = {
      id: "a",
      name: "librecanon-acme",
      aud: "old-aud",
      policies: [{ id: "p", name: POLICY.name }],
      session_duration: "168h",
      same_site_cookie_attribute: "lax",
      allowed_idps: ["otp", "passkey"],
      created_at: "then",
    };
    const w = world();
    w.state.policies.push({ ...POLICY });
    w.state.apps.push({ ...app });
    w.state.idps.push({ id: "otp", type: "onetimepin" });
    const got = await ensureAccess(w.c, "acme");
    expect(writes(w).map((r) => r.method)).toEqual(["PUT"]); // adopted: no new policy, no address asked, nothing removed
    const sent = writes(w)[0]!.body as Record<string, unknown>;
    expect([sent["session_duration"], sent["same_site_cookie_attribute"], sent["allowed_idps"]]).toEqual([
      "168h",
      "lax",
      ["otp", "passkey"],
    ]);
    expect(sent).not.toHaveProperty("created_at");
    expect(got.aud).toBe("old-aud");

    for (const [extra, words] of [
      [
        {
          policies: [
            { id: "p", name: POLICY.name },
            { id: "q", name: "robots" },
          ],
        },
        "robots",
      ],
      [{ destinations: [{ type: "public", uri: "old.example.org" }] }, "old.example.org"],
    ] as const) {
      const x = world();
      x.state.policies.push({ ...POLICY });
      x.state.apps.push({ ...app, ...extra });
      await refused(ensureAccess(x.c, "acme"), words);
      expect(writes(x)).toEqual([]);
    }
  });

  it("shared_bypass_policy_refused_before_any_write", async () => {
    const w = world();
    w.state.policies.push({ id: "b", name: "librecanon-acme-open-reads", decision: "bypass" });
    w.state.apps.push({ id: "x", name: "someone-else", policies: [{ id: "b" }] });
    await refused(ensureAccess(w.c, "acme", { email }), "another application");
    expect(writes(w)).toEqual([]);
  });

  it("adopts a sign-in policy only when it allows a named list", async () => {
    for (const extra of [{ decision: "bypass" }, { decision: "non_identity" }, { include: [{ everyone: {} }] }]) {
      const w = world();
      w.state.policies.push({ ...POLICY, ...extra });
      await refused(ensureAccess(w.c, "acme", { email }), "lets in everyone or skips sign-in");
      expect(writes(w)).toEqual([]);
    }
    const w = world();
    w.state.policies.push({ ...POLICY, include: [{ email: { email: SENTINEL } }] });
    await ensureAccess(w.c, "acme");
    expect(w.app("librecanon-acme").policies).toEqual([{ id: "p", name: POLICY.name }]);
  });

  // The open-reads application of "acme" and the site application of "acme-open-reads" have the same name.
  it.each(["private", "public"] as const)("leaves another instance's application of the same name as it is (%s)", async (visibility) => {
    const w = world();
    await ensureAccess(w.c, "acme-open-reads", { email });
    const theirs = structuredClone(w.app("librecanon-acme-open-reads"));
    const before = writes(w).length;
    await refused(ensureAccess(w.c, "acme", { email, visibility }), "librecanon-acme-open-reads has other policies");
    await refused(ensureAccess(w.c, "acme", { email }), "librecanon-acme-open-reads has other policies");
    expect(writes(w).length).toBe(before);
    expect(w.app("librecanon-acme-open-reads")).toEqual(theirs);
  });

  it("public_then_private", async () => {
    const w = world();
    await ensureAccess(w.c, "acme", { visibility: "public", email });
    expect(w.app("librecanon-acme").destinations[0].uri.endsWith("/api/*")).toBe(true);
    const opened = w.app("librecanon-acme-open-reads");
    expect(opened.destinations.map((d: { uri: string }) => d.uri.split(".workers.dev")[1])).toEqual(OPEN_READS);
    expect(w.state.policies.map((p) => p.decision)).toEqual(["allow", "bypass"]);
    await ensureAccess(w.c, "acme");
    expect(w.app("librecanon-acme-open-reads"), "no visibility keeps what the instance has").toBeTruthy();
    await ensureAccess(w.c, "acme", { visibility: "private" });
    expect(w.app("librecanon-acme-open-reads")).toBeUndefined();
    expect(w.state.policies.map((p) => p.decision)).toEqual(["allow"]);
    expect(w.app("librecanon-acme").destinations).toEqual([{ type: "public", uri: "librecanon-acme.team.workers.dev" }]);
  });

  it("a custom hostname is the application's address", async () => {
    const w = world();
    const got = await ensureAccess(w.c, "acme", { email, hostname: "laws.example.org" });
    expect(got.host).toBe("laws.example.org");
    expect(w.app("librecanon-acme").destinations).toEqual([{ type: "public", uri: "laws.example.org" }]);
    await refused(ensureAccess(w.c, "acme"), "laws.example.org"); // dropping it would leave it outside Access
  });

  it("policy_used_elsewhere_refused", async () => {
    const other = { id: "x", name: "someone-else", aud: "a", policies: [{ id: "p" }] };
    const ours = { id: "y", name: "librecanon-acme", aud: "b", policies: [{ id: "p" }] };
    for (const apps of [[other], [other, ours]]) {
      const w = world();
      w.state.policies.push({ ...POLICY });
      w.state.apps.push(...apps.map((a) => ({ ...a })));
      await refused(ensureAccess(w.c, "acme"), "another application");
      expect(writes(w)).toEqual([]);
    }
  });

  it("needs a workers.dev subdomain, Zero Trust and an address for a new policy", async () => {
    await refused(ensureAccess(world({ subdomain: null }).c, "acme", { email }), "workers.dev subdomain");
    await refused(ensureAccess(world({ authDomain: null }).c, "acme", { email }), "Zero Trust");
    const w = world();
    await refused(ensureAccess(w.c, "acme", { email: () => " " }), "email address");
    expect(w.state.apps).toEqual([]);
  });
});
