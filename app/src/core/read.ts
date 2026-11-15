// The reader (SPEC.md §7, "The reader"): a repo's real pull requests -> a Snapshot, through the
// GitHub API only, so the same code runs in CI (app/scripts/build-snapshot.ts) and, later, in the
// browser for live mode. Pure TypeScript: no Svelte, no globals but fetch and WebCrypto.
// The token arrives in the options, goes only to api.github.com, and is never put in a message.
import { load } from "js-yaml";
import { rebaseProposal } from "./compute";
import { assembleSnapshot, parsePrBody, type AccountInfo, type IssueCommentRead, type PullRead, type SetConfig } from "./harness";
import { editsOf } from "./merge/difflib";
import { splitlines } from "./merge/merge";
import { CONFIG_FORMAT_V, SNAPSHOT_FORMAT_V, type EditTuple, type Proposal, type SetSnap, type Skipped, type Snapshot } from "./snapshot";

/** Highest `librecanon.yml` format this engine reads (SPEC.md §15, Format versions). */
export const INSTANCE_FORMAT_V = 1;

const API = "https://api.github.com";
const MAX_PAGES = 100; // 10,000 items per list: a runaway Link chain fails loudly instead of looping
const GHOST_ID = 10137; // GitHub's id for the deleted-user placeholder
const RETRY_STATUSES = new Set([502, 503, 504]); // GitHub answering "try again": retried with 1 s, 2 s, 4 s waits
const MAX_RETRIES = 3;

export type ReadOptions = {
  owner: string;
  name: string;
  token?: string;
  fetchImpl?: typeof fetch;
  /** Injected for tests: the snapshot's `generatedAt`. */
  now?: () => Date;
  /** Injected for tests: the wait between retries. */
  sleep?: (ms: number) => Promise<void>;
};

type Rec = Record<string, unknown>;
export const rec = (v: unknown): Rec => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
export const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

class ReadError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "ReadError";
  }
}

export { ReadError };

function client(o: ReadOptions, maxRequests = Infinity) {
  let requests = 0;
  const count = () => { if (++requests > maxRequests) throw new Error("GitHub request limit exceeded"); };
  const fetchImpl = o.fetchImpl ?? fetch;
  const repo = `/repos/${encodeURIComponent(o.owner)}/${encodeURIComponent(o.name)}`;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const get = async (path: string, accept = "application/vnd.github+json"): Promise<Response> => {
    for (let attempt = 0; ; attempt++) {
      count();
      const res = await fetchImpl(`${API}${path}`, {
        headers: { accept, "x-github-api-version": "2022-11-28", ...(o.token ? { authorization: `Bearer ${o.token}` } : {}) },
      });
      if (res.ok) return res;
      if (RETRY_STATUSES.has(res.status) && attempt < MAX_RETRIES) {
        await sleep(1000 * 2 ** attempt);
        continue;
      }
      // The message names the status and the path, never a header or the body.
      throw new ReadError(res.status, `GitHub answered ${res.status} for GET ${path.split("?")[0]}`);
    }
  };
  const encodePath = (p: string): string => p.split("/").map(encodeURIComponent).join("/");
  const postJson = async (path: string, payload: unknown): Promise<unknown> => {
    for (let attempt = 0; ; attempt++) {
      count();
      const res = await fetchImpl(`${API}${path}`, {
        method: "POST",
        headers: { accept: "application/vnd.github+json", "content-type": "application/json", "x-github-api-version": "2022-11-28", ...(o.token ? { authorization: `Bearer ${o.token}` } : {}) },
        body: JSON.stringify(payload),
      });
      if (res.ok) return res.json();
      if (RETRY_STATUSES.has(res.status) && attempt < MAX_RETRIES) {
        await sleep(1000 * 2 ** attempt);
        continue;
      }
      throw new ReadError(res.status, `GitHub answered ${res.status} for POST ${path.split("?")[0]}`);
    }
  };
  return {
    repo,
    encodePath,
    graphql: async (query: string, variables: Record<string, unknown>): Promise<unknown> => postJson("/graphql", { query, variables }),
    json: async (path: string): Promise<unknown> => (await get(path)).json(),
    /** A file's raw text at a ref (no 1 MB base64 limit). */
    text: async (file: string, ref: string): Promise<string> =>
      (await get(`${repo}/contents/${encodePath(file)}?ref=${encodeURIComponent(ref)}`, "application/vnd.github.raw+json")).text(),
    /** Every item of a list endpoint, following Link headers (SPEC.md §7: paginate everything). */
    all: async (path: string): Promise<unknown[]> => {
      const out: unknown[] = [];
      let next: string | null = path;
      for (let page = 0; next !== null; page++) {
        if (page >= MAX_PAGES) throw new Error(`more than ${MAX_PAGES} pages for ${path.split("?")[0]}`);
        const res: Response = await get(next);
        const body: unknown = await res.json();
        if (!Array.isArray(body)) throw new Error(`expected a list from GET ${path.split("?")[0]}`);
        out.push(...body);
        next = nextLink(res.headers.get("link"));
      }
      return out;
    },
    /** Like `all`, but bounded: a runaway list fails loudly with a 413 instead of burning subrequests. */
    allBounded: async (path: string, maxPages: number): Promise<unknown[]> => {
      const out: unknown[] = [];
      let next: string | null = path;
      for (let page = 0; next !== null; page++) {
        if (page >= maxPages) throw new ReadError(413, `more than ${maxPages} pages for ${path.split("?")[0]}`);
        const res: Response = await get(next);
        const body: unknown = await res.json();
        if (!Array.isArray(body)) throw new Error(`expected a list from GET ${path.split("?")[0]}`);
        out.push(...body);
        next = nextLink(res.headers.get("link"));
      }
      return out;
    },
  };
}
type Client = ReturnType<typeof client>;

