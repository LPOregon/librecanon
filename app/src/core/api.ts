// Minimal GitHub API client (M2 Task 2): repo-scoped fetch + rate budget.
// The token arrives via init.headers (Task 3 owns storage); this module never
// stores it and never logs it.
import { dump, load } from "js-yaml";
import { rateLimit } from "./state";

export const GITHUB_ACCEPT = "application/vnd.github+json";

export type Limits = { remaining: number; resetAt: number; blockedUntil: number };

// Shared budget: remaining/reset refresh from every response; blockedUntil is
// set when GitHub throttles us.
export const backoff: Limits = { remaining: 5000, resetAt: 0, blockedUntil: 0 };

/** Tests-only reset for the shared budget. */
export function resetRateState(): void {
  backoff.remaining = 5000;
  backoff.resetAt = 0;
  backoff.blockedUntil = 0;
  throttle.attempts = 0;
  rateLimit.set({ ...backoff });
}

// Consecutive-throttle counter + exponential backoff with cap. The server's
// retry hint still wins when it asks for longer; this only raises the floor.
export const throttle: { attempts: number } = { attempts: 0 };
export const BACKOFF_BASE_MS = 1000;
export const BACKOFF_CAP_MS = 60_000;

/** Exponential backoff for consecutive throttles: 1s, 2s, 4s, … capped at 60s. */
export function retryDelay(attempt: number): number {
  return Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempt - 1));
}

export function shouldStopLive(l: Limits, now: number): boolean {
  return now < l.blockedUntil || l.remaining / 5000 < 0.1;
}

export function trackLimits(res: Response): void {
  const remaining = res.headers.get("x-ratelimit-remaining");
  if (remaining !== null) {
    const n = Number(remaining);
    if (!Number.isNaN(n)) backoff.remaining = Math.max(0, n);
  }
  const reset = res.headers.get("x-ratelimit-reset");
  if (reset !== null) {
    const n = Number(reset);
    if (!Number.isNaN(n)) backoff.resetAt = n * 1000;
  }
  rateLimit.set({ ...backoff });
}

export class RateLimited extends Error {
  retryAt: number;
  constructor(retryAt: number) {
    super(`rate limited, retry at ${new Date(retryAt).toISOString()}`);
    this.name = "RateLimited";
    this.retryAt = retryAt;
  }
}

/** Preferred backoff: retry-after, else the rate-limit reset, else +60 s. */
export function retryAtFrom(headers: Headers, now: number): number {
  const retryAfter = headers.get("retry-after");
  if (retryAfter !== null) {
    const s = Number(retryAfter);
    if (!Number.isNaN(s)) return now + s * 1000;
  }
  const reset = headers.get("x-ratelimit-reset");
  if (reset !== null) {
    const s = Number(reset);
    if (!Number.isNaN(s)) return s * 1000;
  }
  return now + 60_000;
}

let instanceRepo: { owner: string; name: string } | null = null;

/** Set from the snapshot's `repo` field; never hardcoded. */
export function setInstanceRepo(owner: string, name: string): void {
  instanceRepo = { owner, name };
}

/** Tests-only reset. */
export function resetInstanceRepo(): void {
  instanceRepo = null;
}

export function instanceBase(): string {
  if (!instanceRepo) throw new Error("no repo configured");
  return `https://api.github.com/repos/${instanceRepo.owner}/${instanceRepo.name}`;
}

