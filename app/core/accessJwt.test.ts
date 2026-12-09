// Cloudflare Access token validation (SPEC.md §10, Write broker). Tokens are signed here with a
// throwaway RSA key, so every rejection path is exercised without a network.
import { beforeAll, describe, expect, it } from "vitest";
import { AccessTokenError, verifyAccessJwt, type AccessKey } from "./accessJwt";

const ISS = "https://team.cloudflareaccess.com";
const AUD = "aud-tag-of-this-app";
const NOW = 1_800_000_000; // seconds

const b64url = (data: Uint8Array | string): string => {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
};

let priv: CryptoKey;
let otherPriv: CryptoKey;
let keys: AccessKey[];

const makeKey = async (kid: string): Promise<{ priv: CryptoKey; jwk: AccessKey }> => {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as AccessKey;
  return { priv: pair.privateKey, jwk: { ...jwk, kid } };
};

const sign = async (header: Record<string, unknown>, payload: Record<string, unknown>, key: CryptoKey = priv): Promise<string> => {
  const body = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(body));
  return `${body}.${b64url(new Uint8Array(sig))}`;
};

const good = { iss: ISS, aud: [AUD], exp: NOW + 600, iat: NOW - 10, nbf: NOW - 10, email: "jane@example.org", sub: "user-1" };
const head = { alg: "RS256", kid: "k1", typ: "JWT" };
const opts = () => ({ issuer: ISS, audience: AUD, keys, now: NOW });
const reason = async (token: string | null, o = opts()): Promise<string> =>
  verifyAccessJwt(token, o).then(
    () => "accepted",
    (e: unknown) => (e instanceof AccessTokenError ? e.reason : `threw ${String(e)}`),
  );

beforeAll(async () => {
  const a = await makeKey("k1");
  const b = await makeKey("k2");
  priv = a.priv;
  otherPriv = b.priv;
  keys = [a.jwk];
});

describe("verifyAccessJwt", () => {
  it("accepts a valid token and returns the verified email", async () => {
    expect(await verifyAccessJwt(await sign(head, good), opts())).toEqual({ email: "jane@example.org", sub: "user-1" });
  });

  it("accepts aud as a plain string too", async () => {
    expect(await reason(await sign(head, { ...good, aud: AUD }))).toBe("accepted");
  });

  it("rejects a missing or malformed token", async () => {
    expect(await reason(null)).toBe("missing");
    expect(await reason("")).toBe("missing");
    expect(await reason("a.b")).toBe("malformed");
    expect(await reason("!!!.???.###")).toBe("malformed");
  });

  it("rejects every algorithm but RS256, including none", async () => {
    const t = await sign(head, good);
    const [, p, s] = t.split(".");
    expect(await reason(`${b64url(JSON.stringify({ alg: "none", kid: "k1" }))}.${p}.`)).toBe("algorithm");
    expect(await reason(`${b64url(JSON.stringify({ alg: "HS256", kid: "k1" }))}.${p}.${s}`)).toBe("algorithm");
  });

  it("rejects an unknown key id", async () => {
    expect(await reason(await sign({ ...head, kid: "k2" }, good, otherPriv))).toBe("unknown-key");
  });

  it("rejects a token signed by another key under a known key id", async () => {
    expect(await reason(await sign(head, good, otherPriv))).toBe("signature");
  });

  it("rejects a payload changed after signing", async () => {
    const [h, , s] = (await sign(head, good)).split(".");
    const forged = b64url(JSON.stringify({ ...good, email: "chair@example.org" }));
    expect(await reason(`${h}.${forged}.${s}`)).toBe("signature");
  });

  it("rejects the wrong issuer and the wrong audience", async () => {
    expect(await reason(await sign(head, { ...good, iss: "https://evil.cloudflareaccess.com" }))).toBe("issuer");
    expect(await reason(await sign(head, { ...good, aud: ["another-app"] }))).toBe("audience");
    expect(await reason(await sign(head, { ...good, aud: undefined }))).toBe("audience");
  });

  it("rejects an expired token, one without an expiry, and one not yet valid", async () => {
    expect(await reason(await sign(head, { ...good, exp: NOW }))).toBe("expired");
    expect(await reason(await sign(head, { ...good, exp: undefined }))).toBe("expired");
    expect(await reason(await sign(head, { ...good, nbf: NOW + 300 }))).toBe("not-yet-valid");
  });

  it("rejects a token with no email (a service token)", async () => {
    expect(await reason(await sign(head, { ...good, email: undefined, common_name: "svc" }))).toBe("no-email");
    expect(await reason(await sign(head, { ...good, email: "" }))).toBe("no-email");
  });

  it("refuses to run without an issuer, an audience or keys (fails closed)", async () => {
    const t = await sign(head, good);
    expect(await reason(t, { ...opts(), audience: "" })).toBe("not-configured");
    expect(await reason(t, { ...opts(), issuer: "" })).toBe("not-configured");
    expect(await reason(t, { ...opts(), keys: [] })).toBe("unknown-key");
  });
});