/** The `rel="next"` target as a path. A link to another host is refused: the token would follow it. */
function nextLink(header: string | null): string | null {
  const m = header?.match(/<([^>]+)>;\s*rel="next"/);
  if (!m) return null;
  const url = m[1]!;
  if (!url.startsWith(`${API}/`)) throw new Error("refusing to follow a pagination link to another host");
  return url.slice(API.length);
}

/** The git blob id GitHub uses for a file (what a later commit passes as `sha`). */
async function gitBlobSha(text: string): Promise<string> {
  const body = new TextEncoder().encode(text);
  const head = new TextEncoder().encode(`blob ${body.length}\0`);
  const all = new Uint8Array(head.length + body.length);
  all.set(head);
  all.set(body, head.length);
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-1", all)), (b) => b.toString(16).padStart(2, "0")).join("");
}

type Instance = {
  sets: string[];
  access: "worker" | "personal-token";
  bots: string[];
  easterEggs: boolean;
  minorityReport: { minSigners: number; basis?: string };
};

export const SET_ID = /^[a-z0-9][a-z0-9-]*$/;
const DOC_FILE = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/; // no "..", no leading "/"

/** Parse and validate librecanon.yml (shared with the Worker's proposal lookup). */
export function parseInstanceYml(text: string): Instance {
  const y = rec(load(text));
  const v = y["v"] === undefined ? 1 : num(y["v"]);
  if (v === undefined || v > INSTANCE_FORMAT_V) {
    throw new Error(`librecanon.yml v${String(y["v"])} is newer than this engine reads (v${INSTANCE_FORMAT_V}): upgrade the engine`);
  }
  const sets = y["sets"];
  if (!Array.isArray(sets) || sets.length === 0 || !sets.every((s): s is string => typeof s === "string" && SET_ID.test(s))) {
    throw new Error("librecanon.yml: `sets` must list one or more set folder names (lowercase letters, digits, hyphens)");
  }
  const access = y["access"] === undefined ? "worker" : y["access"];
  if (access !== "worker" && access !== "personal-token") throw new Error("librecanon.yml: `access` must be worker or personal-token");
  const bots = y["bots"] === undefined ? [] : y["bots"];
  if (!Array.isArray(bots) || !bots.every((b): b is string => typeof b === "string")) throw new Error("librecanon.yml: `bots` must be a list of logins");
  const ee = y["easter_eggs"] === undefined ? true : y["easter_eggs"];
  if (typeof ee !== "boolean") throw new Error("librecanon.yml: `easter_eggs` must be true or false");
  const mr = rec(y["minority_report"]);
  const min = mr["min_signers"] === undefined ? 1 : num(mr["min_signers"]);
  if (min === undefined || !Number.isInteger(min) || min < 1) throw new Error("librecanon.yml: `minority_report.min_signers` must be a whole number of at least 1");
  return { sets, access, bots, easterEggs: ee, minorityReport: { minSigners: min, ...(str(mr["basis"]) ? { basis: str(mr["basis"])! } : {}) } };
}

