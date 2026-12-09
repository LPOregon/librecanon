// Machine review (SPEC §9; §20): the Worker sends one open, filed proposal's wording to the OpenAI-compatible
// endpoint the operator set in Cloudflare, and keeps the reply as plain text for the committee. It advises only: it never edits text,
// files anything, changes a status or moves data_version. The prompt is built from revision rows alone (core/review.ts), so no name,
// fingerprint, comment, passage idea, wording suggestion or status note is ever sent. No answer, row or log line holds the key or the
// endpoint's own words: a refusal's body is cancelled unread, and people see only the fixed REVIEW_FAILURE texts.
import {
  AUTO_TIMEOUT_MS,
  isReviewFailure,
  type ReviewView,
  MAX_PROMPT_CHARS,
  MAX_REPLY_BYTES,
  promptChars,
  proposalMessages,
  replyText,
  REVIEW_TIMEOUT_MS,
  TEST_TIMEOUT_MS,
  type ChatMessage,
  type ReviewFailure,
  type ReviewItem,
} from "../core/review";
import { sha256Hex } from "../core/hash";
import { problems } from "./admin";
import { chainBases, type Bases, type Change } from "./propose";
import { privately, refuse, type ReadDeps } from "./read";
import { endpointHost, modelName } from "./reviewSettings";
import { MAY, SET_ID, commit, created, guard, holds, mayDo, type Ctx, type Member, type WriteDeps } from "./writeKit";

type Outcome = { ok: true; text: string } | { ok: false; reason: ReviewFailure; status?: number };
type Row = Record<string, unknown>;

const PRIVATE = { "content-type": "application/json", "cache-control": "private, no-store" };
/** Timestamps compared as text in SQL must share one form. */
const iso = (s: string) => new Date(Date.parse(s)).toISOString();
const cancel = async (res: Response) => {
  try {
    await res.body?.cancel();
  } catch {
    /* already closed */
  }
};
const errorName = (e: unknown) =>
  typeof e === "object" && e !== null && typeof (e as { name?: unknown }).name === "string" ? (e as { name: string }).name : "";

/** One non-streaming chat completion. Never follows a redirect, never reads a refusal's body, and reads at most MAX_REPLY_BYTES of a success. */
async function callModel(deps: WriteDeps, model: string, messages: ChatMessage[], timeoutMs: number): Promise<Outcome> {
  const review = deps.review;
  if (!review) return { ok: false, reason: "unreachable" };
  let res: Response;
  try {
    res = await (deps.outbound ?? fetch)(`${review.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${review.key}` },
      body: JSON.stringify({ model, messages, stream: false }),
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const name = errorName(e);
    return { ok: false, reason: name === "TimeoutError" || name === "AbortError" ? "timeout" : "unreachable" };
  }
  if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
    await cancel(res);
    return { ok: false, reason: "endpoint-error", ...(res.status > 0 && { status: res.status }) };
  }
  if (!res.ok) {
    await cancel(res);
    const reason: ReviewFailure =
      res.status === 401 || res.status === 403
        ? "refused-key"
        : res.status === 404
          ? "not-found"
          : res.status === 429
            ? "rate-limited"
            : "endpoint-error";
    return { ok: false, reason, status: res.status };
  }
  const reader = res.body?.getReader();
  if (!reader) return { ok: false, reason: "bad-reply" };
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > MAX_REPLY_BYTES) {
        await reader.cancel().catch(() => {});
        return { ok: false, reason: "bad-reply" };
      }
      chunks.push(part.value);
    }
  } catch (e) {
    const name = errorName(e);
    return { ok: false, reason: name === "TimeoutError" || name === "AbortError" ? "timeout" : "unreachable" };
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) (bytes.set(c, at), (at += c.byteLength));
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return { ok: false, reason: "bad-reply" };
  }
  // A reply that echoes the key (a buggy or hostile endpoint) must not put it in D1 or in front of the committee: redacted before the cut.
  const text = replyText(parsed, review.key);
  return text === undefined ? { ok: false, reason: "bad-reply" } : { ok: true, text };
}

