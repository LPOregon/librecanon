// The write broker's request handling (SPEC.md §10). Everything the Worker decides lives here, behind
// injected dependencies, so each refusal is unit-tested without Cloudflare or GitHub.
// Order of checks: method and path, same-origin Origin, sign-in, member, JSON body, role for the set,
// then the proposal's own set. Every failure is a refusal; no GitHub or Cloudflare output reaches the caller.
import { buildIssueComment, isSafeName } from "../src/core/marker";
import { buildStatusComment, labelSyncOps } from "../src/core/statusRecord";
import type { Member } from "../src/core/members";
import type { ProposalInfo } from "./proposals";

export type { Member };

export type Deps = {
  /** The verified sign-in, or the refusal to return. */
  verify(request: Request): Promise<{ email: string } | Response>;
  /** The members file entry for a verified email. */
  member(email: string): Promise<Member | undefined>;
  github: {
    /** The proposal a pull request belongs to, or null when it is not a proposal of this instance. */
    proposal(number: number): Promise<ProposalInfo | null>;
    comment(number: number, text: string): Promise<void>;
    syncLabels(number: number, add: string[], remove: string[]): Promise<void>;
  };
};

/** Roles that may do each operation (SPEC.md §10, Members and roles). An unknown role may do nothing. */
const MAY: Record<string, readonly string[]> = {
  comment: ["alternate", "nonvoting", "member", "chair"],
  status: ["member", "chair"],
};

const MAX_BODY = 100_000; // bytes of request; the field limits below are tighter
const MAX_COMMENT = 20_000;
const MAX_QUOTE = 5_000;
const MAX_NOTE = 500;
const MAX_BALLOT = 100;
const SET_ID = /^[a-z0-9][a-z0-9-]*$/;
const DATE_ID = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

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
    if ((await deps.github.proposal(number as number))?.set !== set) return reply(404, { error: "not-found" });
    await deps.github.comment(number as number, buildIssueComment(member.name, quote, body));
  } catch {
    return reply(502, { error: "github-failed" });
  }
  return reply(201, { ok: true });
}

/** A one-line field with no marker syntax: the marker cannot be closed or extended through it. */
const line = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v.length >= 1 && v.length <= max && v.trim() !== "" && !v.includes("\n") && !v.includes("\r") && !v.includes("<!--") && !v.includes("-->") ? v : undefined;

/** YYYY-MM-DD that is a real calendar date and not after today UTC + 1 day. */
const validDate = (v: unknown, todayMs: number): string | undefined => {
  if (typeof v !== "string" || !DATE_ID.test(v)) return undefined;
  const [y, m, d] = v.split("-").map(Number);
  const ms = Date.UTC(y!, m! - 1, d!);
  if (new Date(ms).toISOString().slice(0, 10) !== v || ms > todayMs + DAY_MS) return undefined;
  return v;
};

/** Exactly yes, no and abstain, each an integer 0-1000. */
const validTally = (v: unknown): { yes: number; no: number; abstain: number } | undefined => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return undefined;
  const r = v as Record<string, unknown>;
  const keys = Object.keys(r);
  if (keys.length !== 3 || !["yes", "no", "abstain"].every((k) => keys.includes(k))) return undefined;
  const out = { yes: r["yes"], no: r["no"], abstain: r["abstain"] };
  if (!Object.values(out).every((n) => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 1000)) return undefined;
  return out as { yes: number; no: number; abstain: number };
};

/** POST /api/status {set, number, status, date?, note?, tally?, ballot?}: a member or the chair records the committee's decision. */
async function status(request: Request, deps: Deps, now: Date): Promise<Response> {
  const who = await deps.verify(request);
  if (who instanceof Response) return who;
  let member: Member | undefined;
  try {
    member = await deps.member(who.email);
  } catch {
    return reply(503, { error: "members-unavailable" });
  }
  if (!member) return reply(403, { error: "not-on-list" });
  if (!isSafeName(member.name)) return reply(500, { error: "bad-member-name" });

  const b = await readJson(request, ["set", "number", "status", "date", "note", "tally", "ballot"]);
  if (b instanceof Response) return b;
  const todayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const set = b["set"];
  const number = b["number"];
  const statusId = b["status"];
  const date = b["date"] === undefined ? new Date(todayMs).toISOString().slice(0, 10) : validDate(b["date"], todayMs);
  const note = b["note"] === undefined ? undefined : line(b["note"], MAX_NOTE);
  const ballot = b["ballot"] === undefined ? undefined : line(b["ballot"], MAX_BALLOT);
  const tally = b["tally"] === undefined ? undefined : validTally(b["tally"]);
  if (
    typeof set !== "string" || !SET_ID.test(set) || !Number.isSafeInteger(number) || (number as number) < 1 ||
    typeof statusId !== "string" || (b["date"] !== undefined && !date) || (b["note"] !== undefined && !note) ||
    (b["ballot"] !== undefined && !ballot) || (b["tally"] !== undefined && !tally)
  ) {
    return reply(400, { error: "bad-request" });
  }

  if (!MAY["status"]!.includes(member.roles[set] ?? "")) return reply(403, { error: "forbidden" });

  let p: ProposalInfo | null;
  try {
    p = await deps.github.proposal(number as number);
  } catch {
    return reply(502, { error: "github-failed" });
  }
  // The role is for the set in the request, so the proposal must belong to that set.
  if (!p || p.set !== set) return reply(404, { error: "not-found" });
  if (!p.open) return reply(409, { error: "closed" });
  const def = p.statuses.find((s) => s.id === statusId);
  if (!def || !def.applies_to.includes(p.kind)) return reply(400, { error: "bad-status" });
  if (def.roles && !def.roles.includes(member.roles[set] ?? "")) return reply(403, { error: "reserved" });

  try {
    await deps.github.comment(number as number, buildStatusComment(statusId as string, { date, by: member.name, note, tally, ballot }));
  } catch {
    return reply(502, { error: "github-failed" });
  }
  const ops = labelSyncOps(p.labels, statusId as string);
  try {
    await deps.github.syncLabels(number as number, ops.add, ops.remove);
  } catch {
    return reply(201, { ok: true, labelSynced: false });
  }
  return reply(201, { ok: true });
}

export async function handle(request: Request, deps: Deps, now: Date = new Date()): Promise<Response> {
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
  if (url.pathname === "/api/status") {
    if (request.method !== "POST") return reply(405, { error: "method-not-allowed" });
    if (request.headers.get("origin") !== url.origin) return reply(403, { error: "bad-origin" });
    return status(request, deps, now);
  }
  return reply(404, { error: "not-found" });
}
