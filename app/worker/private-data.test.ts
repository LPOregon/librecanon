import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fingerprint } from "../src/core/members";

const read = vi.hoisted(() => vi.fn<() => Promise<string>>());
vi.mock("./githubApp", async (importOriginal) => ({ ...(await importOriginal<typeof import("./githubApp")>()), readMembersFile: read }));
import worker from "./index";

const issuer = "https://private-data-test.cloudflareaccess.com";
const audience = "test-audience";
const key = "fingerprint-key";
const b64 = (s: string | Uint8Array) => btoa(typeof s === "string" ? s : String.fromCharCode(...s)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
let signing: CryptoKey;
let jwk: JsonWebKey;
let roster: string;
const assets = vi.fn<(request: Request) => Promise<Response>>();
const env = (visibility?: string) => ({ TEAM_DOMAIN: issuer, POLICY_AUD: audience, FINGERPRINT_KEY: key, VISIBILITY: visibility, ASSETS: { fetch: assets } });
const sign = async (claims: Record<string, unknown> = {}, privateKey = signing) => {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64(JSON.stringify({ alg: "RS256", kid: "test" }))}.${b64(JSON.stringify({ iss: issuer, aud: [audience], exp: now + 600, email: "member@example.org", sub: "member", ...claims }))}`;
  return `${body}.${b64(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(body))))}`;
};
const request = (token?: string, init: RequestInit = {}) => new Request("https://example.org/data/snapshot.json", { ...init, headers: { ...(token ? { "cf-access-jwt-assertion": token } : {}), ...(init.headers ?? {}) } });

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  signing = pair.privateKey;
  jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "test" } as JsonWebKey;
  const id = await fingerprint("member@example.org", key);
  const other = await fingerprint("admin@example.org", key);
  roster = `v: 1\nmembers:\n  - name: Admin\n    id: ${other}\n    admin: true\n    roles: {}\n  - name: Member\n    id: ${id}\n    roles: {}\n`;
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ keys: [jwk] })));
});
beforeEach(() => {
  read.mockReset().mockResolvedValue(roster);
  assets.mockReset().mockImplementation(async (req) => req.headers.has("if-none-match") ? new Response(null, { status: 304, headers: { etag: '"v1"', "cache-control": "public" } }) : new Response(req.method === "HEAD" ? null : "record", { status: 200, headers: { etag: '"v1"', "content-type": "application/json", "cache-control": "public" } }));
});

describe("private data boundary", () => {
  it("refuses missing, forged, expired and wrong-audience tokens before assets", async () => {
    const other = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
    for (const token of [undefined, await sign({}, other.privateKey), await sign({ exp: 1 }), await sign({ aud: ["wrong"] })]) {
      const res = await worker.fetch(request(token), env("private"));
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(await res.text()).not.toContain("member@example.org");
    }
    expect(assets).not.toHaveBeenCalled();
  });
  it("refuses nonmembers and invalid or unavailable rosters before assets", async () => {
    const token = await sign({ email: "other@example.org" });
    expect((await worker.fetch(request(token), env("private"))).status).toBe(403);
    read.mockRejectedValueOnce(new Error("secret"));
    const unavailable = await worker.fetch(request(await sign()), env("private"));
    expect(unavailable.status).toBe(503);
    expect(await unavailable.text()).not.toContain("secret");
    read.mockResolvedValueOnce("invalid");
    expect((await worker.fetch(request(await sign()), env("private"))).status).toBe(503);
    expect(unavailable.headers.get("cache-control")).toBe("private, no-store");
    expect(assets).not.toHaveBeenCalled();
  });
  it("reads fresh membership on every request", async () => {
    const token = await sign();
    const first = await worker.fetch(request(token), env("private"));
    expect(first.status).toBe(200);
    expect(await first.text()).toBe("record");
    expect(first.headers.get("cache-control")).toBe("private, no-store");
    read.mockResolvedValueOnce(roster.replace(/  - name: Member[\s\S]*$/, ""));
    expect((await worker.fetch(request(token), env("private"))).status).toBe(403);
    expect(assets).toHaveBeenCalledTimes(1);
  });
  it("defaults missing and unknown visibility to private and bypasses public/redacted", async () => {
    for (const visibility of [undefined, "unknown"]) expect((await worker.fetch(request(), env(visibility))).status).toBe(401);
    for (const visibility of ["public", "redacted"]) expect((await worker.fetch(request(), env(visibility))).status).toBe(200);
    expect(assets).toHaveBeenCalledTimes(2);
  });
  it("preserves HEAD and conditional asset responses without permitting caching", async () => {
    const token = await sign();
    for (const init of [{ method: "HEAD" }, { headers: { "if-none-match": '"v1"' } }]) {
      const res = await worker.fetch(request(token, init), env("private"));
      expect(res.status).toBe(init.method ? 200 : 304);
      expect(await res.text()).toBe("");
      expect(res.headers.get("etag")).toBe('"v1"');
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
  });
});