const PROPOSAL_ROW = `SELECT p.state, p.lock_state, r.reason, p.id, p.number, p.parent_id, p.current_rev, r.title, r.sections_json, r.blanks_json, r.alternatives_json, r.condition_text, r.changes_json, b.changes_json AS was_changes, b.blanks_json AS was_blanks
  FROM proposals p JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev
  LEFT JOIN proposal_revisions b ON ?3 = 1 AND b.set_id = p.set_id AND b.proposal_id = p.id AND b.rev = p.current_rev - 1 AND b.rev >= p.filed_rev
  WHERE p.set_id = ?1 AND p.number = ?2`;
/** Every text an ancestor's filed revisions gave a document, by `docId|sha`: one read for the whole chain, hashed here. */
async function ancestorTexts(db: WriteDeps["db"], set: string, bases: Bases): Promise<Map<string, string>> {
  const ids = bases.chain.map((a) => a.id);
  const out = new Map<string, string>();
  if (ids.length === 0) return out;
  const rows = (
    await db
      .prepare(
        `SELECT r.changes_json FROM proposal_revisions r JOIN proposals p ON p.set_id = r.set_id AND p.id = r.proposal_id AND r.rev >= p.filed_rev WHERE r.set_id = ? AND r.proposal_id IN (${ids.map(() => "?").join(", ")})`,
      )
      .bind(set, ...ids)
      .all<Row>()
  ).results;
  for (const r of rows)
    for (const c of JSON.parse(String(r["changes_json"])) as Change[]) out.set(`${c.docId}|${await sha256Hex(c.text)}`, c.text);
  return out;
}

/**
 * Review one open, filed proposal, for a member or the chair of its set. `expectedRev` is the revision the person saw (an automatic run
 * passes the revision its save committed). Every refusal comes before the endpoint is called and before anything is counted. The start
 * is one guarded batch, which re-asserts the role, the settings, the exact wording reviewed (a restore can reuse a number and revision)
 * and, for an automatic run, the automatic mode and the draft lock. The reply is stored against this run only. An automatic run keeps
 * the finished review it replaces in `kept_json`, in the same batch, and puts it back if it fails or is abandoned.
 * (A whole-set review was dropped on 2026-11-29: at a national committee's size it exceeds the prompt cap and Workers Free's CPU limit.)
 */
