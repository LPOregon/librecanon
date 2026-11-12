// The write broker's request handling (SPEC.md §10). Everything the Worker decides lives here, behind
// injected dependencies, so each refusal is unit-tested without Cloudflare or GitHub.
// Order of checks: method and path, same-origin Origin, sign-in, member, JSON body, role for the set,
// then the proposal's own set. Every failure is a refusal; no GitHub or Cloudflare output reaches the caller.
import { buildIssueComment, isSafeName } from "../src/core/marker";
import type { Member } from "../src/core/members";

export type { Member };

export type Deps = {
  /** The verified sign-in, or the refusal to return. */
  verify(request: Request): Promise<{ email: string } | Response>;
  /** The members file entry for a verified email. */
  member(email: string): Promise<Member | undefined>;
  github: {
    /** The set a pull request belongs to, or null when it is not a proposal of this instance. */
    proposalSet(number: number): Promise<string | null>;
    comment(number: number, text: string): Promise<void>;
  };
};

/** Roles that may do each operation (SPEC.md §10, Members and roles). An unknown role may do nothing. */
const MAY: Record<string, readonly string[]> = {
  comment: ["alternate", "nonvoting", "member", "chair"],
};

const MAX_BODY = 100_000; // bytes of request; the field limits below are tighter
const MAX_COMMENT = 20_000;
const MAX_QUOTE = 5_000;
const SET_ID = /^[a-z0-9][a-z0-9-]*$/;

export const reply = (status: number, body: Record<string, unknown>): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** Parse the JSON object body, allowing only the listed keys. */
async function readJson(request: Request, keys: readonly string[]): Promise<Record<string, unknown> | Response> {
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return reply(415, { error: "json-required" });
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY) return reply(413, { error: "too-large" });
  const text = await request.text();
  if (text.length > MAX_BODY) return reply(413, { error: "too-large" });
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return reply(400, { error: "bad-json" });
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return reply(400, { error: "bad-request" });
  const obj = parsed as Record<string, unknown>;
  if (Object.keys(obj).some((k) => !keys.includes(k))) return reply(400, { error: "bad-request" });
  return obj;
}

const text = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v.trim() !== "" && v.length <= max && !v.includes("<!--") ? v : undefined;

/** POST /api/comment {set, number, quote?, body}: any role may comment. */
async function comment(request: Request, deps: Deps): Promise<Response> {
  const who = await deps.verify(request);
  if (who instanceof Response) return who;
  let member: Member | undefined;
  try {
    member = await deps.member(who.email);
  } catch {
    return reply(503, { error: "members-unavailable" }); // the file is missing or invalid: fail closed
  }
  if (!member) return reply(403, { error: "not-on-list" });
  // The name goes into a marker the reader trusts, so a name with markup is a broken members file, not a request.
  if (!isSafeName(member.name)) return reply(500, { error: "bad-member-name" });

  const b = await readJson(request, ["set", "number", "quote", "body"]);
  if (b instanceof Response) return b;
  const set = b["set"];
  const number = b["number"];
  const body = text(b["body"], MAX_COMMENT);
  // An HTML comment in the text is refused: the App's records are trusted, so a member must not be able
  // to write a status or proposal marker through it (SPEC.md §5).
  const quote = b["quote"] === undefined ? undefined : text(b["quote"], MAX_QUOTE);
  if (typeof set !== "string" || !SET_ID.test(set) || !Number.isSafeInteger(number) || (number as number) < 1 || !body || (b["quote"] !== undefined && !quote)) {
    return reply(400, { error: "bad-request" });
  }

  if (!MAY["comment"]!.includes(member.roles[set] ?? "")) return reply(403, { error: "forbidden" });

  // The role is for the set in the request, so the proposal must belong to that set.
  try {
    if ((await deps.github.proposalSet(number as number)) !== set) return reply(404, { error: "not-found" });
    await deps.github.comment(number as number, buildIssueComment(member.name, quote, body));
  } catch {
    return reply(502, { error: "github-failed" });
  }
  return reply(201, { ok: true });
}

export async function handle(request: Request, deps: Deps): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/api/whoami") {
    if (request.method !== "GET") return reply(405, { error: "method-not-allowed" });
    const who = await deps.verify(request);
    return who instanceof Response ? who : reply(200, { email: who.email });
  }
  if (url.pathname === "/api/comment") {
    if (request.method !== "POST") return reply(405, { error: "method-not-allowed" });
    // Same-origin only: a cross-site page cannot make a signed-in member's browser write.
    if (request.headers.get("origin") !== url.origin) return reply(403, { error: "bad-origin" });
    return comment(request, deps);
  }
  return reply(404, { error: "not-found" });
}
