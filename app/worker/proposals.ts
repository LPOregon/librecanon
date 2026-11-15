// The Worker's per-proposal GitHub reads and writes (SPEC.md §10, Not a proxy). Only fixed
// instance-relative paths ever reach repoFetch; the set comes from the repo's
// own config, never from the request. Failures carry a status code only.
import { load } from "js-yaml";
import { parseInstanceYml, readProposal, rec, setBranchPrefix, str, validateSetConfigVersion, type ProposalProjection } from "../src/core/read";
import { BLANK_SRC, bodyStart } from "../src/core/redline";
import {
  buildProposalBody,
  commitMessage,
  nextAmendment,
  nextLetter,
  parseProposalMarker,
  slugify,
  utf8ToB64,
  type PrSection,
} from "../src/core/proposalRecord";
import { editedByOther } from "../src/core/harness";
import { appFetch, repoFetch, type AppConfig } from "./githubApp";

const RAW = { accept: "application/vnd.github.raw+json", "cache-control": "no-cache" };

const validNumber = (n: number): boolean => Number.isSafeInteger(n) && n >= 1;

export type ProposalKind = "proposal" | "amendment";
export type StatusDef = { id: string; applies_to: ProposalKind[]; roles?: string[]; default?: boolean; decided?: boolean };
export type ProposalInfo = {
  set: string;
  kind: ProposalKind;
  open: boolean;
  labels: string[];
  statuses: StatusDef[];
  id: string | null;
  cycle: string | null;
  head: { ref: string; sha: string };
};

const STATUS_ID = /^[a-z0-9-]+$/;
const BRANCH_PREFIX = /^[a-z0-9][a-z0-9-]*\/$/;
const DOC_FILE = /^[a-z0-9][a-z0-9._-]*\.md$/;

/** Failures the broker answers with their own status and error code. Anything else is a 502. */
export class ProposeError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`propose: ${status} ${code}`);
  }
}

/** The matched set's `statuses:` list, validated; a malformed entry or a missing list throws (fail closed). */
function statusesOf(config: unknown, setId: string): StatusDef[] {
  const fail = (): Error => new Error(`texts/${setId}/config.yml: bad statuses`);
  const list: unknown = rec(config)["statuses"];
  if (!Array.isArray(list)) throw fail();
  return list.map((s) => {
    const r = rec(s);
    const id = str(r["id"]);
    const applies: unknown = r["applies_to"];
    const roles: unknown = r["roles"];
    if (
      !id || !STATUS_ID.test(id) ||
      !Array.isArray(applies) || applies.length === 0 ||
      !applies.every((a) => a === "proposal" || a === "amendment") ||
      (roles !== undefined && (!Array.isArray(roles) || !roles.every((x) => typeof x === "string")))
    ) {
      throw fail();
    }
    return {
      id,
      applies_to: applies as ProposalKind[],
      ...(roles === undefined ? {} : { roles: roles as string[] }),
      ...(r["default"] === true ? { default: true as const } : {}),
      ...(typeof r["decided"] === "boolean" ? { decided: r["decided"] } : {}),
    };
  });
}

/** The set's branch prefix, validated: it reaches API paths, so a bad value fails closed. */
function checkedPrefix(setId: string, config: unknown): string {
  const raw = str(rec(config)["branch_prefix"]) ?? `${setId}/`;
  if (!BRANCH_PREFIX.test(raw)) throw new Error(`texts/${setId}/config.yml: bad branch_prefix`);
  return `${raw}p/`;
}

export type SetConfig = {
  prefix: string;
  cycle: string;
  documents: Array<{ id: string; file: string }>;
  statuses: StatusDef[];
};