async function executeReview(
  deps: WriteDeps,
  member: Member,
  set: string,
  number: number,
  expectedRev: number,
  timeoutMs: number,
  auto = false,
): Promise<Response> {
  const db = deps.db;
  const clock = () => iso(deps.now?.() ?? new Date().toISOString());
  const host = endpointHost(deps);
  if (host === null) return refuse(409, "review-not-configured");
  const settings = await db
    .prepare("SELECT enabled, confirmed_host, model, instructions, mode FROM review_settings WHERE id = 1")
    .first<Row>();
  if (!settings || settings["enabled"] !== 1 || (auto && settings["mode"] !== "auto")) return refuse(409, "review-off");
  if (settings["confirmed_host"] !== host) return refuse(409, "review-unconfirmed");
  const model = String(settings["model"]);
  const instructions = (settings["instructions"] as string | null) ?? null;
  if (!mayDo(member, set, "propose")) return refuse(403, "forbidden");

  // Unfiled `~` drafts have no number, so they are never found here.
  const row = await db
    .prepare(PROPOSAL_ROW)
    .bind(set, number, auto ? 1 : 0)
    .first<Row>();
  if (!row) return refuse(404, "not-found");
  if (row["state"] !== "open" || (auto && row["lock_state"] !== "draft")) return refuse(409, "closed");
  const rev = Number(row["current_rev"]);
  if (expectedRev !== rev) return refuse(409, "stale");
  // Only a save that changed the wording or blanks: an edit of the title or sections alone spends nothing.
  if (
    auto &&
    row["reason"] === "edit" &&
    row["was_changes"] != null &&
    wordingOf(row["was_changes"], row["was_blanks"]) === wordingOf(row["changes_json"], row["blanks_json"])
  )
    return refuse(409, "stale");
  const revs = { [String(number)]: rev };

  // Each change's base: the adopted text it was written on (one read for all of them), or for an amendment an ancestor's wording (one
  // more read for the whole chain). Workers Free allows 50 D1 queries per request, and an automatic run shares the save's.
  const docs = (await db.prepare("SELECT id, title FROM documents WHERE set_id = ?").bind(set).all<Row>()).results;
  const titles = new Map(docs.map((d) => [String(d["id"]), String(d["title"])]));
  const changes = JSON.parse(String(row["changes_json"])) as Change[];
  const shas = [...new Set(changes.map((c) => c.baseSha))];
  const adopted =
    shas.length === 0
      ? []
      : (
          await db
            .prepare(`SELECT doc_id, sha, text FROM base_texts WHERE set_id = ? AND sha IN (${shas.map(() => "?").join(", ")})`)
            .bind(set, ...shas)
            .all<Row>()
        ).results;
  const known = new Map(adopted.map((b) => [`${String(b["doc_id"])}|${String(b["sha"])}`, String(b["text"])]));
  const parent = (row["parent_id"] as string | null) ?? null;
  if (parent !== null && changes.some((c) => !known.has(`${c.docId}|${c.baseSha}`))) {
    for (const [k, v] of await ancestorTexts(db, set, await chainBases(db, set, parent))) if (!known.has(k)) known.set(k, v);
  }
  const reviewDocs = [];
  for (const c of changes) {
    const base = known.get(`${c.docId}|${c.baseSha}`);
    if (base === undefined) return refuse(409, "base-unavailable");
    reviewDocs.push({ id: c.docId, title: titles.get(c.docId) ?? c.docId, base, text: c.text });
  }
  const item: ReviewItem = {
    id: String(row["id"]),
    number,
    ...(parent !== null && { parentId: parent }),
    alternatives: JSON.parse(String(row["alternatives_json"])) as string[],
    ...(row["condition_text"] != null && { condition: String(row["condition_text"]) }),
    title: String(row["title"]),
    sections: JSON.parse(String(row["sections_json"])) as ReviewItem["sections"],
    blanks: JSON.parse(String(row["blanks_json"])) as ReviewItem["blanks"],
    docs: reviewDocs,
  };
  const messages = proposalMessages(item, instructions);
  const chars = promptChars(messages);
  if (chars > MAX_PROMPT_CHARS)
    return new Response(JSON.stringify({ error: "review-too-large", chars, max: MAX_PROMPT_CHARS }), { status: 413, headers: PRIVATE });

  // The lease and the hour are counted from the reservation, not from the request: the reads above take time too.
  const now = clock();
  const hourAgo = new Date(Date.parse(now) - 3_600_000).toISOString();
  const deadline = new Date(Date.parse(now) + timeoutMs + 30_000).toISOString();
  const runId = crypto.randomUUID();
  const roleHold: [string, unknown[]] = [
    `EXISTS (SELECT 1 FROM member_roles WHERE fingerprint = ? AND set_id = ? AND role IN (${MAY.propose.map(() => "?").join(", ")}))`,
    [member.fingerprint, set, ...MAY.propose],
  ];
  const settingsHold: [string, unknown[]] = [
    `EXISTS (SELECT 1 FROM review_settings WHERE id = 1 AND enabled = 1 AND confirmed_host = ? AND model = ?${auto ? " AND mode = 'auto'" : ""})`,
    [host, model],
  ];
  const notRunning: [string, unknown[]] = [
    "NOT EXISTS (SELECT 1 FROM reviews WHERE set_id = ? AND number = ? AND state = 'running' AND deadline_at > ?)",
    [set, number, now],
  ];
  const poolLeft: [string, unknown[]] = [
    "EXISTS (SELECT 1 FROM review_settings WHERE id = 1 AND (CASE WHEN window_start IS NULL OR window_start <= ? THEN 0 ELSE window_count END) < hourly_limit)",
    [hourAgo],
  ];
  const personLeft: [string, unknown[]] = [
    "COALESCE((SELECT CASE WHEN window_start <= ? THEN 0 ELSE count END FROM review_usage WHERE fingerprint = ?), 0) < (SELECT person_hourly_limit FROM review_settings WHERE id = 1)",
    [hourAgo, member.fingerprint],
  ];
  // The exact wording the prompt was built from: a restore can bring back the same number and revision with other words.
  const revHold: [string, unknown[]] = [
    `EXISTS (SELECT 1 FROM proposals p JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev WHERE p.set_id = ? AND p.number = ? AND p.state = 'open'${auto ? " AND p.lock_state = 'draft'" : ""} AND p.current_rev = ? AND p.id = ? AND p.parent_id IS ? AND r.title = ? AND r.sections_json = ? AND r.blanks_json = ? AND r.alternatives_json = ? AND r.condition_text IS ? AND r.changes_json = ?)`,
    [
      set,
      number,
      rev,
      row["id"],
      parent,
      row["title"],
      row["sections_json"],
      row["blanks_json"],
      row["alternatives_json"],
      row["condition_text"] ?? null,
      row["changes_json"],
    ],
  ];
  const keep = auto ? 1 : 0;
  const done = await commit(db, [
    ...[roleHold, settingsHold, revHold, notRunning, poolLeft, personLeft].map(([sql, params]) => guard(db, sql, ...params)),
    db
      .prepare(
        `INSERT INTO reviews (set_id, number, state, run_id, model, revs_json, text, started_at, deadline_at, finished_at, kept_json) VALUES (?1, ?2, 'running', ?3, ?4, ?5, NULL, ?6, ?7, NULL, NULL)
        ON CONFLICT (set_id, number) DO UPDATE SET
          kept_json = CASE WHEN ?8 = 1 AND reviews.state = 'done' THEN json_object('run_id', reviews.run_id, 'model', reviews.model, 'revs_json', reviews.revs_json, 'text', reviews.text, 'started_at', reviews.started_at, 'deadline_at', reviews.deadline_at, 'finished_at', reviews.finished_at)
                           WHEN ?8 = 1 AND reviews.state = 'running' THEN reviews.kept_json ELSE NULL END,
          state = 'running', run_id = excluded.run_id, model = excluded.model, revs_json = excluded.revs_json, text = NULL, started_at = excluded.started_at, deadline_at = excluded.deadline_at, finished_at = NULL`,
      )
      .bind(set, number, runId, model, JSON.stringify(revs), now, deadline, keep),
    db
      .prepare(
        "UPDATE review_settings SET window_count = CASE WHEN window_start IS NULL OR window_start <= ?1 THEN 1 ELSE window_count + 1 END, window_start = CASE WHEN window_start IS NULL OR window_start <= ?1 THEN ?2 ELSE window_start END WHERE id = 1",
      )
      .bind(hourAgo, now),
    // SQLite evaluates every SET expression against the row as it was, so count and window_start agree.
    db
      .prepare(
        "INSERT INTO review_usage (fingerprint, window_start, count) VALUES (?1, ?2, 1) ON CONFLICT (fingerprint) DO UPDATE SET count = CASE WHEN review_usage.window_start <= ?3 THEN 1 ELSE review_usage.count + 1 END, window_start = CASE WHEN review_usage.window_start <= ?3 THEN ?2 ELSE review_usage.window_start END",
      )
      .bind(member.fingerprint, now, hourAgo),
  ]);
  if (done.conflict) {
    if (!(await holds(db, roleHold))) return refuse(403, "forbidden");
    if (!(await holds(db, settingsHold))) {
      const s = await db.prepare("SELECT enabled, confirmed_host FROM review_settings WHERE id = 1").first<Row>();
      // A changed model or mode is not a paused service: say only that something changed, and the person may try again.
      return refuse(409, s?.["enabled"] !== 1 ? "review-off" : s["confirmed_host"] !== host ? "review-unconfirmed" : "conflict");
    }
    if (!(await holds(db, notRunning))) return refuse(409, "review-running");
    if (!(await holds(db, poolLeft))) return refuse(429, "review-instance-limit");
    if (!(await holds(db, personLeft))) return refuse(429, "review-person-limit");
    if (!(await holds(db, ["EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND number = ? AND state = 'open')", [set, number]])))
      return refuse(409, "closed");
    if (!(await holds(db, revHold))) return refuse(409, "stale");
    return refuse(409, "conflict");
  }

  const out = await callModel(deps, model, messages, timeoutMs);
  const finishedAt = clock();
  let stored: { meta?: { changes?: number } };
  try {
    stored = (
      out.ok
        ? await db
            .prepare(
              "UPDATE reviews SET state = 'done', text = ?, finished_at = ?, kept_json = NULL WHERE set_id = ? AND number = ? AND run_id = ?",
            )
            .bind(out.text, finishedAt, set, number, runId)
            .run()
        : // A failure puts back the review an automatic run replaced, or records the failure when there is none.
          await db
            .prepare(
              `UPDATE reviews SET state = CASE WHEN kept_json IS NULL THEN 'failed' ELSE 'done' END, run_id = COALESCE(json_extract(kept_json, '$.run_id'), run_id),
            model = COALESCE(json_extract(kept_json, '$.model'), model), revs_json = COALESCE(json_extract(kept_json, '$.revs_json'), revs_json),
            text = COALESCE(json_extract(kept_json, '$.text'), ?), started_at = COALESCE(json_extract(kept_json, '$.started_at'), started_at),
            deadline_at = COALESCE(json_extract(kept_json, '$.deadline_at'), deadline_at), finished_at = COALESCE(json_extract(kept_json, '$.finished_at'), ?), kept_json = NULL
            WHERE set_id = ? AND number = ? AND run_id = ?`,
            )
            .bind(out.reason, finishedAt, set, number, runId)
            .run()
    ) as { meta?: { changes?: number } };
  } catch {
    console.error("review: store failed"); // the step only: never the error, the reply or the request
    return refuse(503, "unavailable");
  }
  // Superseded (a later run, an expired lease taken over) or wiped by a restore: what this run got is not the record, so say so.
  if (stored.meta?.changes !== 1) return refuse(409, "conflict");
  // The answer goes only to someone who still holds a role: one removed during the call reads nothing (§20).
  if (!(await holds(db, roleHold))) return refuse(403, "forbidden");
  const review: ReviewView = {
    state: out.ok ? "done" : "failed",
    model,
    revs,
    text: out.ok ? out.text : null,
    reason: out.ok ? null : out.reason,
    startedAt: now,
    finishedAt,
  };
  return created({ review });
}