/** Reject unsupported set formats before using any config fields. */
export function validateSetConfigVersion(config: unknown, setId: string): void {
  const path = `texts/${setId}/config.yml`;
  if (config === null || typeof config !== "object" || Array.isArray(config) || Object.getPrototypeOf(config) !== Object.prototype) throw new Error(`${path}: invalid config mapping`);
  const v = (config as Rec)["v"];
  if (v === undefined) return;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1) throw new Error(`${path}: invalid version`);
  if (v > CONFIG_FORMAT_V) throw new Error(`${path} v${v} is newer than this engine reads (v${CONFIG_FORMAT_V}): upgrade the engine`);
  const statuses = (config as Rec)["statuses"];
  if (v === 2 && Array.isArray(statuses)) {
    for (const status of statuses) {
      const fields = rec(status);
      if ("decided" in fields && typeof fields["decided"] !== "boolean") throw new Error(`${path}: decided must be true or false`);
    }
  }
}

/** A set's branch prefix from its parsed config.yml (shared with the Worker's proposal lookup). */
export function setBranchPrefix(setId: string, config: unknown): string {
  return `${str(rec(config)["branch_prefix"]) ?? `${setId}/`}p/`;
}

async function readInstance(gh: Client): Promise<Instance> {
  let text: string;
  try {
    text = await gh.text("librecanon.yml", "main");
  } catch (e) {
    if (e instanceof ReadError && e.status === 404) {
      throw new Error("librecanon.yml is missing on main: this repository is not a LibreCanon instance (SPEC.md §15)");
    }
    throw e;
  }
  return parseInstanceYml(text);
}

type Doc = { id: string; file: string; path: string; text: string; lines: string[] };

async function readSetBase(gh: Client, setId: string, bots: string[]): Promise<{ config: SetConfig; docs: Doc[] }> {
  const text = await gh.text(`texts/${setId}/config.yml`, "main");
  let parsed: unknown;
  try { parsed = load(text); }
  catch { throw new Error(`texts/${setId}/config.yml: unreadable`); }
  validateSetConfigVersion(parsed, setId);
  const cfg = rec(parsed);
  if (cfg["v"] !== CONFIG_FORMAT_V) throw new Error(`texts/${setId}/config.yml: migrate config to v${CONFIG_FORMAT_V} before building`);
  const documents = cfg["documents"];
  if (!Array.isArray(documents) || documents.length === 0) throw new Error(`texts/${setId}/config.yml: \`documents\` must list at least one document`);
  if (!Array.isArray(cfg["statuses"])) throw new Error(`texts/${setId}/config.yml: \`statuses\` is missing`);
  const docs: Doc[] = [];
  for (const d of documents) {
    const { id, file } = { id: str(rec(d)["id"]), file: str(rec(d)["file"]) };
    if (!id || !file || !DOC_FILE.test(file)) throw new Error(`texts/${setId}/config.yml: each document needs an id and a plain relative file name`);
    const text = await gh.text(`texts/${setId}/${file}`, "main");
    docs.push({ id, file, path: `texts/${setId}/${file}`, text, lines: splitlines(text) });
  }
  const config = { ...cfg, id: str(cfg["id"]) ?? setId, bots } as unknown as SetConfig;
  return { config, docs };
}

type Pr = {
  number: number; title: string; body: string | null; state: "open" | "closed"; merged: boolean;
  labels: string[]; baseRef: string; headRef: string; headSha: string; forked: boolean; nodeId?: string;
  author: { login: string; id: number }; updatedAt: string; url: string;
};

