// Admin: access, import, seed, config check (Task 7, SPEC.md §§5/10/11/12/15).
// Every write needs the admin personal token (memory only, never rendered or
// logged) plus the stale-tab guard. The bot is never a bypass actor here:
// no bot-token path exists on this screen.
import { useState } from "react";
import { load } from "js-yaml";
import {
  blankLineErrors,
  checkFindOnce,
  cycleSlug,
  duplicateCycleSlugs,
  encryptAccessToken,
  importDocument,
  refPath,
  seedBranchesToCreate,
  unknownKeys,
  validateStatuses,
} from "../core/admin";
import { apiFetch, UPDATE_BRANCH_INTERVAL_MS } from "../core/api";
import { newBranchFor } from "../core/edit/split";
import { b64ToUtf8, defaultStatusId, ensureFresh, prBodyFor, slugify, utf8ToB64 } from "../core/edit/save";
import type { SetSnap } from "../core/snapshot";

const KNOWN_CONFIG_KEYS = ["v", "id", "name", "short", "source", "branch_prefix", "cycle", "convention", "documents", "statuses", "template"];

type SeedEdit = { doc?: string; find: string; replace: string };
type SeedProposal = { id: string; title: string; parent?: string; edits: SeedEdit[]; justification?: string };

/** Default sleeper for seed pacing (injectable in tests). */
export const sleep = (ms: number): Promise<void> =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Space seed branch-creation calls like the Update-all 5 s rule: no wait before
 * the first branch, then UPDATE_BRANCH_INTERVAL_MS between branches.
 */
export async function paceSeedBranch(index: number, sleepImpl: (ms: number) => Promise<void> = sleep): Promise<void> {
  if (index > 0) await sleepImpl(UPDATE_BRANCH_INTERVAL_MS);
}

async function authed(token: string): Promise<Record<string, string>> {
  return { authorization: `Bearer ${token}` };
}

async function refExists(branch: string, headers: Record<string, string>): Promise<boolean> {
  const res = await apiFetch(refPath(branch), { headers });
  return res.ok;
}

/** Named error for malformed ref-create/PR-create responses (never cast unchecked). */
export class PrResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PrResponseError";
  }
}

/** Commit files on a fresh branch from main, then open a PR (main is protected). */
export async function commitViaPr(args: {
  token: string;
  branch: string;
  files: Array<{ path: string; text: string; message: string }>;
  pr: { title: string; body: string; labels?: string[] };
  fetchImpl?: typeof fetch;
}): Promise<number> {
  const fetchImpl = args.fetchImpl ?? fetch;
  await ensureFresh(fetchImpl);
  const headers = await authed(args.token);
  const mainRes = await apiFetch(`/git/refs/heads/main`, { headers }, fetchImpl);
  if (!mainRes.ok) throw new Error(`main ref lookup failed with ${mainRes.status}`);
  const mainJson = (await mainRes.json()) as { object?: { sha?: unknown } };
  const mainSha = mainJson.object?.sha;
  if (typeof mainSha !== "string" || mainSha.length === 0) {
    throw new PrResponseError("main ref lookup: missing object.sha in response.");
  }
  const refRes = await apiFetch(`/git/refs`, { method: "POST", headers, body: JSON.stringify({ ref: `refs/heads/${args.branch}`, sha: mainSha }) }, fetchImpl);
  if (!refRes.ok) throw new Error(`branch create failed with ${refRes.status}`);
  for (const f of args.files) {
    const existing = await apiFetch(`/contents/${f.path}?ref=${encodeURIComponent(args.branch)}`, { headers }, fetchImpl);
    const sha = existing.ok ? ((await existing.json()) as { sha?: unknown }).sha : undefined;
    const put = await apiFetch(`/contents/${f.path}`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ message: f.message, content: utf8ToB64(f.text), branch: args.branch, ...(typeof sha === "string" ? { sha } : {}) }),
    }, fetchImpl);
    if (!put.ok) throw new Error(`write ${f.path} failed with ${put.status}`);
  }
  const prRes = await apiFetch(`/pulls`, {
    method: "POST",
    headers,
    body: JSON.stringify({ title: args.pr.title, head: args.branch, base: "main", body: args.pr.body, ...(args.pr.labels ? { labels: args.pr.labels } : {}) }),
  }, fetchImpl);
  if (!prRes.ok) throw new Error(`PR create failed with ${prRes.status}`);
  const prJson = (await prRes.json()) as { number?: unknown };
  if (typeof prJson.number !== "number" || !Number.isInteger(prJson.number)) {
    throw new PrResponseError("PR create: missing or invalid number in response.");
  }
  return prJson.number;
}

async function fetchTextAt(path: string, ref: string, headers: Record<string, string>): Promise<string> {
  const res = await apiFetch(`/contents/${path}?ref=${encodeURIComponent(ref)}`, { headers });
  if (!res.ok) throw new Error(`read ${path}@${ref} failed with ${res.status}`);
  const data = (await res.json()) as { content?: string };
  return b64ToUtf8((data.content ?? "").replace(/\n/g, ""));
}

