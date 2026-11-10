// Save/edit payloads and GitHub flows for the editor (Task 4, SPEC.md §5/§9).
// Token arrives via init.headers (Task 2's apiFetch); this module never logs it.
import { dump, load } from "js-yaml";
import { apiFetch, updateBranch } from "../api";
import { parsePrBody as parseHarnessBody, prBody as buildHarnessBody } from "../harness";
import { checkVersion, ENGINE_VERSION, SNAPSHOT_FORMAT_V, type StatusDef } from "../snapshot";
import { rebaseProposal } from "../compute";
import { discardOn401, getAccess } from "../access";

export const MAX_AMENDMENT_DEPTH = 2;

export type PrMeta = {
  id: string;
  set: string;
  cycle: string;
  proposer?: string;
  parentId?: string;
  alternatives?: string[];
  blanks?: Record<string, { label: string; candidates: string[] }>;
  report_number?: string;
  origin?: string;
  minority_report?: { for: string; signers: string[] };
  [key: string]: unknown;
};

export type PrSection = { heading: string; text: string };

const auth = (set: string): Record<string, string> => {
  const access = getAccess(set);
  if (!access) throw new Error("Join first.");
  return { authorization: `Bearer ${access.token()}` };
};

/** Rebuild file bytes: identical to compute.ts rebaseProposal's join (carried rule). */
export function buildFileText(sourceText: string, lines: string[]): string {
  return lines.join("\n") + (sourceText.endsWith("\n") ? "\n" : "");
}
/** btoa throws on non-Latin1 (real bylaws text has en-dashes); encode UTF-8 bytes instead. */
export function utf8ToB64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function b64ToUtf8(b64: string): string {
  const bin = atob(b64.replace(/\n/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)!;
  return new TextDecoder().decode(bytes);
}

/** Throw when the edit changed nothing. */
export function rejectNoOp(before: string[], after: string[]): void {
  if (before.length === after.length && before.every((l, i) => l === after[i])) {
    throw new Error("No-op: the text is unchanged.");
  }
}

export function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "proposal";
}

export function commitMessage(id: string, title: string, by: string): string {
  return `#${id} ${title} — proposed by ${by} via Bylaws Broker`;
}

/** True when amending a proposal at `parentDepth` would exceed the allowed depth. */
export function thirdDegreeWarning(parentDepth: number, maxDepth: number = MAX_AMENDMENT_DEPTH): boolean {
  return parentDepth + 1 > maxDepth;
}

export function defaultStatusId(statuses: StatusDef[], isAmendment: boolean): string {
  const kind = isAmendment ? "amendment" : "proposal";
  return statuses.find((s) => s.applies_to.includes(kind) && s.default)?.id ?? statuses[0]!.id;
}


/** SPEC.md §5 PR body: `<!-- proposal` yaml marker + one `##` section per heading. Unknown keys (report_number/origin/minority_report/future) round-trip (SPEC.md §15). */
export function prBodyFor(meta: PrMeta, sections: PrSection[]): string {
  const { id, set, cycle, proposer, parentId, alternatives, blanks, ...extra } = meta;
  const data: Record<string, unknown> = {
    v: 1,
    id,
    set,
    cycle,
    ...(proposer ? { proposer } : {}),
    ...(parentId ? { parent: parentId } : {}),
    ...(alternatives?.length ? { alternatives } : {}),
    ...(blanks && Object.keys(blanks).length ? { blanks } : {}),
    ...extra,
  };
  const head = `<!-- proposal\n${dump(data).trimEnd()}\n-->`;
  const body = sections.map((s) => `## ${s.heading}\n${s.text}`).join("\n\n");
  return `${head}\n\n${body}\n`;
}