export async function apiFetch(
  path: string,
  init: RequestInit = {},
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const base = instanceBase(); // throws before any relative-URL call
  // SPEC.md §7: below 10% of the shared budget, stop live reads (writes still go through).
  if ((init.method ?? "GET").toUpperCase() === "GET" && backoff.remaining / 5000 < 0.1) {
    throw new RateLimited(Math.max(Date.now(), backoff.resetAt));
  }
  const headers = new Headers(init.headers ?? {});
  if (!headers.has("accept")) headers.set("accept", GITHUB_ACCEPT);
  if (typeof init.body === "string" && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const res = await fetchImpl(`${base}${path}`, { ...init, headers });
  trackLimits(res);
  if (res.status === 403 || res.status === 429) {
    throttle.attempts += 1;
    const now = Date.now();
    const retryAt = Math.max(retryAtFrom(res.headers, now), now + retryDelay(throttle.attempts));
    backoff.blockedUntil = retryAt;
    rateLimit.set({ ...backoff });
    throw new RateLimited(retryAt);
  }
  throttle.attempts = 0;
  return res;
}

export function buildIssueComment(by: string, quote: string | undefined, body: string): string {
  const q = quote ? `> ${quote.split("\n").join("\n> ")}\n\n` : "";
  return `<!-- by: ${by} -->\n${q}${body}\n`;
}

export function buildStatusComment(
  status: string,
  r: { date?: string; by?: string; note?: string; tally?: { yes: number; no: number; abstain: number }; ballot?: string },
): string {
  const data = {
    v: 1,
    status,
    ...(r.date ? { date: r.date } : {}),
    ...(r.by ? { by: r.by } : {}),
    ...(r.note ? { note: r.note } : {}),
    ...(r.tally ? { tally: r.tally } : {}),
    ...(r.ballot ? { ballot: r.ballot } : {}),
  };
  return `<!-- status\n${dump(data).trimEnd()}\n-->\nCommittee status${r.date ? ` (${r.date})` : ""}: ${status}${r.note ? ` — ${r.note}` : ""}${r.by ? ` — recorded by ${r.by}` : ""}\n`;
}

export function parseStatusComment(text: string): Record<string, unknown> {
  const m = text.match(/<!-- status\n([\s\S]*?)\n-->/);
  if (!m) throw new Error("no status marker");
  const parsed = load(m[1]!) as Record<string, unknown>;
  if (typeof parsed["v"] === "number" && (parsed["v"] as number) > 1) throw new Error("unsupported block v");
  return parsed;
}

/** Task 5: fold is allowed only when the proposal's current status enables it. */
export function canFold(statuses: Array<{ id: string; enables_fold?: boolean }>, statusId: string): boolean {
  return statuses.find((s) => s.id === statusId)?.enables_fold === true;
}

/** Label sync for Set status: add `status:<next>`, delete every other `status:*`. */
export function labelSyncOps(current: string[], next: string): { add: string[]; remove: string[] } {
  return { add: [`status:${next}`], remove: current.filter((l) => l.startsWith("status:") && l !== `status:${next}`) };
}

type Authed = { headers?: Record<string, string> };

const checkOk = async (res: Response, what: string): Promise<unknown> => {
  if (res.status === 401) throw new Error("Unauthorized (401): join again.");
  if (!res.ok) throw new Error(`${what} failed with ${res.status}`);
  try {
    return await res.json();
  } catch {
    return {};
  }
};

/**
 * Task 5 comment action (SPEC.md §10): posts as the token account, which
 * satisfies the authorization rule in both modes. The `by:` marker is written
 * only in passphrase mode; in personal-token mode the account is the evidence.
 */
export async function postComment(
  args: { number: number; quote?: string; body: string; markerBy?: string } & Authed,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const text = args.markerBy ? buildIssueComment(args.markerBy, args.quote, args.body) : `${args.quote ? `> ${args.quote.split("\n").join("\n> ")}\n\n` : ""}${args.body}\n`;
  await checkOk(
    await apiFetch(`/issues/${args.number}/comments`, { method: "POST", headers: args.headers, body: JSON.stringify({ body: text }) }, fetchImpl),
    "comment",
  );
}

/**
 * Task 5 Set-status action: posts the status marker comment as the token
 * account, then mirrors it onto the `status:<id>` label (deleting old ones).
 */
export async function setStatus(
  args: {
    number: number;
    status: string;
    record?: { date?: string; by?: string; note?: string; tally?: { yes: number; no: number; abstain: number }; ballot?: string };
    existingLabels?: string[];
  } & Authed,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  let labels = args.existingLabels;
  if (!labels) {
    const issue = (await checkOk(
      await apiFetch(`/issues/${args.number}`, { headers: args.headers }, fetchImpl),
      "issue lookup",
    )) as { labels?: Array<string | { name?: string }> };
    labels = (issue.labels ?? []).map((l) => (typeof l === "string" ? l : l.name ?? ""));
  }
  await checkOk(
    await apiFetch(
      `/issues/${args.number}/comments`,
      { method: "POST", headers: args.headers, body: JSON.stringify({ body: buildStatusComment(args.status, args.record ?? {}) }) },
      fetchImpl,
    ),
    "status comment",
  );
  const ops = labelSyncOps(labels, args.status);
  await checkOk(
    await apiFetch(`/issues/${args.number}/labels`, { method: "POST", headers: args.headers, body: JSON.stringify({ labels: ops.add }) }, fetchImpl),
    "label add",
  );
  for (const old of ops.remove) {
    await checkOk(
      await apiFetch(`/issues/${args.number}/labels/${encodeURIComponent(old)}`, { method: "DELETE", headers: args.headers }, fetchImpl),
      "label delete",
    );
  }
}

/** Task 5 Fold in: merge the amendment PR into its parent's branch. */
export async function foldIn(args: { number: number } & Authed, fetchImpl: typeof fetch = fetch): Promise<void> {
  await checkOk(
    await apiFetch(`/pulls/${args.number}/merge`, { method: "PUT", headers: args.headers, body: JSON.stringify({ merge_method: "merge" }) }, fetchImpl),
    "fold",
  );
}

/** Task 5 Withdraw: close the PR without merging (shown only under filter). */
export async function withdrawPr(args: { number: number } & Authed, fetchImpl: typeof fetch = fetch): Promise<void> {
  await checkOk(
    await apiFetch(`/pulls/${args.number}`, { method: "PATCH", headers: args.headers, body: JSON.stringify({ state: "closed" }) }, fetchImpl),
    "withdraw",
  );
}

/** Minimum gap between branch updates in an Update-all run (SPEC.md §5): a one-document branch costs 4 content writes, so ~48/min stays under the 80/min secondary limit. */
export const UPDATE_BRANCH_INTERVAL_MS = 5_000;

export type BranchChange = { path: string; text: string };

/**
 * Commit the rebased text as a real merge commit through the Git Data API (SPEC.md §5
 * Update), so a clean in-memory rebase can never be refused: one blob per changed
 * document, a tree on the new base's tree, a commit with parents [branchHead, baseHead],
 * then move the branch ref. Returns the new commit sha. Callers throttle to
 * UPDATE_BRANCH_INTERVAL_MS between branches and treat RateLimited as pause-and-resume;
 * apiFetch tracks the shared §7 budget on every call.
 */
export async function updateBranch(
  args: {
    branch: string;
    baseHead: string;
    branchHead: string;
    baseTree: string;
    message: string;
    changes: BranchChange[];
  },
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  if (args.changes.length === 0) throw new Error("updateBranch needs at least one changed document");
  const post = async (path: string, body: unknown): Promise<Record<string, unknown>> => {
    const res = await apiFetch(path, { method: "POST", body: JSON.stringify(body) }, fetchImpl);
    if (!res.ok) throw new Error(`update ${args.branch}: ${path} failed with ${res.status}`);
    return (await res.json()) as Record<string, unknown>;
  };
  const blobs = [];
  for (const c of args.changes) {
    const blob = await post("/git/blobs", { content: c.text, encoding: "utf-8" });
    blobs.push({ path: c.path, mode: "100644", type: "blob", sha: blob["sha"] });
  }
  const tree = await post("/git/trees", { base_tree: args.baseTree, tree: blobs });
  const commit = await post("/git/commits", {
    message: args.message,
    tree: tree["sha"],
    parents: [args.branchHead, args.baseHead],
  });
  const ref = await apiFetch(`/git/refs/heads/${args.branch}`, { method: "PATCH", body: JSON.stringify({ sha: commit["sha"] }) }, fetchImpl);
  if (!ref.ok) throw new Error(`update ${args.branch}: ref move failed with ${ref.status}`);
  return commit["sha"] as string;
}
