import { beforeEach, describe, expect, it } from "vitest";
import { appJwt, installationToken, readMembersFile, repoFetch, resetTokenCache, type AppConfig } from "./githubApp";

const NOW = 1_800_000_000;
const pemOf = (der: ArrayBuffer): string =>
  `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(der))).replace(/(.{64})/g, "$1\n")}\n-----END PRIVATE KEY-----\n`;
const keys = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const PEM = pemOf(await crypto.subtle.exportKey("pkcs8", keys.privateKey));
const cfg: AppConfig = { appId: "12345", privateKey: PEM, repo: "LPOregon/librecanon-sandbox" };
const un = (s: string): Uint8Array<ArrayBuffer> => new Uint8Array(Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));

type Call = { url: string; method: string; auth: string; body?: unknown; accept?: string };
function fakeGithub(over: { installStatus?: number; tokenStatus?: number; expiresAt?: string; file?: { status: number; text: string } } = {}) {
  const calls: Call[] = [];
  let minted = 0;
  const f = (async (url: unknown, init?: RequestInit) => {
    const h = new Headers(init?.headers);
    const u = String(url);
    calls.push({ url: u, method: init?.method ?? "GET", auth: h.get("authorization") ?? "", body: init?.body ? JSON.parse(String(init.body)) : undefined, accept: h.get("accept") ?? "" });
    if (u.endsWith("/installation")) return new Response(JSON.stringify({ id: 777 }), { status: over.installStatus ?? 200 });
    if (u.endsWith("/access_tokens")) {
      minted += 1;
      return new Response(JSON.stringify({ token: `ghs_token${minted}`, expires_at: over.expiresAt ?? new Date((NOW + 3600) * 1000).toISOString() }), { status: over.tokenStatus ?? 201 });
    }
    return new Response(over.file?.text ?? "members", { status: over.file?.status ?? 200 });
  }) as typeof fetch;
  return { f, calls };
}

beforeEach(resetTokenCache);

describe("appJwt", () => {
  it("is RS256, names the App, lives under ten minutes and verifies with the public key", async () => {
    const jwt = await appJwt("12345", PEM, NOW);
    const [h, c, s] = jwt.split(".") as [string, string, string];
    expect(JSON.parse(new TextDecoder().decode(un(h)))).toEqual({ alg: "RS256", typ: "JWT" });
    const claims = JSON.parse(new TextDecoder().decode(un(c)));
    expect(claims.iss).toBe("12345");
    expect(claims.iat).toBeLessThan(NOW);
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    expect(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", keys.publicKey, un(s), new TextEncoder().encode(`${h}.${c}`))).toBe(true);
  });
  it("refuses a PKCS#1 key, naming the format and not the key", async () => {
    const err = await appJwt("1", "-----BEGIN RSA PRIVATE KEY-----\nAAAA\n-----END RSA PRIVATE KEY-----\n", NOW).catch((e) => e as Error);
    expect((err as Error).message).toContain("PKCS#8");
    expect((err as Error).message).not.toContain("AAAA");
  });
});

describe("installationToken", () => {
  it("finds the installation with the JWT, then mints a token limited to the repo and the fixed permissions", async () => {
    const g = fakeGithub();
    expect(await installationToken(cfg, g.f, NOW)).toBe("ghs_token1");
    expect(g.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET https://api.github.com/repos/LPOregon/librecanon-sandbox/installation",
      "POST https://api.github.com/app/installations/777/access_tokens",
    ]);
    expect(g.calls.every((c) => c.auth.startsWith("Bearer ") && c.auth.split(".").length === 3)).toBe(true);
    expect(g.calls[1]!.body).toEqual({ repositories: ["librecanon-sandbox"], permissions: { contents: "write", pull_requests: "write", issues: "write", metadata: "read" } });
  });
  it("reuses the token until two minutes before it expires, then mints again", async () => {
    const g = fakeGithub();
    await installationToken(cfg, g.f, NOW);
    expect(await installationToken(cfg, g.f, NOW + 3000)).toBe("ghs_token1");
    expect(g.calls).toHaveLength(2);
    expect(await installationToken(cfg, g.f, NOW + 3600 - 100)).toBe("ghs_token2");
  });
  it("does not reuse a token across another App or repo", async () => {
    const g = fakeGithub();
    await installationToken(cfg, g.f, NOW);
    expect(await installationToken({ ...cfg, repo: "LPOregon/other" }, g.f, NOW)).toBe("ghs_token2");
  });
  it.each([
    ["no installation", { installStatus: 404 }],
    ["a refused token request", { tokenStatus: 403 }],
  ])("fails on %s, without GitHub's words", async (_w, over) => {
    const err = (await installationToken(cfg, fakeGithub(over).f, NOW).catch((e) => e)) as Error;
    expect(err.message).toMatch(/^(installation lookup|installation token): \d{3}$/);
  });
  it("is not configured without an id, a key or a owner/name repo", async () => {
    for (const bad of [{ ...cfg, appId: "" }, { ...cfg, privateKey: "" }, { ...cfg, repo: "norepo" }]) {
      await expect(installationToken(bad, fakeGithub().f, NOW)).rejects.toThrow("not configured");
    }
  });
});

describe("repoFetch and readMembersFile", () => {
  it("calls only inside the repo, with the installation token", async () => {
    const g = fakeGithub();
    await repoFetch(cfg, "/issues/7/comments", {}, g.f);
    expect(g.calls[2]).toMatchObject({ url: "https://api.github.com/repos/LPOregon/librecanon-sandbox/issues/7/comments", auth: "Bearer ghs_token1" });
    await expect(repoFetch(cfg, "https://evil.example/x", {}, g.f)).rejects.toThrow("path must start");
  });
  it("reads members.yml from main as raw text, and fails on a missing file", async () => {
    const g = fakeGithub({ file: { status: 200, text: "v: 1\n" } });
    expect(await readMembersFile(cfg, g.f)).toBe("v: 1\n");
    expect(g.calls[2]).toMatchObject({ url: expect.stringContaining("/contents/members.yml?ref=main"), accept: "application/vnd.github.raw+json" });
    await expect(readMembersFile(cfg, fakeGithub({ file: { status: 404, text: "x" } }).f)).rejects.toThrow("members.yml: 404");
  });
});