/** A revision's changes and blanks in an order-free form, so reordering documents or blank names is not a wording change. */
const wordingOf = (changes: unknown, blanks: unknown): string => {
  const c = (JSON.parse(String(changes)) as Change[])
    .map((x) => [x.docId, x.baseSha, x.text])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const b = Object.entries(JSON.parse(String(blanks)) as Record<string, unknown>).sort(([x], [y]) => x.localeCompare(y));
  return JSON.stringify([c, b]);
};

/**
 * After a filed draft's wording is saved at revision `rev` in automatic mode, review that revision in the background (`waitUntil`,
 * AUTO_TIMEOUT_MS). Nothing here is awaited by the save: the settings and the proposal are read inside the background work, and a
 * refusal or failure ends it quietly. A later save has its own run; this one is refused as stale once the proposal moved past `rev`. The saver's
 * own hourly cap and the instance pool apply as for the button.
 */
export function scheduleAutoReview(ctx: Ctx, set: string, number: number, rev: number): void {
  const { deps, member } = ctx;
  if (!deps.background || !deps.review || !Number.isSafeInteger(number) || number < 1 || !Number.isSafeInteger(rev)) return;
  deps.background(
    executeReview(deps, member, set, number, rev, AUTO_TIMEOUT_MS, true).catch(() => console.error("review: auto failed")), // the step only
  );
}