function parsePr(v: unknown, repoFull: string): Pr | null {
  const r = rec(v);
  const base = rec(r["base"]);
  const head = rec(r["head"]);
  const number = num(r["number"]);
  const baseRef = str(base["ref"]);
  const headRef = str(head["ref"]);
  const headSha = str(head["sha"]);
  if (number === undefined || !baseRef || !headRef || !headSha) return null;
  const headRepo = str(rec(head["repo"])["full_name"]); // null once a fork is deleted
  const user = rec(r["user"]);
  return {
    number,
    title: str(r["title"]) ?? "",
    body: str(r["body"]) ?? null,
    state: r["state"] === "closed" ? "closed" : "open",
    merged: r["merged_at"] !== null && r["merged_at"] !== undefined,
    labels: Array.isArray(r["labels"]) ? r["labels"].map((l) => str(rec(l)["name"])).filter((l): l is string => !!l) : [],
    baseRef,
    headRef,
    headSha,
    forked: headRepo?.toLowerCase() !== repoFull.toLowerCase(),
    ...(str(r["node_id"]) ? { nodeId: str(r["node_id"])! } : {}),
    author: { login: str(user["login"]) ?? "ghost", id: num(user["id"]) ?? GHOST_ID },
    updatedAt: str(r["updated_at"]) ?? "",
    url: str(r["html_url"]) ?? "",
  };
}

const EDITOR_QUERY = "query($ids:[ID!]!){nodes(ids:$ids){id ...on PullRequest{editor{login}} ...on IssueComment{editor{login}}}}";

export async function lookupEditors(gh: Client, nodeIds: string[]): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  for (let i = 0; i < nodeIds.length; i += 100) {
    const batch = nodeIds.slice(i, i + 100);
    const res = rec(await gh.graphql(EDITOR_QUERY, { ids: batch }));
    if (Array.isArray(res["errors"]) && res["errors"].length > 0) {
      throw new Error("GitHub GraphQL editor lookup failed");
    }
    const nodes = rec(res["data"])["nodes"];
    if (!Array.isArray(nodes)) throw new Error("GitHub GraphQL editor lookup returned no nodes");
    for (const n of nodes) {
      const r = rec(n);
      const id = str(r["id"]);
      if (!id) continue;
      if (r["editor"] === null) out[id] = null;
      else {
        const login = str(rec(r["editor"])["login"]);
        if (login) out[id] = login;
      }
    }
  }
  return out;
}

function parseComments(list: unknown[]): IssueCommentRead[] {
  const byIssue = new Map<number, IssueCommentRead["comments"]>();
  for (const v of list) {
    const r = rec(v);
    const issue = Number(str(r["issue_url"])?.split("/").pop());
    const body = str(r["body"]);
    if (!Number.isInteger(issue) || body === undefined) continue;
    const user = rec(r["user"]);
    const arr = byIssue.get(issue) ?? [];
    arr.push({
      body,
      login: str(user["login"]) ?? "ghost",
      id: num(user["id"]) ?? GHOST_ID,
      createdAt: str(r["created_at"]) ?? "",
      url: str(r["html_url"]) ?? "",
      ...(str(r["node_id"]) ? { nodeId: str(r["node_id"])! } : {}),
      ...(str(r["author_association"]) ? { authorAssociation: str(r["author_association"])! } : {}),
    });
    byIssue.set(issue, arr);
  }
  return [...byIssue].map(([issueNumber, comments]) => ({ issueNumber, comments }));
}

/** One lookup per distinct account (SPEC.md §10). A 404 means the account is gone: left out, so it is unverified. Anything else fails the build. */
async function lookupAccounts(gh: Client, logins: Set<string>): Promise<Record<string, AccountInfo>> {
  const out: Record<string, AccountInfo> = {};
  for (const login of logins) {
    if (login === "ghost") continue;
    try {
      const r = rec(await gh.json(`/users/${encodeURIComponent(login)}`));
      out[login] = { name: str(r["name"]) ?? null, type: str(r["type"]), id: num(r["id"]) ?? GHOST_ID };
    } catch (e) {
      if (!(e instanceof ReadError && e.status === 404)) throw e;
    }
  }
  return out;
}

/** A status marker (SPEC.md §5) at the start of a comment; only these comments need their author's permission checked. */
const hasStatusMarker = (body: string): boolean => /<!-- status\n/.test(body);