/** The set's config from main: prefix, cycle, documents and statuses, all validated (fail closed). */
export async function readSetConfig(cfg: AppConfig, setId: string, fetchImpl: typeof fetch = fetch): Promise<SetConfig> {
  const res = await repoFetch(cfg, `/contents/texts/${setId}/config.yml?ref=main`, { headers: RAW }, fetchImpl);
  if (!res.ok) throw new Error(`texts/${setId}/config.yml: ${res.status}`);
  let config: unknown;
  try {
    config = load(await res.text());
  } catch {
    throw new Error(`texts/${setId}/config.yml: unreadable`);
  }
  validateSetConfigVersion(config, setId);
  if (rec(config)["v"] !== 2) throw new Error(`texts/${setId}/config.yml: migrate config to v2 before writing`);
  const docs: unknown = rec(config)["documents"];
  if (!Array.isArray(docs) || docs.length === 0) throw new Error(`texts/${setId}/config.yml: bad documents`);
  const documents = docs.map((d) => {
    const id = str(rec(d)["id"]);
    const file = str(rec(d)["file"]);
    if (!id || !file || !DOC_FILE.test(file)) throw new Error(`texts/${setId}/config.yml: bad documents`);
    return { id, file };
  });
  const cycle = str(rec(config)["cycle"]);
  if (!cycle) throw new Error(`texts/${setId}/config.yml: bad cycle`);
  return { prefix: checkedPrefix(setId, config), cycle, documents, statuses: statusesOf(config, setId) };
}

/** The proposal a pull request belongs to, or null when it is not a proposal of this instance. */
export async function proposal(cfg: AppConfig, number: number, fetchImpl: typeof fetch = fetch): Promise<ProposalInfo | null> {
  if (!validNumber(number)) throw new Error("proposal lookup: 400");
  const prRes = await repoFetch(cfg, `/pulls/${number}`, {}, fetchImpl);
  if (prRes.status === 404) return null;
  if (!prRes.ok) throw new Error(`proposal lookup: ${prRes.status}`);
  const pr = rec(await prRes.json());
  const head = rec(pr["head"]);
  const headRef = str(head["ref"]);
  const headSha = str(head["sha"]);
  const headRepo = str(rec(head["repo"])["full_name"]); // null once a fork is deleted
  if (!headRef || !headSha || !headRepo) return null;
  if (headRepo.toLowerCase() !== cfg.repo.toLowerCase()) return null;

  const instRes = await repoFetch(cfg, "/contents/librecanon.yml?ref=main", { headers: RAW }, fetchImpl);
  if (!instRes.ok) throw new Error(`librecanon.yml: ${instRes.status}`);
  // Throws on a bad set id, before any set id reaches a path: fails closed.
  const { sets } = parseInstanceYml(await instRes.text());

  const matched = await Promise.all(
    sets.map(async (setId) => {
      const r = await repoFetch(cfg, `/contents/texts/${setId}/config.yml?ref=main`, { headers: RAW }, fetchImpl);
      if (!r.ok) throw new Error(`texts/${setId}/config.yml: ${r.status}`);
      const text = await r.text();
      let config: unknown;
      try { config = load(text); }
      catch { throw new Error(`texts/${setId}/config.yml: unreadable`); }
      validateSetConfigVersion(config, setId);
      if (rec(config)["v"] !== 2) throw new Error(`texts/${setId}/config.yml: migrate config to v2 before writing`);
      return { setId, prefix: checkedPrefix(setId, config), config };
    }),
  );
  const hit = matched.filter(({ prefix }) => headRef.startsWith(prefix));
  // Zero, or more than one when custom prefixes nest: not attributable to one set.
  if (hit.length !== 1) return null;
  const baseRef = str(rec(pr["base"])["ref"]);
  const kind: ProposalKind | null = baseRef === "main" ? "proposal" : baseRef?.startsWith(hit[0]!.prefix) ? "amendment" : null;
  if (!kind) return null;
  const labels: unknown = pr["labels"];
  const marker = parseProposalMarker(typeof pr["body"] === "string" ? pr["body"] : null);
  return {
    set: hit[0]!.setId,
    kind,
    open: pr["state"] === "open" && !pr["merged_at"],
    labels: Array.isArray(labels)
      ? labels.map((l) => (typeof l === "string" ? l : str(rec(l)["name"]))).filter((l): l is string => !!l)
      : [],
    statuses: statusesOf(hit[0]!.config, hit[0]!.setId),
    id: marker.id,
    cycle: marker.cycle,
    head: { ref: headRef, sha: headSha },
  };
}

/** Post a comment on an issue or pull request. */
export async function postComment(
  cfg: AppConfig,
  number: number,
  text: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ url: string }> {
  if (!validNumber(number)) throw new Error("post comment: 400");
  const res = await repoFetch(
    cfg,
    `/issues/${number}/comments`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: text }) },
    fetchImpl,
  );
  if (!res.ok) throw new Error(`post comment: ${res.status}`);
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new Error("post comment: unreadable receipt");
  }
  const url = str(rec(body)["html_url"]);
  if (!url) throw new Error("post comment: missing html_url");
  return { url };
}