const NUMBER = /^[1-9]\d{0,9}$/;
const positive = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 1;

/** POST /api/review {set, number, expectedRev}: review one proposal at the revision the person saw. */
export async function postReview(ctx: Ctx): Promise<Response> {
  const { set, number, expectedRev } = ctx.body;
  if (typeof set !== "string" || !SET_ID.test(set) || !positive(number) || !positive(expectedRev)) return refuse(400, "bad-request");
  return executeReview(ctx.deps, ctx.member, set, number, expectedRev, REVIEW_TIMEOUT_MS);
}

function viewOf(r: Row, now: string): ReviewView {
  // A run whose isolate died never finishes. Past its deadline it reads as the review an automatic run kept, or as timed out, so no
  // button waits on it forever.
  if (r["state"] === "running" && String(r["deadline_at"]) <= now) {
    const kept = r["kept_json"] == null ? null : (JSON.parse(String(r["kept_json"])) as Row);
    if (kept)
      return {
        state: "done",
        model: String(kept["model"]),
        revs: JSON.parse(String(kept["revs_json"])) as Record<string, number>,
        text: String(kept["text"]),
        reason: null,
        startedAt: String(kept["started_at"]),
        finishedAt: String(kept["finished_at"]),
      };
    return {
      state: "failed",
      model: String(r["model"]),
      revs: JSON.parse(String(r["revs_json"])) as Record<string, number>,
      text: null,
      reason: "timeout",
      startedAt: String(r["started_at"]),
      finishedAt: String(r["deadline_at"]),
    };
  }
  const base = {
    model: String(r["model"]),
    revs: JSON.parse(String(r["revs_json"])) as Record<string, number>,
    startedAt: String(r["started_at"]),
  };
  if (r["state"] === "running") return { ...base, state: "running", text: null, reason: null, finishedAt: null };
  const finishedAt = String(r["finished_at"]);
  if (r["state"] === "failed")
    return { ...base, state: "failed", text: null, reason: isReviewFailure(r["text"]) ? r["text"] : "endpoint-error", finishedAt };
  return { ...base, state: "done", text: String(r["text"]), reason: null, finishedAt };
}