/**
 * Who may record a status (SPEC.md §5): an account with write or admin permission, which the permission
 * endpoint reports as the highest grant across repo, teams and org (maintain counts as write). A 404 means
 * no access at all. A refusal fails the build loudly: silently honoring nobody would make decisions vanish.
 */
async function lookupWriters(gh: Client, logins: Set<string>): Promise<string[]> {
  const out: string[] = [];
  for (const login of logins) {
    try {
      const r = rec(await gh.json(`${gh.repo}/collaborators/${encodeURIComponent(login)}/permission`));
      const level = str(r["permission"]);
      if (level === "admin" || level === "write") out.push(login);
    } catch (e) {
      if (e instanceof ReadError && e.status === 404) continue;
      if (e instanceof ReadError && e.status === 403) {
        throw new Error("the token cannot read collaborator permissions (GET /collaborators/{login}/permission answered 403), which the build needs to tell who may record a status");
      }
      throw e;
    }
  }
  return out;
}

const linesToText = (lines: string[], like: string): string => lines.join("\n") + (like.endsWith("\n") ? "\n" : "");

type Effective = Map<string, string[] | null>; // document id -> its text as this proposal leaves it (null: conflict); absent = same as main

type Found = { edits: Record<string, EditTuple[]>; depth: number; behind?: { ontoPr?: number; result: "rebased" | "conflict" | "empty" } };

/**
 * The compare/rebase/diff loop shared by `readSnapshot` and `readProposal`: parents first
 * (SPEC.md §5), so a child rebases onto its parent's effective text. `proposals` may be
 * unsorted; depth is counted within the chain.
 */
async function computeChainEdits(gh: Client, docs: Doc[], proposals: Pr[]): Promise<Map<number, Found>> {
  const byHead = new Map(proposals.map((p) => [p.headRef, p]));
  const parentOf = (p: Pr): Pr | undefined => (p.baseRef === "main" ? undefined : byHead.get(p.baseRef));
  const depthOf = (p: Pr): number => {
    let d = 0;
    for (let cur: Pr | undefined = parentOf(p), seen = new Set<number>([p.number]); cur && !seen.has(cur.number); cur = parentOf(cur)) {
      seen.add(cur.number);
      d++;
    }
    return d;
  };
  const effective = new Map<number, Effective>();
  const found = new Map<number, Found>();
  for (const pr of [...proposals].sort((a, b) => depthOf(a) - depthOf(b) || a.number - b.number)) {
    const parent = parentOf(pr);
    const parentEff = parent ? effective.get(parent.number) : undefined;
    const cmp = rec(await gh.json(`${gh.repo}/compare/${gh.encodePath(parent?.headSha ?? pr.baseRef)}...${encodeURIComponent(pr.headSha)}`));
    const changed = new Set((Array.isArray(cmp["files"]) ? cmp["files"] : []).map((f) => str(rec(f)["filename"])));
    const behind = (num(cmp["behind_by"]) ?? 0) > 0;
    const mergeBase = str(rec(cmp["merge_base_commit"])["sha"]);
    if (behind && !mergeBase) throw new Error(`compare for #${pr.number} reports behind without a merge base`);
    const eff: Effective = new Map();
    const results: Array<"rebased" | "conflict" | "empty"> = [];
    for (const doc of docs) {
      const parentLines = parentEff ? (parentEff.has(doc.id) ? parentEff.get(doc.id)! : doc.lines) : doc.lines;
      if (!changed.has(doc.path)) {
        if (parentEff?.has(doc.id)) eff.set(doc.id, parentEff.get(doc.id)!);
        continue;
      }
      const headText = await gh.text(doc.path, pr.headSha);
      if (!behind) {
        eff.set(doc.id, splitlines(headText));
        continue;
      }
      if (parentLines === null) {
        eff.set(doc.id, null);
        results.push("conflict");
        continue;
      }
      const oldText = await gh.text(doc.path, mergeBase!);
      const newBase = parent ? (parentLines === doc.lines ? doc.text : linesToText(parentLines, doc.text)) : doc.text;
      const rebased = rebaseProposal(oldText, newBase, headText);
      results.push(rebased.result);
      eff.set(doc.id, rebased.result === "conflict" ? null : rebased.result === "empty" ? splitlines(newBase) : splitlines(rebased.text!));
    }
    effective.set(pr.number, eff);
    const edits: Record<string, EditTuple[]> = {};
    let conflict = results.includes("conflict");
    for (const doc of docs) {
      if (!eff.has(doc.id)) continue;
      const lines = eff.get(doc.id)!;
      if (lines === null) {
        conflict = true;
        continue;
      }
      const e = editsOf(doc.lines, lines);
      if (e.length > 0) edits[doc.id] = e;
    }
    const result = conflict ? "conflict" : results.includes("rebased") ? "rebased" : results.length > 0 ? "empty" : undefined;
    found.set(pr.number, {
      edits: conflict ? {} : edits,
      depth: depthOf(pr),
      ...(result ? { behind: { ...(parent ? { ontoPr: parent.number } : {}), result } } : {}),
    });
  }
  return found;
}

