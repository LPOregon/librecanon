// The Worker's per-proposal GitHub reads (SPEC.md §10, Not a proxy). Only fixed
// instance-relative paths ever reach repoFetch; the set comes from the repo's
// own config, never from the request. Failures carry a status code only.
import { load } from "js-yaml";
import { parseInstanceYml, rec, setBranchPrefix, str } from "../src/core/read";
import { repoFetch, type AppConfig } from "./githubApp";

const RAW = { accept: "application/vnd.github.raw+json", "cache-control": "no-cache" };

const validNumber = (n: number): boolean => Number.isSafeInteger(n) && n >= 1;

/** The set a pull request belongs to, or null when it is not a proposal of this instance. */
export async function proposalSet(cfg: AppConfig, number: number, fetchImpl: typeof fetch = fetch): Promise<string | null> {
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

  const prefixes = await Promise.all(
    sets.map(async (setId) => {
      const r = await repoFetch(cfg, `/contents/texts/${setId}/config.yml?ref=main`, { headers: RAW }, fetchImpl);
      if (!r.ok) throw new Error(`texts/${setId}/config.yml: ${r.status}`);
      return { setId, prefix: setBranchPrefix(setId, load(await r.text())) };
    }),
  );
  const hit = prefixes.filter(({ prefix }) => headRef.startsWith(prefix));
  // Zero, or more than one when custom prefixes nest: not attributable to one set.
  if (hit.length !== 1) return null;
  return hit[0]!.setId;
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