/** GET /api/review?set=&number=: a proposal's latest review, for anyone with a role in the set or an admin, on every visibility; private, uncached, never counted against the write limit. */
export async function readReview(request: Request, deps: ReadDeps): Promise<Response> {
  const who = await deps.verify(request);
  if (who instanceof Response) return privately(who);
  const params = new URL(request.url).searchParams;
  const set = params.get("set") ?? "";
  const numberText = params.get("number") ?? "";
  if (!SET_ID.test(set) || !NUMBER.test(numberText) || [...params.keys()].length !== 2) return refuse(400, "bad-request");
  const number = Number(numberText);
  let print: string;
  try {
    print = await deps.fingerprint(who.email);
  } catch {
    return refuse(500, "not-configured");
  }
  const db = deps.db;
  try {
    // Who may read is checked in the same transaction that reads the review, so a role removed meanwhile never sees it.
    const [reader, settings, current, saved] = (await db.batch([
      db
        .prepare(
          "SELECT EXISTS (SELECT 1 FROM members WHERE fingerprint = ?1) AS listed, (EXISTS (SELECT 1 FROM member_roles WHERE fingerprint = ?1 AND set_id = ?2) OR EXISTS (SELECT 1 FROM members WHERE fingerprint = ?1 AND admin = 1)) AS allowed",
        )
        .bind(print, set),
      db.prepare("SELECT enabled, confirmed_host FROM review_settings WHERE id = 1"),
      db.prepare("SELECT state, current_rev FROM proposals WHERE set_id = ? AND number = ?").bind(set, number),
      db.prepare("SELECT * FROM reviews WHERE set_id = ? AND number = ?").bind(set, number),
    ])) as Array<{ results: Row[] }>;
    const r = reader?.results[0];
    if (r?.["listed"] !== 1) return refuse(403, "not-on-list");
    if (r["allowed"] !== 1) return refuse(403, "forbidden");
    const proposal = current?.results[0];
    if (!proposal) return refuse(404, "not-found");
    const row = saved?.results[0];
    const review = row ? viewOf(row, iso(deps.now?.() ?? new Date().toISOString())) : null;
    const stale = review !== null && (review.revs[String(number)] !== Number(proposal["current_rev"]) || proposal["state"] !== "open");
    const s = settings?.results[0];
    const host = endpointHost(deps);
    // `runnable`: a new review can start (set up in Cloudflare and the host confirmed); the panel says so instead of offering a dead button.
    const runnable = s?.["enabled"] === 1 && host !== null && s["confirmed_host"] === host;
    return new Response(JSON.stringify({ enabled: s?.["enabled"] === 1, runnable, review, stale }), { headers: PRIVATE });
  } catch {
    console.error("read: review unavailable");
    return refuse(503, "unavailable");
  }
}

/** POST /api/admin/review-test {model?}: one tiny request to the configured endpoint, with the model typed or the one saved. Writes nothing. */
export async function testReview(ctx: Ctx): Promise<Response> {
  const { deps, db, body } = ctx;
  if (!deps.review) return refuse(409, "review-not-configured");
  let model: string | undefined;
  if (body["model"] !== undefined) {
    model = modelName(body["model"]);
    if (model === undefined) return problems(400, "invalid-settings", ["model is not valid"]);
  } else {
    model = (await db.prepare("SELECT model FROM review_settings WHERE id = 1").first<{ model: string | null }>())?.model ?? undefined;
    if (!model) return problems(400, "invalid-settings", ["model is not valid"]);
  }
  const out = await callModel(deps, model, [{ role: "user", content: "Reply with OK." }], TEST_TIMEOUT_MS);
  return created(
    out.ok ? { connected: true, model } : { connected: false, reason: out.reason, ...(out.status !== undefined && { status: out.status }) },
  );
}