export async function readSnapshot(o: ReadOptions): Promise<Snapshot> {
  const gh = client(o);
  const repoFull = `${o.owner}/${o.name}`;
  const instance = await readInstance(gh);

  const [rawPulls, rawComments] = await Promise.all([
    gh.all(`${gh.repo}/pulls?state=all&per_page=100`),
    gh.all(`${gh.repo}/issues/comments?per_page=100&sort=created&direction=asc`),
  ]);
  const pulls = rawPulls.map((p) => parsePr(p, repoFull)).filter((p): p is Pr => p !== null);
  const comments = parseComments(rawComments);

  const sets: SetSnap[] = [];
  const accountLogins = new Set<string>();
  const markerAuthors = new Set<string>();
  const perSet: Array<{ id: string; config: SetConfig; docs: Doc[]; proposals: Pr[]; skipped: Skipped[]; found: Map<number, Found> }> = [];

  for (const setId of instance.sets) {
    const { config, docs } = await readSetBase(gh, setId, instance.bots);
    const prefix = setBranchPrefix(setId, config);
    const skipped: Skipped[] = [];
    const readable: Pr[] = [];
    for (const pr of pulls.filter((p) => p.headRef.startsWith(prefix))) {
      if (pr.forked) {
        skipped.push({ number: pr.number, reason: "fork" });
        continue;
      }
      try {
        if (pr.body === null) throw new Error("no proposal marker");
        parsePrBody(pr.body);
      } catch (e) {
        skipped.push({ number: pr.number, reason: `unreadable proposal block: ${e instanceof Error ? e.message : "unknown"}` });
        continue;
      }
      readable.push(pr);
    }
    perSet.push({ id: setId, config, docs, proposals: readable, skipped, found: new Map() });
  }

  for (const s of perSet) {
    s.found = await computeChainEdits(gh, s.docs, s.proposals);
    for (const pr of s.proposals) {
      accountLogins.add(pr.author.login);
      for (const c of comments.find((x) => x.issueNumber === pr.number)?.comments ?? []) {
        accountLogins.add(c.login);
        if (hasStatusMarker(c.body) && !instance.bots.includes(c.login)) markerAuthors.add(c.login);
      }
    }
  }

  const accounts = await lookupAccounts(gh, accountLogins);
  const writers = await lookupWriters(gh, markerAuthors);
  // Last-editor attestation for App-authored records only (SPEC.md §7 step 4, §10).
  const botNodeIds = new Set<string>();
  for (const s of perSet) {
    for (const pr of s.proposals) {
      if (pr.nodeId && instance.bots.includes(pr.author.login)) botNodeIds.add(pr.nodeId);
    }
  }
  for (const ic of comments) {
    for (const cm of ic.comments) {
      if (cm.nodeId && instance.bots.includes(cm.login)) botNodeIds.add(cm.nodeId);
    }
  }
  const editors = await lookupEditors(gh, [...botNodeIds]);
  const editedOf = (login: string, nodeId?: string): string | null | undefined =>
    instance.bots.includes(login) ? (nodeId ? (nodeId in editors ? editors[nodeId]! : "unknown") : "unknown") : undefined;

  for (const s of perSet) {
    const ordered = [...s.proposals].sort((a, b) => a.number - b.number);
    const reads = {
      pulls: ordered.map((p): PullRead => ({
        number: p.number, title: p.title, body: p.body, state: p.state, labels: p.labels,
        baseRef: p.baseRef, headRef: p.headRef, headSha: p.headSha, author: p.author,
        ...(editedOf(p.author.login, p.nodeId) !== undefined ? { lastEditedBy: editedOf(p.author.login, p.nodeId)! } : {}),
        updatedAt: p.updatedAt, merged: p.merged, url: p.url,
      })),
      comments: comments.map((ic) => ({
        issueNumber: ic.issueNumber,
        comments: ic.comments.map((cm) => ({
          ...cm,
          ...(editedOf(cm.login, cm.nodeId) !== undefined ? { lastEditedBy: editedOf(cm.login, cm.nodeId)! } : {}),
        })),
      })),
      accounts,
      writers,
    };
    const assembled = assembleSnapshot(s.id, s.config, reads);
    const idOf = new Map(ordered.map((p, i) => [p.number, assembled[i]!.id]));
    const proposals = assembled.map((p): Proposal => {
      const pr = ordered.find((q) => q.number === p.number)!;
      const found = s.found.get(pr.number)!;
      // Parent = the PR's base branch (SPEC.md §5), never a pattern in the id.
      const parentPr = pr.baseRef === "main" ? undefined : ordered.find((q) => q.headRef === pr.baseRef);
      const { parentId: _fromId, ...rest } = p;
      void _fromId;
      return {
        ...rest,
        ...(parentPr ? { parentId: idOf.get(parentPr.number)! } : {}),
        depth: found.depth,
        edits: found.edits,
        ...(found.behind ? { behind: { onto: found.behind.ontoPr === undefined ? "main" : idOf.get(found.behind.ontoPr)!, result: found.behind.result } } : {}),
      };
    });
    sets.push({
      id: s.id,
      config: s.config,
      documents: await Promise.all(s.docs.map(async (d) => ({ id: d.id, base: { sha: await gitBlobSha(d.text), text: d.text } }))),
      proposals,
      skipped: s.skipped,
      editions: [],
    });
  }

  return {
    v: SNAPSHOT_FORMAT_V,
    generatedAt: (o.now?.() ?? new Date()).toISOString(),
    repo: { owner: o.owner, name: o.name },
    access: instance.access,
    minorityReport: instance.minorityReport,
    ...(instance.easterEggs === false ? { easterEggs: false as const } : {}),
    sets,
  };
}