export async function checkPrAttested(
  cfg: AppConfig,
  nodeId: string | undefined,
  authorLogin: string | undefined,
  bots: string[],
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if (!authorLogin || !bots.includes(authorLogin)) return;
  if (!nodeId) throw new ProposeError(409, "edited-on-github");
  const res = await appFetch(
    cfg,
    "https://api.github.com/graphql",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        query: "query($id:ID!){node(id:$id){...on PullRequest{editor{login}}}}",
        variables: { id: nodeId },
      }),
    },
    fetchImpl,
  );
  if (!res.ok) throw new Error(`graphql: ${res.status}`);
  const payload = rec(await res.json());
  if (Array.isArray(payload["errors"]) && payload["errors"].length > 0) throw new Error("graphql: errors");
  const node = rec(rec(payload["data"])["node"]);
  const editorLogin = str(rec(node["editor"])["login"]);
  if (editedByOther(authorLogin, editorLogin, bots)) {
    throw new ProposeError(409, "edited-on-github");
  }
}

export async function readWorkerProposal(
  cfg: AppConfig,
  number: number,
  fetchImpl: typeof fetch = fetch,
): Promise<ProposalProjection | null> {
  if (!validNumber(number)) throw new ProposeError(400, "bad-request");
  const [owner, name] = cfg.repo.split("/");
  if (!owner || !name) throw new Error("GitHub App is not configured");
  return readProposal({
    owner,
    name,
    number,
    fetchImpl: ((u: RequestInfo | URL, init?: RequestInit) => appFetch(cfg, u, init, fetchImpl)) as typeof fetch,
  });
}

/** Mirror a status onto the `status:<id>` label: add the new one, delete the stale ones. */
export async function syncLabels(cfg: AppConfig, number: number, add: string[], remove: string[], fetchImpl: typeof fetch = fetch): Promise<void> {
  if (!validNumber(number)) throw new Error("sync labels: 400");
  const res = await repoFetch(
    cfg,
    `/issues/${number}/labels`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ labels: add }) },
    fetchImpl,
  );
  if (!res.ok) throw new Error(`sync labels: ${res.status}`);
  for (const name of remove) {
    const d = await repoFetch(cfg, `/issues/${number}/labels/${encodeURIComponent(name)}`, { method: "DELETE" }, fetchImpl);
    if (!d.ok && d.status !== 404) throw new Error(`sync labels: ${d.status}`);
  }
}

