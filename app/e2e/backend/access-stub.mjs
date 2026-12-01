// A stand-in for Cloudflare Access for the backend e2e: it publishes a signing key at /cdn-cgi/access/certs, as the team domain does,
// and hands the tests a token for any email at /token?email=. Local only: the Worker under test is pointed here by TEAM_DOMAIN.
import { createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import { createServer } from "node:http";

import { ADMIN_EMAIL, AUDIENCE, ISSUER, PORT } from "./constants.mjs";

const KID = "e2e-key";

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: KID, alg: "RS256", use: "sig" };
const b64 = (v) => Buffer.from(v).toString("base64url");

function token(email) {
  const body = `${b64(JSON.stringify({ alg: "RS256", kid: KID }))}.${b64(JSON.stringify({ iss: ISSUER, aud: [AUDIENCE], exp: Math.floor(Date.now() / 1000) + 3600, email, sub: email }))}`;
  return `${body}.${b64(sign("RSA-SHA256", Buffer.from(body), createPrivateKey(privateKey.export({ format: "pem", type: "pkcs8" }))))}`;
}

let include = [{ email: { email: ADMIN_EMAIL } }];

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", ISSUER);
  if (url.pathname === "/cdn-cgi/access/certs") {
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ keys: [jwk] }));
  }
  if (url.pathname === "/token" && url.searchParams.get("email")) {
    res.setHeader("content-type", "text/plain");
    return res.end(token(url.searchParams.get("email")));
  }
  if (url.pathname === "/policy") {
    if (req.method === "PUT") {
      try {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        include = JSON.parse(Buffer.concat(chunks).toString()).include;
      } catch {
        res.statusCode = 400;
        return res.end();
      }
    }
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ success: true, result: { include } }));
  }
  res.statusCode = 404;
  res.end();
}).listen(PORT, "127.0.0.1");