/** A single proposal read for the Worker's comment receipt (SPEC.md §10): its set, base texts and assembled proposal. */
export type ProposalProjection = { set: string; documents: Record<string, string>; proposal: Proposal };

/**
 * Read one proposal by number without the repo-wide list endpoints: the PR, its set's base
 * documents, its ancestor chain (up to 3), its own comments (bounded), and the account,
 * permission and editor lookups its assembly needs.
 */
export async function readProposal(o: ReadOptions & { number: number; maxCommentPages?: number }): Promise<ProposalProjection | null> {
  // Reserve six subrequests for Access keys, installation token and membership.
  const gh = client(o, 44);
  const repoFull = `${o.owner}/${o.name}`;
  let raw: unknown;
  try {
    raw = await gh.json(`${gh.repo}/pulls/${o.number}`);
  } catch (e) {
    if (e instanceof ReadError && e.status === 404) return null;
    throw e;
  }
  const target = parsePr(raw, repoFull);
  if (!target || target.forked) return null;
  if (target.body === null) return null;
  try {
    parsePrBody(target.body);
  } catch {
    return null;
  }
  const instance = await readInstance(gh);
  const hits: Array<{ id: string; config: unknown }> = [];
  for (const setId of instance.sets) {
    let parsed: unknown;
    try {
      parsed = load(await gh.text(`texts/${setId}/config.yml`, "main"));
    } catch {
      continue;
    }
    try {
      validateSetConfigVersion(parsed, setId);
    } catch {
      continue;
    }
    if (target.headRef.startsWith(setBranchPrefix(setId, parsed))) hits.push({ id: setId, config: parsed });
  }
  if (hits.length !== 1) return null;
  const { id: setId } = hits[0]!;
  const { config, docs } = await readSetBase(gh, setId, instance.bots);
  if (target.baseRef !== "main" && !target.baseRef.startsWith(setBranchPrefix(setId, config))) return null;
  const chain: Pr[] = [target];
  for (let cur = target; cur.baseRef !== "main" && chain.length < 4;) {
    const list = await gh.json(`${gh.repo}/pulls?state=all&head=${encodeURIComponent(`${o.owner}:${cur.baseRef}`)}&per_page=10`);
    const parent = (Array.isArray(list) ? list : [])
      .map((p) => parsePr(p, repoFull))
      .find((p): p is Pr => p !== null && !p.forked && p.headRef === cur.baseRef);
    if (!parent || chain.some((p) => p.number === parent.number) || !parent.body) throw new Error("Cannot resolve proposal ancestor");
    try { parsePrBody(parent.body); } catch { throw new Error("Cannot resolve proposal ancestor"); }
    if (parent.baseRef !== "main" && !parent.baseRef.startsWith(setBranchPrefix(setId, config))) throw new Error("Cannot resolve proposal ancestor");
    chain.unshift(parent);
    cur = parent;
  }
  if (chain[0]!.baseRef !== "main") throw new Error("Cannot resolve proposal ancestor within limit");
  const found = await computeChainEdits(gh, docs, chain);
  const mine = parseComments(await gh.allBounded(`${gh.repo}/issues/${o.number}/comments?per_page=100`, o.maxCommentPages ?? 5))
    .find((x) => x.issueNumber === o.number)?.comments ?? [];
  const accountLogins = new Set<string>([target.author.login]);
  const markerAuthors = new Set<string>();
  for (const c of mine) {
    accountLogins.add(c.login);
    if (hasStatusMarker(c.body) && !instance.bots.includes(c.login)) markerAuthors.add(c.login);
  }
  const accounts = await lookupAccounts(gh, accountLogins);
  const writers = await lookupWriters(gh, markerAuthors);
  const botNodeIds: string[] = [];
  if (target.nodeId && instance.bots.includes(target.author.login)) botNodeIds.push(target.nodeId);
  for (const c of mine) if (c.nodeId && instance.bots.includes(c.login)) botNodeIds.push(c.nodeId);
  const editors = await lookupEditors(gh, botNodeIds);
  const editedOf = (login: string, nodeId?: string): string | null | undefined =>
    instance.bots.includes(login) ? (nodeId ? (nodeId in editors ? editors[nodeId]! : "unknown") : "unknown") : undefined;
  const toPull = (p: Pr): PullRead => ({
    number: p.number, title: p.title, body: p.body, state: p.state, labels: p.labels,
    baseRef: p.baseRef, headRef: p.headRef, headSha: p.headSha, author: p.author,
    ...(editedOf(p.author.login, p.nodeId) !== undefined ? { lastEditedBy: editedOf(p.author.login, p.nodeId)! } : {}),
    updatedAt: p.updatedAt, merged: p.merged, url: p.url,
  });
  const assembled = assembleSnapshot(setId, config, {
    pulls: chain.map(toPull),
    comments: [{
      issueNumber: o.number,
      comments: mine.map((c) => ({ ...c, ...(editedOf(c.login, c.nodeId) !== undefined ? { lastEditedBy: editedOf(c.login, c.nodeId)! } : {}) })),
    }],
    accounts,
    writers,
  });
  const idOf = new Map(assembled.map((p) => [p.number, p.id]));
  const tp = assembled.find((p) => p.number === o.number)!;
  const f = found.get(target.number)!;
  const parent = chain.length > 1 ? chain[chain.length - 2] : undefined;
  const { parentId: _fromId, ...rest } = tp;
  void _fromId;
  return {
    set: setId,
    documents: Object.fromEntries(await Promise.all(docs.map(async (d) => [d.id, await gitBlobSha(d.text)]))),
    proposal: {
      ...rest,
      ...(parent ? { parentId: idOf.get(parent.number)! } : {}),
      depth: f.depth,
      edits: f.edits,
      ...(f.behind ? { behind: { onto: f.behind.ontoPr === undefined ? "main" : idOf.get(f.behind.ontoPr)!, result: f.behind.result } } : {}),
    },
  };
}