const b64ToUtf8 = (b64: string): string => {
  const bin = atob(b64.replace(/\n/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)!;
  return new TextDecoder().decode(bytes);
};

export type ProposeArgs = {
  set: string;
  doc: string;
  baseSha: string;
  text: string;
  title: string;
  sections: PrSection[];
  parent?: number;
  blanks?: Record<string, { label: string; candidates: string[] }>;
  byName: string;
  byId: string;
};

/** Every branch head under a prefix; stops at the first short page, 20 pages at most. */
async function listBranches(cfg: AppConfig, prefix: string, fetchImpl: typeof fetch): Promise<string[]> {
  const out: string[] = [];
  for (let page = 1; page <= 20; page++) {
    const res = await repoFetch(cfg, `/git/matching-refs/heads/${prefix}?per_page=100&page=${page}`, {}, fetchImpl);
    if (!res.ok) throw new Error(`list branches: ${res.status}`);
    const items: unknown = await res.json();
    if (!Array.isArray(items)) throw new Error("list branches: expected a list");
    for (const v of items) {
      const ref = str(rec(v)["ref"])?.replace(/^refs\/heads\//, "");
      if (ref) out.push(ref);
    }
    if (items.length < 100) return out;
  }
  throw new Error("list branches: too many pages");
}

async function listPulls(cfg: AppConfig, fetchImpl: typeof fetch): Promise<Array<{ headRef: string; body: string | null }>> {
  const out: Array<{ headRef: string; body: string | null }> = [];
  for (let page = 1; page <= 20; page++) {
    const res = await repoFetch(cfg, `/pulls?state=all&per_page=100&page=${page}`, {}, fetchImpl);
    if (!res.ok) throw new Error(`list pulls: ${res.status}`);
    const items: unknown = await res.json();
    if (!Array.isArray(items)) throw new Error("list pulls: expected a list");
    for (const v of items) {
      const r = rec(v);
      const headRef = str(rec(r["head"])["ref"]);
      const body = r["body"];
      if (headRef) out.push({ headRef, body: typeof body === "string" ? body : null });
    }
    if (items.length < 100) return out;
  }
  throw new Error("list pulls: too many pages");
}

/** Delete a proposal branch after a later step failed; best effort, never throws. */
async function deleteBranch(cfg: AppConfig, branch: string, fetchImpl: typeof fetch): Promise<void> {
  try {
    await repoFetch(cfg, `/git/refs/heads/${branch}`, { method: "DELETE" }, fetchImpl);
  } catch {
    // The branch is orphaned; the failure that caused this is what the caller reports.
  }
}

/**
 * Open a new proposal or amendment PR as the App (SPEC.md §5, §9). Throws ProposeError for
 * request-level refusals (the broker answers with its status and code); any other error is
 * a 502 and the branch is deleted when it already exists.
 */
export async function proposeNew(
  cfg: AppConfig,
  a: ProposeArgs,
  fetchImpl: typeof fetch = fetch,
): Promise<{ number: number; id: string; labelSynced: boolean }> {
  const instance = await repoFetch(cfg, "/contents/librecanon.yml?ref=main", { headers: RAW }, fetchImpl);
  if (!instance.ok) throw new Error(`librecanon.yml: ${instance.status}`);
  const { sets } = parseInstanceYml(await instance.text());
  if (!sets.includes(a.set)) throw new ProposeError(404, "not-found");
  const configs = await Promise.all(sets.map((set) => readSetConfig(cfg, set, fetchImpl)));
  const sc = configs[sets.indexOf(a.set)]!;

  let parentId: string | undefined;
  let baseRef = "main";
  if (a.parent !== undefined) {
    const p = await proposal(cfg, a.parent, fetchImpl);
    if (!p || p.set !== a.set) throw new ProposeError(404, "not-found");
    if (!p.open) throw new ProposeError(409, "closed");
    if (!p.id) throw new ProposeError(409, "parent-unreadable");
    parentId = p.id;
    baseRef = p.head.ref;
  }
  const kind: ProposalKind = parentId === undefined ? "proposal" : "amendment";

  const doc = sc.documents.find((d) => d.id === a.doc);
  if (!doc) throw new ProposeError(400, "bad-doc");
  const path = `texts/${a.set}/${doc.file}`;

  const refRes = await repoFetch(cfg, `/git/ref/heads/${baseRef}`, {}, fetchImpl);
  if (!refRes.ok) throw new Error(`base ref: ${refRes.status}`);
  const baseHead = str(rec(rec(await refRes.json())["object"])["sha"]);
  if (!baseHead) throw new Error("base ref: no sha");

  const blobRes = await repoFetch(cfg, `/contents/${path}?ref=${encodeURIComponent(baseRef)}`, {}, fetchImpl);
  if (!blobRes.ok) throw new Error(`base blob: ${blobRes.status}`);
  const blob = rec(await blobRes.json());
  const currentSha = str(blob["sha"]);
  const baseText = typeof blob["content"] === "string" ? b64ToUtf8(blob["content"]) : undefined;
  if (!currentSha || baseText === undefined) throw new Error("base blob: unreadable");
  if (currentSha !== a.baseSha) throw new ProposeError(409, "base-moved");
  if (a.text === baseText) throw new ProposeError(400, "no-change");
  const baseLines = baseText.split("\n");
  const newLines = a.text.split("\n");
  if (bodyStart(baseLines) !== bodyStart(newLines) || baseLines.slice(0, bodyStart(baseLines)).join("\n") !== newLines.slice(0, bodyStart(baseLines)).join("\n")) {
    throw new ProposeError(400, "front-matter");
  }
  {
    const blankRe = (): RegExp => new RegExp(BLANK_SRC, "g");
    const baseNames = new Set([...baseText.matchAll(blankRe())].map((m) => m[1]));
    const declared = new Set(Object.keys(a.blanks ?? {}));
    for (const name of declared) if (!a.text.includes(`[[${name}]]`)) throw new ProposeError(400, "bad-blanks");
    for (const m of a.text.matchAll(blankRe())) {
      if (!baseNames.has(m[1]) && !declared.has(m[1]!)) throw new ProposeError(400, "bad-blanks");
    }
  }
  // Checked before any write, so a missing default leaves no branch behind.
  const def = sc.statuses.find((s) => s.applies_to.includes(kind) && s.default);
  if (!def) throw new Error(`texts/${a.set}/config.yml: no default status`);

  // Up to 3 id claims; losing the claim race deletes the branch and retries with a fresh list.
  let branch = "";
  let id = "";
  for (let attempt = 0; ; attempt++) {
    const pulls = await listPulls(cfg, fetchImpl);
    const branches = await listBranches(cfg, sc.prefix, fetchImpl);
    const refIds: string[] = [];
    const usedLetters: string[] = [];
    for (const p of pulls) {
      if (!p.headRef.startsWith(sc.prefix)) continue;
      const rid = p.headRef.slice(sc.prefix.length).split("-")[0]!;
      refIds.push(rid);
      // Letters count only for this cycle; an unreadable body counts, so a letter is never reused by mistake.
      if (/^[A-Z]+$/.test(rid)) {
        const cycle = parseProposalMarker(p.body).cycle;
        if (cycle === sc.cycle || cycle === null) usedLetters.push(rid);
      }
    }
    // Branches with no PR (a failed cleanup's orphans): no cycle to consult, so every letter id stays retired.
    for (const headRef of branches) {
      if (!headRef.startsWith(sc.prefix)) continue;
      const rid = headRef.slice(sc.prefix.length).split("-")[0]!;
      refIds.push(rid);
      if (/^[A-Z]+$/.test(rid)) usedLetters.push(rid);
    }
    id = parentId === undefined ? nextLetter(usedLetters) : nextAmendment(parentId, refIds);
    branch = `${sc.prefix}${id}-${slugify(a.title)}`;
    const create = await repoFetch(
      cfg,
      "/git/refs",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: baseHead }) },
      fetchImpl,
    );
    if (!create.ok) throw new Error(`branch create: ${create.status}`);
    const claimed = await repoFetch(cfg, `/git/matching-refs/heads/${sc.prefix}${id}-`, {}, fetchImpl);
    if (!claimed.ok) {
      await deleteBranch(cfg, branch, fetchImpl);
      throw new Error(`claim check: ${claimed.status}`);
    }
    const refs: unknown = await claimed.json();
    const names = (Array.isArray(refs) ? refs : [])
      .map((r) => str(rec(r)["ref"])?.replace(/^refs\/heads\//, ""))
      .filter((r): r is string => !!r)
      .sort();
    if (names.length <= 1 || names[0] === branch) break;
    await deleteBranch(cfg, branch, fetchImpl);
    if (attempt >= 2) throw new ProposeError(503, "busy");
  }

  const fail = async (what: string, status: number): Promise<never> => {
    await deleteBranch(cfg, branch, fetchImpl);
    throw new Error(`${what}: ${status}`);
  };
  const put = await repoFetch(
    cfg,
    `/contents/${path}`,
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: commitMessage(id, a.title, a.byName), content: utf8ToB64(a.text), sha: a.baseSha, branch }),
    },
    fetchImpl,
  );
  if (!put.ok) await fail("file write", put.status);
  const pr = await repoFetch(
    cfg,
    "/pulls",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: `#${id} ${a.title}`,
        head: branch,
        base: baseRef,
        body: buildProposalBody(
          { id, set: a.set, cycle: sc.cycle, proposer: a.byName, proposer_id: a.byId, ...(parentId ? { parent: parentId } : {}), ...(a.blanks ? { blanks: a.blanks } : {}) },
          a.sections,
        ),
      }),
    },
    fetchImpl,
  );
  if (!pr.ok) await fail("PR create", pr.status);
  const prNumber = rec(await pr.json())["number"];
  if (typeof prNumber !== "number" || !Number.isSafeInteger(prNumber)) {
    await deleteBranch(cfg, branch, fetchImpl);
    throw new Error("PR create: no number");
  }

  let labelSynced = true;
  try {
    await syncLabels(cfg, prNumber, [`status:${def.id}`], [], fetchImpl);
  } catch {
    labelSynced = false;
  }
  return { number: prNumber, id, labelSynced };
}