/** Inverse of prBodyFor: marker yaml + `##` sections. */
export function parsePrBody(text: string): { meta: Record<string, unknown>; sections: PrSection[] } {
  const m = text.match(/<!-- proposal\n([\s\S]*?)\n-->/);
  if (!m) throw new Error("no proposal marker");
  const meta = load(m[1]!) as Record<string, unknown>;
  const sections: PrSection[] = [];
  for (const part of text.slice(m[0].length).split(/^## /m).map((s) => s.trim())) {
    if (!part) continue;
    const nl = part.indexOf("\n");
    sections.push({ heading: nl < 0 ? part : part.slice(0, nl).trim(), text: nl < 0 ? "" : part.slice(nl + 1).trim() });
  }
  return { meta, sections };
}

/** Stale-tab guard (§15): refetch version.json before every write. */
export async function ensureFresh(fetchImpl: typeof fetch = fetch): Promise<void> {
  const res = await fetchImpl("./data/version.json", { cache: "no-store" });
  if (!res.ok) throw new Error("Couldn't check version: reload and try again.");
  if (!checkVersion((await res.json()) as { engine: string; formats: { snapshot: number } })) {
    throw new Error("Tab is stale: reload before saving.");
  }
  void ENGINE_VERSION;
  void SNAPSHOT_FORMAT_V;
}

const ok = async (res: Response, what: string, set?: string): Promise<Record<string, unknown>> => {
  if (res.status === 401) {
    if (set !== undefined) discardOn401(set, 401);
    throw new Error("Unauthorized (401): join again.");
  }
  if (!res.ok) throw new Error(`${what} failed with ${res.status}`);
  return (await res.json()) as Record<string, unknown>;
};

/** Resolve a branch ref to its commit head and tree (behind-first flow). */
export async function basePointers(
  ref: string,
  headers: Record<string, string>,
  fetchImpl: typeof fetch = fetch,
  set?: string,
): Promise<{ head: string; tree: string }> {
  const head = await refHead(ref, headers, fetchImpl, set);
  const commit = await ok(await apiFetch(`/git/commits/${head}`, { headers }, fetchImpl), "commit lookup", set);
  return { head, tree: (commit["tree"] as Record<string, unknown>)["sha"] as string };
}
const refHead = async (ref: string, headers: Record<string, string>, fetchImpl: typeof fetch, set?: string): Promise<string> => {
  const res = await apiFetch(`/git/refs/heads/${ref}`, { headers }, fetchImpl);
  const data = await ok(res, "ref lookup", set);
  return (data["object"] as Record<string, unknown>)["sha"] as string;
};

const blobSha = async (path: string, ref: string, headers: Record<string, string>, fetchImpl: typeof fetch, set?: string): Promise<string> => {
  const res = await apiFetch(`/contents/${path}?ref=${encodeURIComponent(ref)}`, { headers }, fetchImpl);
  const data = await ok(res, "blob lookup", set);
  return data["sha"] as string;
};
/** Behind-first: rebase the branch text, then write the §5 merge commit (never edit onto the old branch). */
export async function rebaseThenUpdate(args: {
  branch: string;
  oldText: string;
  newBaseText: string;
  proposalText: string;
  baseRef: string;
  baseHead?: string;
  branchHead: string;
  baseTree?: string;
  message: string;
  path: string;
  set: string;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  await ensureFresh(args.fetchImpl);
  const rebased = rebaseProposal(args.oldText, args.newBaseText, args.proposalText);
  if (rebased.result !== "rebased" || rebased.text === null) {
    throw new Error(`Rebase onto current base failed (${rebased.result}): update first.`);
  }
  const fetchImpl = args.fetchImpl ?? fetch;
  const headers = auth(args.set);
  const baseHead = args.baseHead ?? (await basePointers(args.baseRef, headers, fetchImpl, args.set)).head;
  const baseTree = args.baseTree ?? (await basePointers(args.baseRef, headers, fetchImpl, args.set)).tree;
  return updateBranch(
    { branch: args.branch, baseHead, branchHead: args.branchHead, baseTree, message: args.message, changes: [{ path: args.path, text: rebased.text }] },
    fetchImpl,
  );
}

export type SaveNewArgs = {
  set: string;
  prefix: string;
  id: string;
  title: string;
  baseRef: string;
  baseHead?: string;
  files: Array<{ path: string; text: string; sha?: string }>;
  meta: PrMeta;
  sections: PrSection[];
  statusId: string;
  fetchImpl?: typeof fetch;
};

/** New proposal/amendment: branch from base head → contents puts → PR with `status:` label. */
export async function saveNew(a: SaveNewArgs): Promise<number> {
  const fetchImpl = a.fetchImpl ?? fetch;
  const access = getAccess(a.set);
  if (!access) throw new Error("Join first.");
  await ensureFresh(fetchImpl);
  const headers = auth(a.set);
  const baseHead = a.baseHead ?? (await refHead(a.baseRef, headers, fetchImpl, a.set));
  const branch = `${a.prefix}p/${a.id}-${slugify(a.title)}`;
  await ok(
    await apiFetch("/git/refs", { method: "POST", headers, body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: baseHead }) }, fetchImpl),
    "branch create",
    a.set,
  );
  for (const f of a.files) {
    const sha = f.sha ?? (await blobSha(f.path, a.baseRef, headers, fetchImpl, a.set));
    const res = await apiFetch(
      `/contents/${f.path}`,
      { method: "PUT", headers, body: JSON.stringify({ message: commitMessage(a.id, a.title, access.name()), content: utf8ToB64(f.text), sha, branch }) },
      fetchImpl,
    );
    if (res.status === 409) throw new Error("Base moved (409): reload, review the diff, then save again. Your draft is kept.");
    if (res.status === 401) {
      discardOn401(a.set, 401);
      throw new Error("Unauthorized (401): join again.");
    }
    await ok(res, "file write", a.set);
  }
  const pr = await ok(
    await apiFetch(
      "/pulls",
      {
        method: "POST",
        headers,
        body: JSON.stringify({ title: `#${a.id} ${a.title}`, head: branch, base: a.baseRef, body: prBodyFor(a.meta, a.sections), labels: [`status:${a.statusId}`] }),
      },
      fetchImpl,
    ),
    "PR create",
    a.set,
  );
  return pr["number"] as number;
}