function applyEdits(base: string, edits: SeedEdit[]): string {
  let s = base;
  for (const e of edits) s = s.replace(e.find, e.replace);
  return s;
}

export function Admin({ set }: { set: SetSnap }) {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [botToken, setBotToken] = useState("");
  const [expires, setExpires] = useState("");
  const [importText, setImportText] = useState("");
  const [importDoc, setImportDoc] = useState(set.config.documents[0]?.id ?? "");
  const [seedYaml, setSeedYaml] = useState("");
  const [seedReport, setSeedReport] = useState<string[] | null>(null);

  const run = async (label: string, fn: () => Promise<string>) => {
    setError(null);
    setNotice(null);
    if (!token.trim()) {
      setError("Enter the admin personal token first.");
      return;
    }
    setBusy(true);
    try {
      setNotice(await fn());
    } catch (e) {
      setError(`${label} failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const prefix = `${set.id}/`;
  const docOf = (id: string) => set.config.documents.find((d) => d.id === id);

  const accessFile = (action: string) =>
    run(action, async () => {
      const file = await encryptAccessToken(botToken.trim(), passphrase, set.config.cycle, expires.trim());
      const n = await commitViaPr({
        token: token.trim(),
        branch: `admin/access-${cycleSlug(set.config.cycle)}`,
        files: [{ path: `access/${set.id}.json`, text: JSON.stringify(file, null, 2) + "\n", message: `${action} committee access` }],
        pr: { title: `${action} committee access`, body: `${action} for cycle ${set.config.cycle}.` },
      });
      return `Access PR #${n} opened.`;
    });

  const importDocText = () =>
    run("Import", async () => {
      if (importText.startsWith("%PDF")) throw new Error("PDF import is v2: paste text or upload .md/.txt.");
      const doc = docOf(importDoc);
      if (!doc) throw new Error(`unknown document ${importDoc}`);
      const r = importDocument(importText);
      if (r.errors.length > 0) throw new Error(r.errors.join("; "));
      const n = await commitViaPr({
        token: token.trim(),
        branch: `admin/import-${doc.id}`,
        files: [{ path: `texts/${set.id}/${doc.file}`, text: r.text, message: `Import ${doc.id}` }],
        pr: { title: `Import ${doc.title}`, body: `Word-count check: pasted ${r.sourceWords}, built ${r.builtWords}.` },
      });
      return `Import PR #${n} opened (${r.builtWords} words).`;
    });

  const seed = () =>
    run("Seed", async () => {
      const parsed = load(seedYaml) as { proposals?: SeedProposal[] };
      const proposals = parsed.proposals ?? [];
      if (proposals.length === 0) throw new Error("no proposals in seed YAML");
      await ensureFresh();
      const headers = await authed(token.trim());
      // Exactly-once check against the real base text, like check_seed.py.
      const problems: string[] = [];
      const baseTexts = new Map<string, string>();
      for (const d of set.config.documents) {
        baseTexts.set(d.id, await fetchTextAt(`texts/${set.id}/${d.file}`, "main", headers));
      }
      const byId = new Map(set.proposals.map((p) => [p.id, p]));
      for (const p of proposals) {
        const docId = p.edits[0]?.doc ?? set.config.documents[0]!.id;
        let base = baseTexts.get(docId) ?? "";
        if (p.parent) {
          const parent = byId.get(p.parent);
          if (!parent?.headRef) problems.push(`#${p.id}: unknown parent #${p.parent}`);
          else base = await fetchTextAt(`texts/${set.id}/${docOf(docId)!.file}`, parent.headRef, headers);
        }
        for (const e of p.edits) {
          const err = checkFindOnce(base, e.find);
          if (err) problems.push(`#${p.id}: ${err}`);
          else base = base.replace(e.find, e.replace);
        }
        for (const line of base.split("\n")) void line;
        const blanks = blankLineErrors(base.split("\n"));
        if (blanks.length > 0) problems.push(`#${p.id}: ${blanks.join("; ")}`);
      }
      if (problems.length > 0) {
        setSeedReport(problems);
        throw new Error(`${problems.length} seed problem(s), listed below`);
      }
      // Create branches + PRs in order, skipping existing branches.
      const branchOf = (p: SeedProposal): string => newBranchFor(set.id, prefix, p.id, slugify(p.title));
      const existing = new Set<string>();
      for (const p of proposals) {
        if (await refExists(branchOf(p), headers)) existing.add(p.id);
      }
      const created: string[] = [];
      let branchIndex = 0;
      for (const id of seedBranchesToCreate(proposals.map((p) => p.id), existing)) {
        // Same 5 s interval as Update-all (UPDATE_BRANCH_INTERVAL_MS): one seed
        // branch costs several content writes, so pace branch creation.
        await paceSeedBranch(branchIndex++);
        const p = proposals.find((q) => q.id === id)!;
        const docId = p.edits[0]?.doc ?? set.config.documents[0]!.id;
        const doc = docOf(docId)!;
        let base = baseTexts.get(docId) ?? "";
        let baseRef = "main";
        if (p.parent) {
          const parent = byId.get(p.parent)!;
          base = await fetchTextAt(`texts/${set.id}/${doc.file}`, parent.headRef, headers);
          baseRef = parent.headRef;
        }
        const text = applyEdits(base, p.edits);
        const branch = branchOf(p);
        await ensureFresh();
        const head = (await (await apiFetch(refPath(baseRef), { headers })).json()) as { object: { sha: string } };
        await apiFetch(`/git/refs`, { method: "POST", headers, body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: head.object.sha }) });
        const put = await apiFetch(`/contents/texts/${set.id}/${doc.file}`, {
          method: "PUT",
          headers,
          body: JSON.stringify({ message: `#${p.id} ${p.title}`, content: utf8ToB64(text), branch }),
        });
        if (!put.ok) throw new Error(`seed #${p.id}: write failed with ${put.status}`);
        const amendment = p.parent !== undefined;
        await apiFetch(`/pulls`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            title: `#${p.id} ${p.title}`,
            head: branch,
            base: baseRef,
            body: prBodyFor(
              { id: p.id, set: set.id, cycle: set.config.cycle, proposer: "Seed import" },
              [{ heading: "Justification", text: p.justification ?? "" }],
            ),
            labels: [`status:${defaultStatusId(set.config.statuses, amendment)}`],
          }),
        });
        created.push(`#${p.id}`);
      }
      const skipped = proposals.length - created.length;
      return `Seeded ${created.join(", ") || "nothing"}${skipped > 0 ? ` (${skipped} skipped, branch exists)` : ""}.`;
    });

  const config = set.config;
  const statusCheck = validateStatuses(config.statuses.map((s) => ({ id: s.id, applies_to: [...s.applies_to], default: s.default })));
  const unknown = unknownKeys(config as unknown as Record<string, unknown>, KNOWN_CONFIG_KEYS);
  const cycles = [config.cycle];
  const dupes = duplicateCycleSlugs(cycles);

  return (
    <main>
      <h2>Admin — {config.name}</h2>
      {error && <p role="alert">{error}</p>}
      {notice && <p>{notice}</p>}
      <section>
        <h3>Admin token</h3>
        <label>
          Personal token (memory only, never stored)
          <input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" />
        </label>
      </section>
      <section>
        <h3>Committee access</h3>
        <label>
          New bot token
          <input type="password" value={botToken} onChange={(e) => setBotToken(e.target.value)} autoComplete="off" />
        </label>
        <label>
          Passphrase (5+ words)
          <input type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="off" />
        </label>
        <label>
          Expires (YYYY-MM-DD)
          <input value={expires} onChange={(e) => setExpires(e.target.value)} placeholder="2027-04-30" />
        </label>
        <div>
          <button disabled={busy} onClick={() => void accessFile("Create")}>Create</button>
          <button disabled={busy} onClick={() => void accessFile("Replace token in")}>Replace token</button>
          <button disabled={busy} onClick={() => void accessFile("Rotate passphrase for")}>Rotate passphrase</button>
        </div>
        <p>Commits access/{set.id}.json via PR: main is protected.</p>
      </section>
      <section>
        <h3>Import one document</h3>
        <label>
          Document
          <select value={importDoc} onChange={(e) => setImportDoc(e.target.value)}>
            {config.documents.map((d) => (
              <option key={d.id} value={d.id}>{d.title}</option>
            ))}
          </select>
        </label>
        <label>
          Pasted text or .md/.txt file (PDF is v2 and refused)
          <textarea value={importText} onChange={(e) => setImportText(e.target.value)} rows={8} />
        </label>
        <input
          type="file"
          accept=".md,.txt,.pdf"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            if (f.name.toLowerCase().endsWith(".pdf") || f.type === "application/pdf") {
              setError("PDF import is v2: paste text or upload .md/.txt.");
              return;
            }
            void f.text().then(setImportText);
          }}
        />
        <div>
          <button disabled={busy} onClick={() => void importDocText()}>Check + commit via PR</button>
        </div>
      </section>
      <section>
        <h3>Seed</h3>
        <label>
          Seed YAML
          <textarea value={seedYaml} onChange={(e) => setSeedYaml(e.target.value)} rows={8} />
        </label>
        <div>
          <button disabled={busy} onClick={() => void seed()}>Check + seed via PRs</button>
        </div>
        {seedReport && (
          <ul>
            {seedReport.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h3>Configuration check</h3>
        <p>cycle_slug: {cycleSlug(config.cycle)}</p>
        {statusCheck.errors.map((e, i) => (
          <p key={i} role="alert">{e}</p>
        ))}
        {statusCheck.warnings.map((w, i) => (
          <p key={i}>{w}</p>
        ))}
        {unknown.map((k) => (
          <p key={k}>Unknown config key (warning): {k}</p>
        ))}
        {dupes.map((d) => (
          <p key={d} role="alert">Duplicate cycle slug: {d}</p>
        ))}
        {statusCheck.errors.length === 0 && unknown.length === 0 && <p>Config OK.</p>}
      </section>
    </main>
  );
}
