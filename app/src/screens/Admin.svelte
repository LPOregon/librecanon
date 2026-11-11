<script lang="ts">
  import { untrack } from "svelte";
  import { load } from "js-yaml";
  import {
    blankLineErrors,
    checkFindOnce,
    commitViaPr,
    cycleSlug,
    duplicateCycleSlugs,
    encryptAccessToken,
    importDocument,
    paceSeedBranch,
    refPath,
    seedBranchesToCreate,
    unknownKeys,
    validateStatuses,
  } from "../core/admin";
import { applyAccessPolicy, loadAccessMembers } from "../core/cloudflare";
  import { apiFetch } from "../core/api";
  import { newBranchFor } from "../core/edit/split";
  import { b64ToUtf8, defaultStatusId, ensureFresh, prBodyFor, slugify, utf8ToB64 } from "../core/edit/save";
  import type { SetSnap } from "../core/snapshot";

  const KNOWN_CONFIG_KEYS = ["id", "name", "short", "source", "branch_prefix", "cycle", "convention", "documents", "statuses", "template"];

  type SeedEdit = { doc?: string; find: string; replace: string };
  type SeedProposal = { id: string; title: string; parent?: string; edits: SeedEdit[]; justification?: string };

  let { set }: { set: SetSnap } = $props();

  let token = $state("");
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let passphrase = $state("");
  let botToken = $state("");
  let expires = $state("");
  let importText = $state("");
  let importDoc = $state(untrack(() => set.config.documents[0]?.id ?? ""));
  let seedYaml = $state("");
  let seedReport = $state<string[] | null>(null);

  const run = async (label: string, fn: () => Promise<string>) => {
    error = null;
    notice = null;
    if (!token.trim()) {
      error = "Enter the admin personal token first.";
      return;
    }
    busy = true;
    try {
      notice = await fn();
    } catch (e) {
      error = `${label} failed: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      busy = false;
    }
  };

  const prefix = $derived(`${set.id}/`);
  const docOf = (id: string) => set.config.documents.find((d) => d.id === id);

  const authed = async (t: string): Promise<Record<string, string>> => ({ authorization: `Bearer ${t}` });
  const refExists = async (branch: string, headers: Record<string, string>): Promise<boolean> => {
    const res = await apiFetch(refPath(branch), { headers });
    return res.ok;
  };
  const fetchTextAt = async (path: string, ref: string, headers: Record<string, string>): Promise<string> => {
    const res = await apiFetch(`/contents/${path}?ref=${encodeURIComponent(ref)}`, { headers });
    if (!res.ok) throw new Error(`read ${path}@${ref} failed with ${res.status}`);
    const data = (await res.json()) as { content?: string };
    return b64ToUtf8((data.content ?? "").replace(/\n/g, ""));
  };
  const applyEdits = (base: string, edits: SeedEdit[]): string => {
    let s = base;
    for (const e of edits) s = s.replace(e.find, e.replace);
    return s;
  };

  let cfAccount = $state("");
  let cfToken = $state("");
  let cfDomain = $state("");
  let cfMembers = $state("");
  try {
    const saved = JSON.parse(localStorage.getItem("librecanon/cf-account") ?? "null") as { accountId?: unknown; domain?: unknown } | null;
    if (saved) {
      if (typeof saved.accountId === "string") cfAccount = saved.accountId;
      if (typeof saved.domain === "string") cfDomain = saved.domain;
    }
  } catch {
    /* ignore */
  }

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

  const saveCfAccount = () => {
    try {
      localStorage.setItem("librecanon/cf-account", JSON.stringify({ accountId: cfAccount.trim(), domain: cfDomain.trim() }));
    } catch {
      /* ignore */
    }
  };

  const cfRun = async (label: string, fn: () => Promise<string>) => {
    error = null;
    notice = null;
    if (!cfToken.trim()) {
      error = "Enter the Cloudflare API token first (memory only, never stored).";
      return;
    }
    busy = true;
    try {
      notice = await fn();
    } catch (e) {
      error = `${label} failed: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      busy = false;
    }
  };

  const loadMembers = () =>
    cfRun("Load members", async () => {
      const emails = await loadAccessMembers({ accountId: cfAccount, token: cfToken, domain: cfDomain });
      cfMembers = emails.join("\n");
      return `Loaded ${emails.length} member${emails.length === 1 ? "" : "s"} guarding ${cfDomain.trim()}.`;
    });

  const applyPolicy = () =>
    cfRun("Access policy", async () => {
      saveCfAccount();
      const emails = cfMembers.split("\n").map((e) => e.trim()).filter(Boolean);
      return applyAccessPolicy({ accountId: cfAccount, token: cfToken, name: `${config.name} — LibreCanon`, domain: cfDomain, emails });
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
        const blanks = blankLineErrors(base.split("\n"));
        if (blanks.length > 0) problems.push(`#${p.id}: ${blanks.join("; ")}`);
      }
      if (problems.length > 0) {
        seedReport = problems;
        throw new Error(`${problems.length} seed problem(s), listed below`);
      }
      const branchOf = (p: SeedProposal): string => newBranchFor(set.id, prefix, p.id, slugify(p.title));
      const existing = new Set<string>();
      for (const p of proposals) {
        if (await refExists(branchOf(p), headers)) existing.add(p.id);
      }
      const created: string[] = [];
      let branchIndex = 0;
      for (const id of seedBranchesToCreate(proposals.map((p) => p.id), existing)) {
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

  const config = $derived(set.config);
  const statusCheck = $derived(validateStatuses(config.statuses.map((s) => ({ id: s.id, applies_to: [...s.applies_to], default: s.default }))));
  const unknown = $derived(unknownKeys(config as unknown as Record<string, unknown>, KNOWN_CONFIG_KEYS));
  const dupes = $derived(duplicateCycleSlugs([config.cycle]));
</script>

<main>
  <h2>Admin — {config.name}</h2>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if notice}<p>{notice}</p>{/if}
  <section>
    <h3>Admin token</h3>
    <label>
      Personal token (memory only, never stored)
      <input type="password" value={token} oninput={(e) => (token = e.currentTarget.value)} autocomplete="off" />
    </label>
  </section>
  <section>
    <h3>Committee access</h3>
    <label>
      New bot token
      <input type="password" value={botToken} oninput={(e) => (botToken = e.currentTarget.value)} autocomplete="off" />
    </label>
    <label>
      Passphrase (5+ words)
      <input type="password" value={passphrase} oninput={(e) => (passphrase = e.currentTarget.value)} autocomplete="off" />
    </label>
    <label>
      Expires (YYYY-MM-DD)
      <input value={expires} oninput={(e) => (expires = e.currentTarget.value)} placeholder="2027-04-30" />
    </label>
    <div>
      <button disabled={busy} onclick={() => void accessFile("Create")}>Create</button>
      <button disabled={busy} onclick={() => void accessFile("Replace token in")}>Replace token</button>
      <button disabled={busy} onclick={() => void accessFile("Rotate passphrase for")}>Rotate passphrase</button>
    </div>
    <p>Commits access/{set.id}.json via PR: main is protected.</p>
  </section>
  <section>
    <h3>Site visibility (Cloudflare Access)</h3>
    <label>
      Cloudflare account ID
      <input value={cfAccount} oninput={(e) => (cfAccount = e.currentTarget.value)} autocomplete="off" />
    </label>
    <label>
      API token (memory only, never stored; needs Access: Apps and Policies Write)
      <input type="password" value={cfToken} oninput={(e) => (cfToken = e.currentTarget.value)} autocomplete="off" />
    </label>
    <label>
      Site hostname
      <input value={cfDomain} oninput={(e) => (cfDomain = e.currentTarget.value)} placeholder="lpo.example.workers.dev" autocomplete="off" />
    </label>
    <label>
      Member emails (one per line)
      <textarea value={cfMembers} oninput={(e) => (cfMembers = e.currentTarget.value)} rows={6}></textarea>
    </label>
    <div>
      <button disabled={busy} onclick={() => void loadMembers()}>Load members</button>
      <button disabled={busy} onclick={() => void applyPolicy()}>Apply Access policy</button>
    </div>
    <p>Gates the published site; the GitHub repo stays as configured. Lines without @ are ignored.</p>
  </section>
  <section>
    <h3>Import one document</h3>
    <label>
      Document
      <select value={importDoc} oninput={(e) => (importDoc = e.currentTarget.value)}>
        {#each config.documents as d (d.id)}
          <option value={d.id}>{d.title}</option>
        {/each}
      </select>
    </label>
    <label>
      Pasted text or .md/.txt file (PDF is v2 and refused)
      <textarea value={importText} oninput={(e) => (importText = e.currentTarget.value)} rows={8}></textarea>
    </label>
    <input
      type="file"
      accept=".md,.txt,.pdf"
      onchange={(e) => {
        const f = e.currentTarget.files?.[0];
        if (!f) return;
        if (f.name.toLowerCase().endsWith(".pdf") || f.type === "application/pdf") {
          error = "PDF import is v2: paste text or upload .md/.txt.";
          return;
        }
        void f.text().then((t) => (importText = t));
      }}
    />
    <div>
      <button disabled={busy} onclick={() => void importDocText()}>Check + commit via PR</button>
    </div>
  </section>
  <section>
    <h3>Seed</h3>
    <label>
      Seed YAML
      <textarea value={seedYaml} oninput={(e) => (seedYaml = e.currentTarget.value)} rows={8}></textarea>
    </label>
    <div>
      <button disabled={busy} onclick={() => void seed()}>Check + seed via PRs</button>
    </div>
    {#if seedReport}
      <ul>
        {#each seedReport as r, i (i)}
          <li>{r}</li>
        {/each}
      </ul>
    {/if}
  </section>
  <section>
    <h3>Configuration check</h3>
    <p>cycle_slug: {cycleSlug(config.cycle)}</p>
    {#each statusCheck.errors as e, i (i)}
      <p role="alert">{e}</p>
    {/each}
    {#each statusCheck.warnings as w, i (i)}
      <p>{w}</p>
    {/each}
    {#each unknown as k (k)}
      <p>Unknown config key (warning): {k}</p>
    {/each}
    {#each dupes as d (d)}
      <p role="alert">Duplicate cycle slug: {d}</p>
    {/each}
    {#if statusCheck.errors.length === 0 && unknown.length === 0}<p>Config OK.</p>{/if}
  </section>
</main>

<style>
  label {
    display: block;
    margin: var(--space-1) 0;
  }
  input,
  textarea,
  select {
    display: block;
    margin-top: 0.25rem;
    max-width: 100%;
  }
  section {
    margin-top: var(--space-3);
  }
</style>