export class EditConflict extends Error {
  fresh: string;
  constructor(fresh: string) {
    super("Changed upstream (409): reloaded the latest text; your draft is kept.");
    this.fresh = fresh;
  }
}

/** Edit the branch (sha resolved from the branch when omitted); 409 → fetch latest, keep the draft, throw EditConflict. */
export async function editOnBranch(args: {
  set: string;
  branch: string;
  path: string;
  text: string;
  sha?: string;
  message: string;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const fetchImpl = args.fetchImpl ?? fetch;
  await ensureFresh(fetchImpl);
  const headers = auth(args.set);
  const sha = args.sha ?? (await blobSha(args.path, args.branch, headers, fetchImpl, args.set));
  const res = await apiFetch(
    `/contents/${args.path}`,
    { method: "PUT", headers, body: JSON.stringify({ message: args.message, content: utf8ToB64(args.text), sha, branch: args.branch }) },
    fetchImpl,
  );
  if (res.status === 409) {
    const latest = await apiFetch(`/contents/${args.path}?ref=${encodeURIComponent(args.branch)}`, { headers }, fetchImpl);
    const data = (await latest.json()) as { content?: string };
    const fresh = b64ToUtf8(data.content ?? "");
    throw new EditConflict(fresh);
  }
  await ok(res, "file write", args.set);
}

/** Keys the editor builder manages; everything else in the marker is preserved across patches (SPEC.md §15). */
const KNOWN_BODY_KEYS: Record<string, true> = { v: true, id: true, set: true, cycle: true, proposer: true, parent: true, alternatives: true, blanks: true };

/** Fetch the live PR body and carry unknown marker keys into the patched body. Never throws: on any failure the new body goes out as built. */
export async function withPreservedKeys(set: string, number: number, body: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  let existing: unknown = null;
  try {
    const res = await apiFetch(`/pulls/${number}`, { headers: auth(set) }, fetchImpl);
    if (!res.ok) return body;
    const payload: unknown = await res.json();
    existing = payload && typeof payload === "object" && "body" in payload ? payload.body : null;
  } catch {
    return body;
  }
  if (typeof existing !== "string" || !existing) return body;
  let oldMeta: Record<string, unknown>;
  let newMeta: Record<string, unknown>;
  let sections: PrSection[];
  try {
    ({ meta: oldMeta } = parseHarnessBody(existing));
    ({ meta: newMeta, sections } = parseHarnessBody(body));
  } catch {
    return body;
  }
  const merged: Record<string, unknown> = { ...newMeta };
  for (const [k, v] of Object.entries(oldMeta)) {
    if (!(k in merged) && !KNOWN_BODY_KEYS[k]) merged[k] = v;
  }
  return buildHarnessBody(merged, sections);
}

/** Title/body edits on the PR itself. Unknown marker keys survive via withPreservedKeys. */
export async function patchPr(args: { set: string; number: number; title?: string; body?: string; fetchImpl?: typeof fetch }): Promise<void> {
  const fetchImpl = args.fetchImpl ?? fetch;
  await ensureFresh(fetchImpl);
  const headers = auth(args.set);
  const body = args.body === undefined ? undefined : await withPreservedKeys(args.set, args.number, args.body, fetchImpl);
  await ok(
    await apiFetch(`/pulls/${args.number}`, { method: "PATCH", headers, body: JSON.stringify({ ...(args.title ? { title: args.title } : {}), ...(body !== undefined ? { body } : {}) }) }, fetchImpl),
    "PR update",
    args.set,
  );
}

/** "Comment" action on a proposal page. `by` is written only in passphrase mode; in personal-token mode the account is the evidence (SPEC.md §10). */
export function postComment(args: { set: string; number: number; by?: string; quote: string | undefined; body: string; fetchImpl?: typeof fetch }): Promise<void> {
  const fetchImpl = args.fetchImpl ?? fetch;
  const headers = auth(args.set);
  const run = async (): Promise<void> => {
    await ensureFresh(fetchImpl);
    const q = args.quote ? `> ${args.quote.split("\n").join("\n> ")}\n\n` : "";
    const marker = args.by ? `<!-- by: ${args.by} -->\n` : "";
    await ok(
      await apiFetch(`/issues/${args.number}/comments`, { method: "POST", headers, body: JSON.stringify({ body: `${marker}${q}${args.body}\n` }) }, fetchImpl),
      "comment",
      args.set,
    );
  };
  return run();
}
