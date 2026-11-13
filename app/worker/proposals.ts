// The Worker's per-proposal GitHub reads (SPEC.md §10, Not a proxy). Only fixed
// instance-relative paths ever reach repoFetch; the set comes from the repo's
// own config, never from the request. Failures carry a status code only.
import { load } from "js-yaml";
import { parseInstanceYml, rec, setBranchPrefix, str } from "../src/core/read";
import { repoFetch, type AppConfig } from "./githubApp";

const RAW = { accept: "application/vnd.github.raw+json", "cache-control": "no-cache" };

const validNumber = (n: number): boolean => Number.isSafeInteger(n) && n >= 1;

export type ProposalKind = "proposal" | "amendment";
export type StatusDef = { id: string; applies_to: ProposalKind[]; roles?: string[] };
export type ProposalInfo = {
  set: string;
  kind: ProposalKind;
  open: boolean;
  labels: string[];
  statuses: StatusDef[];
};

const STATUS_ID = /^[a-z0-9-]+$/;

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
    return { id, applies_to: applies as ProposalKind[], ...(roles === undefined ? {} : { roles: roles as string[] }) };
  });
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
  const headRepo = str(rec(head["repo"])["full_name"]); // null once a fork is deleted
  if (!headRef || !headRepo) return null;
  if (headRepo.toLowerCase() !== cfg.repo.toLowerCase()) return null;

  const instRes = await repoFetch(cfg, "/contents/librecanon.yml?ref=main", { headers: RAW }, fetchImpl);
  if (!instRes.ok) throw new Error(`librecanon.yml: ${instRes.status}`);
  // Throws on a bad set id, before any set id reaches a path: fails closed.
  const { sets } = parseInstanceYml(await instRes.text());

  const matched = await Promise.all(
    sets.map(async (setId) => {
      const r = await repoFetch(cfg, `/contents/texts/${setId}/config.yml?ref=main`, { headers: RAW }, fetchImpl);
      if (!r.ok) throw new Error(`texts/${setId}/config.yml: ${r.status}`);
      const config: unknown = load(await r.text());
      return { setId, prefix: setBranchPrefix(setId, config), config };
    }),
  );
  const hit = matched.filter(({ prefix }) => headRef.startsWith(prefix));
  // Zero, or more than one when custom prefixes nest: not attributable to one set.
  if (hit.length !== 1) return null;
  const baseRef = str(rec(pr["base"])["ref"]);
  const kind: ProposalKind | null = baseRef === "main" ? "proposal" : baseRef?.startsWith(hit[0]!.prefix) ? "amendment" : null;
  if (!kind) return null;
  const labels: unknown = pr["labels"];
  return {
    set: hit[0]!.setId,
    kind,
    open: pr["state"] === "open" && !pr["merged_at"],
    labels: Array.isArray(labels)
      ? labels.map((l) => (typeof l === "string" ? l : str(rec(l)["name"]))).filter((l): l is string => !!l)
      : [],
    statuses: statusesOf(hit[0]!.config, hit[0]!.setId),
  };
}

/** Post a comment on an issue or pull request. */
export async function postComment(cfg: AppConfig, number: number, text: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (!validNumber(number)) throw new Error("post comment: 400");
  const res = await repoFetch(
    cfg,
    `/issues/${number}/comments`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: text }) },
    fetchImpl,
  );
  if (!res.ok) throw new Error(`post comment: ${res.status}`);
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
