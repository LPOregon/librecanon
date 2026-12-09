// Validates a Cloudflare Access application token (SPEC.md §10, Write broker): the signed proof
// that a request came through Access, carrying the member's verified email. Pure: the caller
// supplies the signing keys and the clock. Every failure is a refusal; nothing here trusts a header.

/** A public signing key from `<team domain>/cdn-cgi/access/certs` (a JWK with its key id). */
export type AccessKey = JsonWebKey & { kid?: string };

export type AccessReason =
  | "not-configured"
  | "missing"
  | "malformed"
  | "algorithm"
  | "unknown-key"
  | "signature"
  | "issuer"
  | "audience"
  | "expired"
  | "not-yet-valid"
  | "no-email";

export class AccessTokenError extends Error {
  constructor(readonly reason: AccessReason) {
    super(`access token refused: ${reason}`);
    this.name = "AccessTokenError";
  }
}

export type VerifyOptions = {
  /** The team domain, e.g. https://team.cloudflareaccess.com (the token's `iss`). */
  issuer: string;
  /** The Access application's audience tag (the token's `aud`). */
  audience: string;
  keys: AccessKey[];
  /** Seconds since the epoch. */
  now: number;
};

const CLOCK_SKEW = 60; // seconds of tolerance for `nbf` only; an expired token is never tolerated

function decode(part: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(part)) throw new AccessTokenError("malformed");
  const bin = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function json(part: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(new TextDecoder().decode(decode(part)));
    if (v === null || typeof v !== "object" || Array.isArray(v)) throw new Error("not an object");
    return v as Record<string, unknown>;
  } catch {
    throw new AccessTokenError("malformed");
  }
}

export async function verifyAccessJwt(token: string | null | undefined, o: VerifyOptions): Promise<{ email: string; sub: string }> {
  if (!o.issuer || !o.audience) throw new AccessTokenError("not-configured");
  if (!token) throw new AccessTokenError("missing");
  const parts = token.split(".");
  if (parts.length !== 3) throw new AccessTokenError("malformed");
  const [h, p, s] = parts as [string, string, string];
  const header = json(h);
  // The algorithm is fixed here, never taken from the token: that is what stops "none" and HMAC confusion.
  if (header["alg"] !== "RS256") throw new AccessTokenError("algorithm");
  const jwk = o.keys.find((k) => typeof k.kid === "string" && k.kid === header["kid"]);
  if (!jwk) throw new AccessTokenError("unknown-key");
  const payload = json(p);
  let ok = false;
  try {
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, decode(s), new TextEncoder().encode(`${h}.${p}`));
  } catch (e) {
    if (e instanceof AccessTokenError) throw e;
    ok = false;
  }
  if (!ok) throw new AccessTokenError("signature");
  if (payload["iss"] !== o.issuer) throw new AccessTokenError("issuer");
  const aud = payload["aud"];
  if (!(Array.isArray(aud) ? aud.includes(o.audience) : aud === o.audience)) throw new AccessTokenError("audience");
  const exp = payload["exp"];
  if (typeof exp !== "number" || exp <= o.now) throw new AccessTokenError("expired");
  const nbf = payload["nbf"];
  if (typeof nbf === "number" && nbf > o.now + CLOCK_SKEW) throw new AccessTokenError("not-yet-valid");
  const email = payload["email"];
  if (typeof email !== "string" || email === "") throw new AccessTokenError("no-email");
  return { email, sub: typeof payload["sub"] === "string" ? payload["sub"] : "" };
}
